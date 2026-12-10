/* Calibración de una bodega real con las exportaciones de Tracking.
   Uso: npm run calibrar -- <país.json> <eventos.csv> [<actividad.csv>]
   El archivo del país (tools/paises/*.json) dice qué semanas calibran y validan, cómo se arman los grupos,
   cuándo pasan los carteros y la operación (sorting, estaciones y turno con su dotación).
   1. Arma llegadas, grupos, salidas y perfil con las semanas de calibración y los guarda en el archivo de datos del país.
      Con la actividad de usuarios (al segundo) suma el tiempo real del WI-3 por paquete y los paquetes por contenedor.
   2. Simula esa bodega y compara con lo real en las semanas de calibración y en la de validación.
   Los CSV no se guardan en el repositorio: solo los números agregados. */
import { readFileSync, writeFileSync } from 'node:fs';
import { awbArrivals, boxMix, departures, departureSlots, groupData, groupMatcher, inboundProgram, packages, parseTime, parseTracking, realKpis, weekday, type GroupRule, type Pack, type RealKpis } from '../src/calib/tracking';
import { containerSize, parseActivity, scanTimes } from '../src/calib/activity';
import { countryFrom, pachecoFrom, type CountryData, type CountryOperation } from '../src/model/defaults';
import { normalize } from '../src/model/normalize';
import { simulate } from '../src/engine/simulate';
import { kpis } from '../src/engine/kpis';
import { fmtHM, hm } from '../src/model/time';

/** Archivo de calibración de un país (tools/paises/<país>.json). */
interface CountryConfig {
  /** `modelo`: cómo se arma la bodega con los datos (por defecto, la de cualquier país; "pacheco": con su sorter y su layout). */
  pais: string; modelo?: 'pacheco'; salida: string; calibracion: [string, string]; validacion: [string, string];
  llegadaAntesDelPrimerEscaneoMin: number; minPaquetesPorSalida: number; minPaquetesPorServicio: number; ventanaDeCargaMin: number;
  grupos: GroupRule[]; carteros?: { grupo: string; retiro: string; dias: boolean[] }; operacion: CountryOperation;
}
const [CFG, FILE, ACT] = process.argv.slice(2);
if (!CFG || !FILE) throw new Error('uso: npm run calibrar -- <país.json> <eventos.csv> [<actividad.csv>]');
const P = JSON.parse(readFileSync(CFG, 'utf8')) as CountryConfig;
const day = (s: string) => parseTime(`${s} 00:00`);
const CAL = P.calibracion.map(day), VAL = P.validacion.map(day), WEEKS = Math.round((CAL[1] - CAL[0]) / (7 * 1440)), RUNS = 10;
if (![...CAL, ...VAL].every(Number.isFinite) || WEEKS < 1) throw new Error('fechas de calibración o validación inválidas (dd/mm/aaaa)');
const PRE_MIN = P.llegadaAntesDelPrimerEscaneoMin, MIN_DEP = P.minPaquetesPorSalida, MIN_SVC = P.minPaquetesPorServicio, LOAD_WINDOW = P.ventanaDeCargaMin;
const groupOf = groupMatcher(P.grupos), BRANCH = P.carteros?.grupo;

