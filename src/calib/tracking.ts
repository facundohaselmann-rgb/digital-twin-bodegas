/* Exportación de eventos de Tracking (CSV) → datos de una bodega real y sus indicadores, para calibrar MAT.
   Una fila por evento escaneado. La hora es la local de la bodega; se guarda en minutos desde 1970 (sin zona). */
import { DAY, WEEK } from '../model/time';

export interface TrackRow { pk: string; ev: string; t: number; provider: string; service: string; awb: string; cn35: string; kg: number; l: number; w: number; h: number }

const ALIAS: Record<keyof TrackRow, string[]> = {
  pk: ['tracking_number', 'package_id', 'paquete'], ev: ['evento', 'event'], t: ['fecha_hora', 'event_datetime', 'fecha_hora_wi3'],
  provider: ['provider', 'grupo'], service: ['provider_service', 'servicio'], awb: ['awb'], cn35: ['cn35'],
  kg: ['peso_kg'], l: ['largo_cm'], w: ['ancho_cm'], h: ['alto_cm'],
};

/** "dd/mm/aaaa hh:mm" o "aaaa-mm-dd hh:mm" (los segundos se ignoran) → minutos desde 1970; NaN si no se entiende. */
export function parseTime(s: string): number {
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})/.exec(s.trim());
  if (m) return Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) / 60000;
  m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(s.trim());
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 60000 : NaN;
}
/** 0 = lunes … 6 = domingo (el 1/1/1970 fue jueves). */
export const weekday = (t: number): number => (Math.floor(t / DAY) + 3) % 7;
const tod = (t: number): number => ((t % DAY) + DAY) % DAY;

/** Regla de grupo de un país: la fila es del grupo si su servicio o su provider coincide con la expresión (sin importar mayúsculas). */
export interface GroupRule { nombre: string; servicio?: string; provider?: string }
/** Grupo de cada fila según las reglas, en orden: gana la primera que coincide; sin coincidencia, fuera de la calibración. */
export function groupMatcher(rules: GroupRule[]): (r: TrackRow) => string | null {
  const rx = rules.map(g => ({ g: g.nombre, s: g.servicio ? new RegExp(g.servicio, 'i') : null, p: g.provider ? new RegExp(g.provider, 'i') : null }));
  return r => rx.find(x => !!x.s?.test(r.service) || !!x.p?.test(r.provider))?.g ?? null;
}

export function parseTracking(text: string): TrackRow[] {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
  if (!lines.length) return [];
  const sep = lines[0].includes(';') ? ';' : ',';
  const head = lines[0].split(sep).map(h => h.trim().toLowerCase());
  const idx = Object.fromEntries(Object.entries(ALIAS).map(([k, a]) => [k, head.findIndex(h => a.includes(h))])) as Record<keyof TrackRow, number>;
  const onlyWi3 = idx.ev < 0 && head.includes('fecha_hora_wi3'); // exportación con solo el WI-3 de cada paquete (paquete, fecha_hora_wi3, awb)
  if (idx.pk < 0 || (idx.ev < 0 && !onlyWi3) || idx.t < 0) throw new Error('faltan columnas: paquete, evento y fecha_hora');
  const out: TrackRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    // shortcut: sin comillas; alcanza para la exportación de Tracking, donde ningún campo trae el separador. Si aparecen comillas, usar un lector completo
    const c = lines[i].split(sep), g = (k: keyof TrackRow): string => (idx[k] >= 0 ? (c[idx[k]] ?? '').trim() : '');
    const n = (k: keyof TrackRow): number => { const v = parseFloat(g(k).replace(',', '.')); return v > 0 ? v : NaN; };
    const t = parseTime(g('t'));
    if (!Number.isFinite(t) || !g('pk')) continue; // fila sin fecha o sin paquete: se ignora
    out.push({ pk: g('pk'), ev: onlyWi3 ? 'WI-3' : g('ev').toUpperCase(), t, provider: g('provider'), service: g('service'), awb: g('awb'), cn35: g('cn35'), kg: n('kg'), l: n('l'), w: n('w'), h: n('h') });
  }
  return out;
}

