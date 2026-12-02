/* Calibración de Jamaica con la exportación de eventos de Tracking.
   Uso: npm run calibrar -- <eventos.csv> [<actividad.csv>]
   1. Arma llegadas, grupos, salidas y perfil con las semanas de calibración y los guarda en src/model/jamaica.json.
      Con la actividad de usuarios (al segundo) suma el tiempo real del WI-3 por paquete y los paquetes por contenedor.
   2. Simula esa bodega y compara con lo real en las semanas de calibración y en la de validación.
   El CSV no se guarda en el repositorio: solo los números agregados. */
import { readFileSync, writeFileSync } from 'node:fs';
import { awbArrivals, boxMix, departures, departureSlots, groupData, inboundProgram, packages, parseTime, parseTracking, realKpis, weekday, type Pack, type RealKpis, type TrackRow } from '../src/calib/tracking';
import { containerSize, parseActivity, scanTimes } from '../src/calib/activity';
import { jamaicaFrom, type JamaicaData } from '../src/model/defaults';
import { normalize } from '../src/model/normalize';
import { simulate } from '../src/engine/simulate';
import { kpis } from '../src/engine/kpis';
import { fmtHM } from '../src/model/time';

const FILE = process.argv[2];
if (!FILE) throw new Error('falta el archivo: npm run calibrar -- <eventos.csv> [<actividad.csv>]');
const CAL = [parseTime('02/11/2026 00:00'), parseTime('23/11/2026 00:00')], VAL = [CAL[1], parseTime('30/11/2026 00:00')];
const WEEKS = 3, PRE_MIN = 120, MIN_DEP = 20, MIN_SVC = 10, LOAD_WINDOW = 60, RUNS = 10;

/** Mapeo acordado: Kingston Branch = Jadeke's + E-Parcel (y el provider Kingston Branch); St. Ann → Ocho Rios; Trelawny y Montego Bay → Montego Bay. */
const groupOf = (r: TrackRow): string | null => {
  const s = r.service.toUpperCase(), p = r.provider;
  if (s.includes('ANN')) return 'Ocho Rios Branch';
  if (/TRELAWNY|MONTEGO|MOBAY|HANOVER/.test(s) || p.startsWith('Montego Bay')) return 'Montego Bay Branch';
  if (["Jadeke's Rentals", 'E-Parcel Quick', 'Kingston Branch'].includes(p)) return 'Kingston Branch';
  if (p === 'Isacar Deliveries') return 'Mandeville Branch';
  if (p === 'Tara' || p.startsWith('Agente Independiente')) return 'Tara';
  if (p === 'Shipeast Couriers') return 'Shipeast Couriers';
  return null;
};
const BRANCH = 'Kingston Branch';

const all = packages(parseTracking(readFileSync(FILE, 'utf8')));
const inP = ([a, b]: number[]) => (p: Pack) => p.w3 >= a && p.w3 < b;
const cal = all.filter(inP(CAL)), val = all.filter(inP(VAL));
const arr = awbArrivals(all, PRE_MIN), deps = departures(all, groupOf, MIN_DEP);
/* Kingston Branch: los carteros salen a las 8:30 de lunes a viernes. El RC-0 de la tarde en los datos es un error de proceso:
   la salida real de esos paquetes es el primer retiro de las 8:30 después de su RC-0 */
const MON_FRI = [true, true, true, true, true, false, false], PICKUP = 8 * 60 + 30;
const pickups = Array.from({ length: Math.ceil((VAL[1] - CAL[0]) / 1440) + 3 }, (_, i) => CAL[0] + i * 1440).filter(t => weekday(t) < 5).map(t => t + PICKUP);
deps.set(BRANCH, pickups);
const exitOf = (p: Pack, g: string) => (g === BRANCH ? pickups.find(t => t >= p.rc0! - 30) : p.rc0);
const depsIn = ([a, b]: number[]) => new Map([...deps].map(([g, l]) => [g, l.filter(t => t >= a && t < b + 2 * 1440)]));

