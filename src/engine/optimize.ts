/* Optimización de dotación y barrido de volumen, con el mismo motor.
   Meta: el menor costo de mano de obra con CPT global ≥ 95 %, P90 WI-2 → RC-0 < 24 h y nada pendiente al cierre.
   Búsqueda local: si no se cumple, suma de a una persona donde más acerca a la meta; después saca gente,
   acorta turnos (mínimo 6 h), cierra un turno pasando su gente a otro o pasa gente a un turno más barato,
   mientras siga cumpliendo. Todas las dotaciones se prueban con las mismas semillas, así las diferencias
   son de la dotación y no del azar. El resultado se confirma con más corridas. */
import { STAFFED, type Warehouse } from '../model/types';
import { DAY, fmtHM, hm } from '../model/time';
import type { Kpis } from './kpis';

export interface Goal { cptMin: number; p90MaxMin: number }
export const GOAL: Goal = { cptMin: 0.95, p90MaxMin: 24 * 60 };
export const MIN_SHIFT_H = 6;
export const SWEEP_PCT = [80, 100, 120, 140, 160, 180, 200];

/** Personas por turno (en el orden de STAFFED) y horas de cada turno. */
export interface Plan { staff: number[][]; hours: number[] }
export interface Eval { plan: Plan; runs: Kpis[] }
export interface OptResult {
  base: Eval; best: Eval;
  /** Corridas de confirmación que cumplen la meta, de `of`. */
  meets: number; of: number;
  /** Metas que ni sumando gente se alcanzan (p. ej. por el horario de los camiones): se exige no empeorar el punto de partida. */
  relaxed: ('cpt' | 'p90')[];
  /** false = queda trabajo pendiente aun con más gente. */
  feasible: boolean;
  goal: Goal; sims: number;
}
export type Evaluate = (ws: Warehouse[], n: number) => Promise<Kpis[][]>;
export interface Step { phase: 'repair' | 'down' | 'confirm'; step: number; laborCost: number }

const mean = (runs: Kpis[], k: keyof Kpis): number => { const v = runs.map(r => r[k]).filter(Number.isFinite); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN; };
// sin paquetes no hay nada atrasado: CPT 100 % y P90 0
const cptOf = (runs: Kpis[]): number => { const c = mean(runs, 'cptPct'); return Number.isFinite(c) ? c : 1; };
const p90Of = (runs: Kpis[]): number => { const p = mean(runs, 'timeP90'); return Number.isFinite(p) ? p : 0; };
const ok = (runs: Kpis[], g: Goal): boolean => mean(runs, 'unfinished') === 0 && cptOf(runs) >= g.cptMin && p90Of(runs) <= g.p90MaxMin;
/** Qué tan lejos de la meta: 1000 paquetes pendientes ≈ 10 pp de CPT ≈ 1 h de P90. */
const gap = (runs: Kpis[], g: Goal): number => mean(runs, 'unfinished') / 1000 + Math.max(0, g.cptMin - cptOf(runs)) * 10 + Math.max(0, p90Of(runs) - g.p90MaxMin) / 60;

const durH = (start: string, end: string): number => { const d = ((hm(end) ?? 0) - (hm(start) ?? 0) + DAY) % DAY; return (d || DAY) / 60; };
export const planOf = (w: Warehouse): Plan => ({ staff: w.shifts.map(s => STAFFED.map(p => s.staff[p])), hours: w.shifts.map(s => durH(s.start, s.end)) });
const key = (p: Plan): string => JSON.stringify(p);

/** Copia de la bodega con la dotación y las horas del plan. Al acortar un turno, quedan solo las pausas que siguen dentro. */
export function applyPlan(w: Warehouse, p: Plan): Warehouse {
  const x = structuredClone(w);
  x.shifts.forEach((s, i) => {
    STAFFED.forEach((k, j) => { s.staff[k] = p.staff[i][j]; });
    if (Math.abs(p.hours[i] - durH(s.start, s.end)) < 1e-9) return;
    const st = hm(s.start) ?? 0, len = p.hours[i] * 60;
    s.end = fmtHM(st + len);
    s.breaks = s.breaks.filter(b => { const o = ((hm(b.start) ?? 0) - st + DAY) % DAY; return o + b.minutes <= len; });
  });
  return x;
}

/** Costo nominal de la semana (personas × horas × costo hora × días): para no simular cambios que no bajan el costo. */
const nominal = (w: Warehouse, p: Plan): number => w.shifts.reduce((a, s, i) => a + p.staff[i].reduce((x, y) => x + y, 0) * p.hours[i] * s.costPerHour * s.days.filter(Boolean).length, 0);