/** Eventos de un paquete; `row` es su WI-3 (el que trae provider, servicio, CN35 y perfil). */
export interface Pack { row: TrackRow; w2?: number; w3: number; rc0?: number }
/** Arma los paquetes con WI-3. Un WI-2 posterior al WI-3 o de más de un día antes se descarta (error de escaneo). */
export function packages(rows: TrackRow[]): Pack[] {
  const by = new Map<string, Partial<Record<string, TrackRow>>>();
  rows.forEach(r => { const m = by.get(r.pk) ?? {}; m[r.ev] ??= r; by.set(r.pk, m); });
  const out: Pack[] = [];
  by.forEach(m => {
    const w3 = m['WI-3'];
    if (!w3) return;
    const w2 = m['WI-2']?.t;
    out.push({ row: { ...w3, kg: w3.kg || m['WI-2']?.kg || NaN }, w3: w3.t, w2: w2 != null && w2 <= w3.t && w3.t - w2 <= DAY ? w2 : undefined, rc0: m['RC-0']?.t });
  });
  return out;
}

/** Llegada de cada AWB: su primer escaneo (WI-2 o WI-3) menos `preMin`. El WI-2 no sirve solo: se carga en bloque y a veces después de empezar el sorting. */
export function awbArrivals(ps: Pack[], preMin: number): Map<string, number> {
  const a = new Map<string, number>();
  ps.forEach(p => { if (p.row.awb) a.set(p.row.awb, Math.min(a.get(p.row.awb) ?? Infinity, (p.w2 ?? p.w3) - preMin)); });
  return a;
}

const median = (x: number[]): number => { const s = [...x].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };
const mean = (x: number[]): number => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : NaN);
const sd = (x: number[]): number => { const m = mean(x); return x.length > 1 ? Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1)) : 0; };
const p90 = (x: number[]): number => { const s = [...x].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(0.9 * s.length))] : NaN; };

/** Salidas de un grupo: minutos en que salieron juntos al menos `minPkgs` paquetes (el RC-0 se pega al manifestar el camión). */
export function departures(ps: Pack[], groupOf: (r: TrackRow) => string | null, minPkgs: number): Map<string, number[]> {
  const n = new Map<string, number>();
  ps.forEach(p => { const g = groupOf(p.row); if (g && p.rc0 != null) n.set(g + '|' + p.rc0, (n.get(g + '|' + p.rc0) ?? 0) + 1); });
  const out = new Map<string, number[]>();
  n.forEach((c, k) => { if (c < minPkgs) return; const i = k.lastIndexOf('|'), g = k.slice(0, i); if (!out.has(g)) out.set(g, []); out.get(g)!.push(+k.slice(i + 1)); });
  out.forEach(l => l.sort((a, b) => a - b));
  return out;
}

export interface Slot { days: boolean[]; time: number }
/** Horarios típicos de salida: mañana (antes de las 13 h) y tarde, en los días en que aparecen al menos una de cada tres semanas
    (las salidas de la mañana se llevan lo que quedó del día anterior: no salen todos los días, pero llevan ~20 % de los paquetes). */
export function departureSlots(deps: number[], from: number, weeks: number): Slot[] {
  return [(t: number) => tod(t) < 13 * 60, (t: number) => tod(t) >= 13 * 60].flatMap(inSlot => {
    const ds = deps.filter(inSlot);
    if (!ds.length) return [];
    const seen = Array.from({ length: 7 }, () => new Set<number>());
    ds.forEach(t => seen[weekday(t)].add(Math.floor((t - from) / WEEK)));
    const days = seen.map(s => s.size * 3 >= weeks);
    return days.some(Boolean) ? [{ days, time: Math.round(median(ds.map(tod))) }] : [];
  });
}