const groups = groupData(cal, groupOf, MIN_SVC), mix = boxMix(cal);
groups[0].sharePct = Math.round((100 - groups.slice(1).reduce((a, g) => a + g.sharePct, 0)) * 10) / 10; // que sumen 100 exacto (si no, al abrir el archivo se normalizan)
const slots = (g: string) => departureSlots((deps.get(g) ?? []).filter(t => t >= CAL[0] && t < CAL[1]), CAL[0], WEEKS);
const inbound = (ps: Pack[], from: number, weeks: number) => inboundProgram(ps, arr, from, weeks).map(s => ({ name: s.name, days: [0, 1, 2, 3, 4, 5, 6].map(d => d === s.day), arrival: fmtHM(s.arrival), packages: s.packages, volumeVarPct: s.volumeVarPct, timeVarMin: s.timeVarMin }));
const data: JamaicaData = {
  fuente: `Eventos de Tracking de Jamaica, semanas del 2, 9 y 16/11/2026 (${cal.length} paquetes)`,
  packageProfile: groupData(cal, () => 'todos', 0)[0].profile!,
  inbound: inbound(cal, CAL[0], WEEKS),
  mix: { boxes: mix.boxesPct, uld: 0, loose: 100 - mix.boxesPct }, pkgsPerBox: mix.pkgsPerBox,
  groups: groups.map(g => ({ ...g, dest: g.name === BRANCH ? 'branch' : 'stageout', reverify: g.name !== BRANCH,
    outbound: g.name === BRANCH ? [] : slots(g.name).map(s => ({ days: s.days, arrival: fmtHM(s.time - LOAD_WINDOW) })) })),
  routes: { count: Math.min(60, groups.find(g => g.name === BRANCH)?.services.length ?? 1),
    windows: [{ name: 'Mañana', days: MON_FRI, first: fmtHM(PICKUP), everyMin: 0 }] },
};
if (process.argv[3]) { // actividad de usuarios, solo las semanas de calibración
  const act = parseActivity(readFileSync(process.argv[3], 'utf8')).filter(r => r.s / 60 >= CAL[0] && r.s / 60 < CAL[1]);
  const { n, ...sec } = scanTimes(act);
  data.scan1Sec = sec; data.containerPkgs = containerSize(act);
  data.fuente += `; actividad de usuarios (${n} escaneos WI-3 seguidos)`;
}
const real = { cal: realKpis(cal, arr, depsIn(CAL), groupOf, WEEKS, 240, exitOf), val: realKpis(val, arr, depsIn(VAL), groupOf, 1, 240, exitOf) };
writeFileSync(new URL('../src/model/jamaica.json', import.meta.url), JSON.stringify(data, null, 1) + '\n');

/* comparación: MAT con lo derivado, promedio de RUNS corridas; la validación usa las llegadas reales de su semana */
function mat(d: JamaicaData): RealKpis & { util: number; otH: number } {
  const w = jamaicaFrom(d); normalize(w);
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
console.log('| Indicador | Real (calibración) | MAT | Dif. | Real (validación, 23/11) | MAT | Dif. |\n|---|---|---|---|---|---|---|');
console.log(row('Paquetes por semana', String, real.cal.pkgsPerWeek, mc.pkgsPerWeek, real.val.pkgsPerWeek, mv.pkgsPerWeek));
console.log(row('Llegada → salida, media', h, real.cal.timeMean, mc.timeMean, real.val.timeMean, mv.timeMean));
console.log(row('Llegada → salida, P90', h, real.cal.timeP90, mc.timeP90, real.val.timeP90, mv.timeP90));
console.log(row('CPT a tiempo', pc, real.cal.cptPct, mc.cptPct, real.val.cptPct, mv.cptPct));
console.log(row('Sorting después de las 18 h', pc, real.cal.sortAfter18Pct, mc.sortAfter18Pct, real.val.sortAfter18Pct, mv.sortAfter18Pct));
console.log(`\nDespachados por día (lun…dom): real ${real.cal.rc0ByDay.join(' · ')} | MAT ${mc.rc0ByDay.join(' · ')}`);
console.log(`MAT: utilización ${pc(mc.util)} · horas extra ${mc.otH.toFixed(1)} h por semana (validación: ${pc(mv.util)} · ${mv.otH.toFixed(1)} h)`);