const all = packages(parseTracking(readFileSync(FILE, 'utf8')));
const inP = ([a, b]: number[]) => (p: Pack) => p.w3 >= a && p.w3 < b;
const cal = all.filter(inP(CAL)), val = all.filter(inP(VAL));
const arr = awbArrivals(all, PRE_MIN), deps = departures(all, groupOf, MIN_DEP);
/* grupo de carteros: la salida real de cada paquete es el primer retiro después de su RC-0 */
const PICKUP = hm(P.carteros?.retiro ?? '') ?? 0;
const pickups = BRANCH ? Array.from({ length: Math.ceil((VAL[1] - CAL[0]) / 1440) + 3 }, (_, i) => CAL[0] + i * 1440).filter(t => P.carteros!.dias[weekday(t)]).map(t => t + PICKUP) : [];
if (BRANCH) deps.set(BRANCH, pickups);
const exitOf = (p: Pack, g: string) => (g === BRANCH ? pickups.find(t => t >= p.rc0! - 30) : p.rc0);
const depsIn = ([a, b]: number[]) => new Map([...deps].map(([g, l]) => [g, l.filter(t => t >= a && t < b + 2 * 1440)]));
/** "2, 9 y 16/11/2026": el primer día de cada semana de calibración. */
const weeksLabel = (() => {
  const d = Array.from({ length: WEEKS }, (_, i) => new Date((CAL[0] + i * 7 * 1440) * 60000)), last = d[d.length - 1];
  const nums = d.map(x => String(x.getUTCDate()));
  return `${nums.length > 1 ? nums.slice(0, -1).join(', ') + ' y ' : ''}${nums[nums.length - 1]}/${last.getUTCMonth() + 1}/${last.getUTCFullYear()}`;
})();
const valLabel = (() => { const d = new Date(VAL[0] * 60000); return `${d.getUTCDate()}/${d.getUTCMonth() + 1}`; })();

const groups = groupData(cal, groupOf, MIN_SVC), mix = boxMix(cal);
groups[0].sharePct = Math.round((100 - groups.slice(1).reduce((a, g) => a + g.sharePct, 0)) * 10) / 10; // que sumen 100 exacto (si no, al abrir el archivo se normalizan)
const slots = (g: string) => departureSlots((deps.get(g) ?? []).filter(t => t >= CAL[0] && t < CAL[1]), CAL[0], WEEKS);
const inbound = (ps: Pack[], from: number, weeks: number) => inboundProgram(ps, arr, from, weeks).map(s => ({ name: s.name, days: [0, 1, 2, 3, 4, 5, 6].map(d => d === s.day), arrival: fmtHM(s.arrival), packages: s.packages, volumeVarPct: s.volumeVarPct, timeVarMin: s.timeVarMin }));
const data: CountryData = {
  pais: P.pais,
  operacion: P.operacion,
  fuente: `Eventos de Tracking de ${P.pais}, semanas del ${weeksLabel} (${cal.length} paquetes)`,
  packageProfile: groupData(cal, () => 'todos', 0)[0].profile!,
  inbound: inbound(cal, CAL[0], WEEKS),
  mix: { boxes: mix.boxesPct, uld: 0, loose: 100 - mix.boxesPct }, pkgsPerBox: mix.pkgsPerBox,
  groups: groups.map(g => ({ ...g, dest: g.name === BRANCH ? 'branch' : 'stageout', reverify: g.name !== BRANCH,
    outbound: g.name === BRANCH ? [] : slots(g.name).map(s => ({ days: s.days, arrival: fmtHM(s.time - LOAD_WINDOW) })) })),
  routes: BRANCH ? { count: Math.min(60, groups.find(g => g.name === BRANCH)?.services.length ?? 1),
    windows: [{ name: PICKUP < 13 * 60 ? 'Mañana' : 'Tarde', days: [...P.carteros!.dias], first: fmtHM(PICKUP), everyMin: 0 }] } : { count: 1, windows: [] },
};
if (ACT) { // actividad de usuarios, solo las semanas de calibración
  const act = parseActivity(readFileSync(ACT, 'utf8')).filter(r => r.s / 60 >= CAL[0] && r.s / 60 < CAL[1]);
  const { n, ...sec } = scanTimes(act);
  data.scan1Sec = sec; data.containerPkgs = containerSize(act);
  data.fuente += `; actividad de usuarios (${n} escaneos WI-3 seguidos)`;
}
const real = { cal: realKpis(cal, arr, depsIn(CAL), groupOf, WEEKS, 240, exitOf), val: realKpis(val, arr, depsIn(VAL), groupOf, 1, 240, exitOf) };
writeFileSync(new URL('../' + P.salida, import.meta.url), JSON.stringify(data, null, 1) + '\n');