export interface InboundSlot { name: string; day: number; arrival: number; packages: number; volumeVarPct: number; timeVarMin: number; freqPct?: number }
/** Programa semanal de llegadas: para cada día, el 1.º, 2.º… AWB típico (hora mediana, paquetes promedio de las semanas). */
export function inboundProgram(ps: Pack[], arr: Map<string, number>, from: number, weeks: number): InboundSlot[] {
  const count = new Map<string, number>();
  ps.forEach(p => { if (arr.has(p.row.awb)) count.set(p.row.awb, (count.get(p.row.awb) ?? 0) + 1); });
  // los paquetes sin AWB se reparten en proporción entre las llegadas
  const scale = ps.length / Math.max(1, [...count.values()].reduce((a, b) => a + b, 0));
  const byDay: { t: number; n: number }[][][] = Array.from({ length: 7 }, () => Array.from({ length: weeks }, () => []));
  count.forEach((n, awb) => { const t = arr.get(awb)!, w = Math.floor((t - from) / WEEK); if (w >= 0 && w < weeks) byDay[weekday(t)][w].push({ t: tod(t), n }); });
  const DN = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  const slots = byDay.flatMap((wk, d) => {
    wk.forEach(l => l.sort((a, b) => a.t - b.t));
    const k = Math.round(mean(wk.map(l => l.length)));
    return Array.from({ length: k }, (_, i) => {
      const ts = wk.filter(l => l[i]).map(l => l[i].t), ns = wk.map(l => (l[i]?.n ?? 0) * scale), m = mean(ns);
      return { name: `${DN[d]} ${i + 1}`, day: d, arrival: Math.round(median(ts)), packages: m, volumeVarPct: Math.min(90, Math.round((sd(ns) / m) * 100) || 0), timeVarMin: Math.min(600, Math.round(sd(ts))) };
    });
  });
  // al redondear cuántos AWB llegan cada día se pierde volumen: se ajusta para que la semana sume lo real
  const k = ps.length / weeks / Math.max(1, slots.reduce((a, x) => a + x.packages, 0));
  return slots.map(x => ({ ...x, packages: Math.round(x.packages * k) }));
}

/** Arribos por camión: los AWB cuyo primer WI-3 cae a menos de `separacionMin` del anterior llegaron juntos. */
export interface ArriboOpts { margenMin: number; separacionMin: number }
export interface Arribo { t: number; n: number; awbs: string[] }
/** La llegada es el arranque del escaneo (el primer minuto con 20 WI-3 en 15 min, para no tomar un escaneo suelto adelantado) menos `margenMin`. */
export function arribos(ps: Pack[], o: ArriboOpts): Arribo[] {
  const by = new Map<string, number[]>();
  ps.forEach(p => { if (p.row.awb) (by.get(p.row.awb) ?? by.set(p.row.awb, []).get(p.row.awb)!).push(p.w3); });
  const awbs = [...by].map(([awb, ts]) => ({ awb, ts, first: ts.reduce((a, b) => Math.min(a, b)) })).sort((a, b) => a.first - b.first);
  const groups: (typeof awbs)[] = [];
  awbs.forEach(a => { const g = groups[groups.length - 1]; if (g && a.first - g[g.length - 1].first <= o.separacionMin) g.push(a); else groups.push([a]); });
  return groups.map(g => {
    const ts = g.flatMap(a => a.ts).filter(t => t <= g[g.length - 1].first + o.separacionMin).sort((a, b) => a - b);
    let start = g[0].first;
    for (let i = 0, j = 0; i < ts.length; i++) { while (ts[j] < ts[i] - 15) j++; if (i - j + 1 >= 20) { start = ts[j]; break; } }
    return { t: start - o.margenMin, n: g.reduce((a, x) => a + x.ts.length, 0), awbs: g.map(a => a.awb) };
  });
}
/** Programa semanal con los arribos: por día de la semana, los de todas las semanas agrupados por hora (a más de `sep` min, otro arribo).
    Cada uno con su hora mediana, los paquetes de los días en que llega (así la semana suma lo real), en qué % de esos días llegó y su variación
    de hora y de volumen. `days`: cuántas veces se observó cada día de la semana (sin los excluidos); los arribos de menos de `minPkgs`, fuera. */
export function arriboProgram(arr: Arribo[], days: number[], sep: number, minPkgs: number): InboundSlot[] {
  const DN = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'], sdp = (x: number[]) => { const m = mean(x); return Math.sqrt(mean(x.map(v => (v - m) ** 2))); };
  return DN.flatMap((dn, d) => {
    const xs = arr.filter(a => a.n >= minPkgs && weekday(a.t) === d).map(a => ({ tod: tod(a.t), n: a.n, day: Math.floor(a.t / DAY) })).sort((a, b) => a.tod - b.tod);
    const cl: (typeof xs)[] = [];
    xs.forEach(x => { const c = cl[cl.length - 1]; if (c && x.tod - c[c.length - 1].tod <= sep) c.push(x); else cl.push([x]); });
    return cl.map((c, i) => {
      const ts = c.map(x => x.tod), ns = c.map(x => x.n), seen = new Set(c.map(x => x.day)).size, m = mean(ns);
      return { name: `${dn} ${i + 1}`, day: d, arrival: Math.round(median(ts)), packages: Math.round(ns.reduce((a, b) => a + b, 0) / seen),
        volumeVarPct: Math.min(90, Math.round((sdp(ns) / m) * 100) || 0), timeVarMin: Math.min(600, Math.round(sdp(ts))), freqPct: Math.min(100, Math.round((100 * seen) / Math.max(1, days[d]))) };
    });
  });
}