function addMoves(p: Plan): Plan[] {
  const out: Plan[] = [];
  p.staff.forEach((row, i) => row.forEach((_, j) => { const q = structuredClone(p); q.staff[i][j]++; out.push(q); }));
  return out;
}
function downMoves(w: Warehouse, p: Plan): Plan[] {
  const out: Plan[] = [], S = p.staff.length, has = (i: number) => p.staff[i].some(v => v > 0);
  for (let i = 0; i < S; i++) {
    p.staff[i].forEach((v, j) => {
      if (!v) return;
      let q = structuredClone(p); q.staff[i][j]--; out.push(q);
      for (let t = 0; t < S; t++) if (t !== i) { q = structuredClone(p); q.staff[i][j]--; q.staff[t][j]++; out.push(q); } // pasar una persona a otro turno
    });
    if (!has(i)) continue;
    if (p.hours[i] - 1 >= MIN_SHIFT_H) { const q = structuredClone(p); q.hours[i]--; out.push(q); }
    for (let t = 0; t < S; t++) if (t !== i) { const q = structuredClone(p); q.staff[t] = q.staff[t].map((v, j) => v + q.staff[i][j]); q.staff[i] = q.staff[i].map(() => 0); out.push(q); } // cerrar el turno i
  }
  const now = nominal(w, p);
  const seen = new Set<string>();
  return out.filter(q => nominal(w, q) < now - 1e-6 && !seen.has(key(q)) && seen.add(key(q)));
}

export async function optimize(w: Warehouse, evaluate: Evaluate, o: { reps?: number; confirm?: number; goal?: Goal; maxSteps?: number; onStep?: (s: Step) => void } = {}): Promise<OptResult> {
  const reps = o.reps ?? 5, confirm = o.confirm ?? 20, maxSteps = o.maxSteps ?? 80, goal = { ...(o.goal ?? GOAL) };
  let sims = 0;
  const ev = async (plans: Plan[], n: number): Promise<Eval[]> => { const rs = await evaluate(plans.map(p => applyPlan(w, p)), n); sims += plans.length * n; return plans.map((plan, i) => ({ plan, runs: rs[i] })); };
  const cost = (e: Eval) => mean(e.runs, 'laborCost');
  // las primeras `reps` semillas de la confirmación son las mismas de la búsqueda
  const base = (await ev([planOf(w)], confirm))[0];
  let cur: Eval = { plan: base.plan, runs: base.runs.slice(0, reps) }, step = 0;

  // 1. si no se cumple, sumar gente
  while (!ok(cur.runs, goal) && step < maxSteps) {
    o.onStep?.({ phase: 'repair', step: ++step, laborCost: cost(cur) });
    const best = (await ev(addMoves(cur.plan), reps)).reduce((a, b) => (gap(b.runs, goal) < gap(a.runs, goal) ? b : a));
    if (gap(best.runs, goal) >= gap(cur.runs, goal) - 1e-9) break;
    cur = best;
  }
  const relaxed: OptResult['relaxed'] = [];
  if (!ok(cur.runs, goal) && mean(cur.runs, 'unfinished') === 0) {
    if (cptOf(cur.runs) < goal.cptMin) relaxed.push('cpt');
    if (p90Of(cur.runs) > goal.p90MaxMin) relaxed.push('p90');
  }
  // lo que no se arregla con gente queda como límite: no empeorar el punto de partida (con un margen chico por el azar)
  const relax = (runs: Kpis[]): void => {
    if (relaxed.includes('cpt')) goal.cptMin = Math.min(o.goal?.cptMin ?? GOAL.cptMin, cptOf(runs) - 0.005);
    if (relaxed.includes('p90')) goal.p90MaxMin = Math.max(o.goal?.p90MaxMin ?? GOAL.p90MaxMin, p90Of(runs) + 15);
  };
  relax(cur.runs);
  const path = [cur];

  // 2. bajar el costo mientras se siga cumpliendo
  while (ok(cur.runs, goal) && step < maxSteps) {
    o.onStep?.({ phase: 'down', step: ++step, laborCost: cost(cur) });
    const cands = downMoves(w, cur.plan);
    if (!cands.length) break;
    const good = (await ev(cands, reps)).filter(e => ok(e.runs, goal)).sort((a, b) => cost(a) - cost(b));
    if (!good.length || cost(good[0]) >= cost(cur) - 1e-6) break;
    cur = good[0]; path.push(cur);
  }

  // 3. confirmar con más corridas; si no alcanza, volver un paso atrás
  o.onStep?.({ phase: 'confirm', step: ++step, laborCost: cost(cur) });
  const start = key(path[0].plan) === key(base.plan) ? base : (await ev([path[0].plan], confirm))[0];
  relax(start.runs);
  for (let i = path.length - 1; i >= 0; i--) {
    const c = i === 0 ? start : (await ev([path[i].plan], confirm))[0];
    if (ok(c.runs, goal) || i === 0) {
      const g = { ...goal };
      return { base, best: c, meets: c.runs.filter(r => ok([r], g)).length, of: confirm, relaxed, feasible: ok(c.runs, g), goal: g, sims };
    }
  }
  throw new Error('optimize: sin plan'); // no pasa: path[0] siempre existe
}

export interface SweepRow { pct: number; runs: Kpis[]; ok: boolean; meets: number }
/** La misma bodega a varios volúmenes (relativos al actual), cada uno con n corridas. */
export async function sweep(w: Warehouse, evaluate: Evaluate, n: number, goal: Goal = GOAL): Promise<SweepRow[]> {
  const ws = SWEEP_PCT.map(pct => ({ ...structuredClone(w), volumePct: w.volumePct * pct / 100 }));
  const rs = await evaluate(ws, n);
  return SWEEP_PCT.map((pct, i) => ({ pct, runs: rs[i], ok: ok(rs[i], goal), meets: rs[i].filter(r => ok([r], goal)).length }));
}
export { mean as meanKpi };