/* comparación: MAT con lo derivado, promedio de RUNS corridas; la validación usa las llegadas reales de su semana */
function mat(d: CountryData): RealKpis & { util: number; otH: number } {
  const w = (P.modelo === 'pacheco' ? pachecoFrom : countryFrom)(d); normalize(w);
  const acc = { pkgsPerWeek: 0, rc0ByDay: new Array(7).fill(0), timeMean: 0, timeP90: 0, cptPct: 0, sortAfter18Pct: 0, util: 0, otH: 0 };
  for (let k = 0; k < RUNS; k++) {
    const r = simulate(w, { seed: w.seed + k, log: false }), kp = kpis(r, w), hs = r.hourly.sorted.slice(0, 168);
    acc.pkgsPerWeek += r.totals.pkgs / RUNS; r.days.slice(0, 7).forEach((d, i) => (acc.rc0ByDay[i] += d.rc0 / RUNS));
    acc.timeMean += r.exit.time.mean / RUNS; acc.timeP90 += r.exit.time.p90 / RUNS; acc.cptPct += r.exit.cptPct / RUNS; acc.util += kp.util / RUNS; acc.otH += kp.otH / RUNS;
    acc.sortAfter18Pct += hs.reduce((a, v, h) => a + (h % 24 >= 18 ? v : 0), 0) / Math.max(1, hs.reduce((a, b) => a + b, 0)) / RUNS;
  }
  return { ...acc, rc0ByDay: acc.rc0ByDay.map(Math.round), pkgsPerWeek: Math.round(acc.pkgsPerWeek) };
}
const mc = mat(data), mv = mat({ ...data, inbound: inbound(val, VAL[0], 1) });
const h = (m: number) => (m / 60).toFixed(1) + ' h', pc = (x: number) => (x * 100).toFixed(1) + ' %';
const dif = (a: number, b: number) => { const d = (b - a) / a; return `${d >= 0 ? '+' : ''}${(d * 100).toFixed(0)} %${Math.abs(d) <= 0.1 ? ' ✓' : ''}`; };
const row = (l: string, f: (x: number) => string, a: number, b: number, c: number, d: number) => `| ${l} | ${f(a)} | ${f(b)} | ${dif(a, b)} | ${f(c)} | ${f(d)} | ${dif(c, d)} |`;
console.log(`\n${data.fuente}\n`);
console.log(`| Indicador | Real (calibración) | MAT | Dif. | Real (validación, ${valLabel}) | MAT | Dif. |\n|---|---|---|---|---|---|---|`);
console.log(row('Paquetes por semana', String, real.cal.pkgsPerWeek, mc.pkgsPerWeek, real.val.pkgsPerWeek, mv.pkgsPerWeek));
console.log(row('Llegada → salida, media', h, real.cal.timeMean, mc.timeMean, real.val.timeMean, mv.timeMean));
console.log(row('Llegada → salida, P90', h, real.cal.timeP90, mc.timeP90, real.val.timeP90, mv.timeP90));
console.log(row('CPT a tiempo', pc, real.cal.cptPct, mc.cptPct, real.val.cptPct, mv.cptPct));
console.log(row('Sorting después de las 18 h', pc, real.cal.sortAfter18Pct, mc.sortAfter18Pct, real.val.sortAfter18Pct, mv.sortAfter18Pct));
console.log(`\nDespachados por día (lun…dom): real ${real.cal.rc0ByDay.join(' · ')} | MAT ${mc.rc0ByDay.join(' · ')}`);
console.log(`MAT: utilización ${pc(mc.util)} · horas extra ${mc.otH.toFixed(1)} h por semana (validación: ${pc(mv.util)} · ${mv.otH.toFixed(1)} h)`);