export interface GroupData { name: string; sharePct: number; services: { name: string; weight: number }[]; profile: { weightKg: number; lengthCm: number; widthCm: number; heightCm: number; variationPct: number } | null }
/** Grupos con su % y servicios (los de menos de `minSvc` paquetes se descartan) y el perfil del paquete de cada grupo. */
export function groupData(ps: Pack[], groupOf: (r: TrackRow) => string | null, minSvc: number): GroupData[] {
  const by = new Map<string, Pack[]>();
  ps.forEach(p => { const g = groupOf(p.row); if (!g) return; if (!by.has(g)) by.set(g, []); by.get(g)!.push(p); });
  const tot = [...by.values()].reduce((a, l) => a + l.length, 0);
  return [...by].sort((a, b) => b[1].length - a[1].length).map(([name, l]) => {
    const svc = new Map<string, number>();
    l.forEach(p => svc.set(p.row.service, (svc.get(p.row.service) ?? 0) + 1));
    const kg = l.map(p => p.row.kg).filter(x => x > 0), dims = l.filter(p => p.row.l > 0 && p.row.w > 0 && p.row.h > 0);
    const r1 = (x: number) => Math.round(x * 10) / 10;
    return {
      name, sharePct: r1((l.length / tot) * 100),
      services: [...svc].filter(([, n]) => n >= minSvc).sort((a, b) => b[1] - a[1]).map(([n, w]) => ({ name: n, weight: r1((w / l.length) * 100) })), // % del grupo
      profile: kg.length && dims.length ? { weightKg: r1(mean(kg)), lengthCm: Math.round(mean(dims.map(p => p.row.l))), widthCm: Math.round(mean(dims.map(p => p.row.w))),
        heightCm: Math.round(mean(dims.map(p => p.row.h))), variationPct: Math.min(60, Math.round((sd(kg) / mean(kg)) * 100)) } : null,
    };
  });
}

/** Paquetes que llegan en cajas (con CN35) y cuántos trae cada caja en promedio. */
export function boxMix(ps: Pack[]): { boxesPct: number; pkgsPerBox: number } {
  const per = new Map<string, number>();
  ps.forEach(p => { if (p.row.cn35) per.set(p.row.cn35, (per.get(p.row.cn35) ?? 0) + 1); });
  const inBox = [...per.values()].reduce((a, b) => a + b, 0);
  return { boxesPct: Math.round((inBox / Math.max(1, ps.length)) * 100), pkgsPerBox: Math.max(1, Math.round(inBox / Math.max(1, per.size))) };
}

export interface RealKpis { pkgsPerWeek: number; rc0ByDay: number[]; timeMean: number; timeP90: number; cptPct: number; sortAfter18Pct: number }
/** Indicadores reales comparables con los de MAT: llegada → salida (media y P90), CPT a tiempo, despachados por día y sorting después de las 18 h.
    `exitOf`: cuándo dejó la bodega (por defecto, su RC-0). */
export function realKpis(ps: Pack[], arr: Map<string, number>, deps: Map<string, number[]>, groupOf: (r: TrackRow) => string | null, weeks: number, leadMin: number,
  exitOf: (p: Pack, g: string) => number | undefined = p => p.rc0): RealKpis {
  const rc0ByDay = new Array(7).fill(0), times: number[] = [];
  let onTime = 0, withCpt = 0;
  ps.forEach(p => {
    if (p.rc0 == null) return;
    rc0ByDay[weekday(p.rc0)] += 1 / weeks;
    const a = arr.get(p.row.awb), g = groupOf(p.row), out = g ? exitOf(p, g) : undefined;
    if (a == null || !g || out == null) return;
    times.push(out - a);
    const cpt = (deps.get(g) ?? []).find(t => t >= a + leadMin);
    if (cpt != null) { withCpt++; if (out <= cpt + 1) onTime++; }
  });
  return { pkgsPerWeek: Math.round(ps.length / weeks), rc0ByDay: rc0ByDay.map(Math.round), timeMean: mean(times), timeP90: p90(times), cptPct: withCpt ? onTime / withCpt : NaN,
    sortAfter18Pct: ps.filter(p => tod(p.w3) >= 18 * 60).length / Math.max(1, ps.length) };
}
