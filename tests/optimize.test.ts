import { describe, expect, it } from 'vitest';
import { referenceWarehouse } from '../src/model/defaults';
import { normalize } from '../src/model/normalize';
import { simulate } from '../src/engine/simulate';
import { kpis } from '../src/engine/kpis';
import { applyPlan, meanKpi, MIN_SHIFT_H, optimize, planOf, sweep, type Evaluate } from '../src/engine/optimize';
import type { Warehouse } from '../src/model/types';

const evaluate: Evaluate = async (ws, n) => ws.map(w => Array.from({ length: n }, (_, k) => kpis(simulate(w, { seed: w.seed + k, log: false }), w)));
const jam = (f: (w: Warehouse) => void = () => undefined) => { const w = referenceWarehouse(); f(w); normalize(w); return w; };

describe('plan de dotación', () => {
  it('cambia personas y horas; al acortar un turno quedan solo las pausas que siguen dentro', () => {
    const w = jam(), p = planOf(w);
    expect(p.hours).toEqual([8, 8]);
    p.staff[1] = p.staff[1].map(() => 0); p.hours = [4, 6];
    const x = applyPlan(w, p);
    expect([x.shifts[0].end, x.shifts[1].end]).toEqual(['10:00', '20:00']);
    expect(x.shifts[0].breaks).toEqual([]); // la pausa de las 10:00 queda afuera de 06:00–10:00
    expect(x.shifts[1].breaks).toHaveLength(1); // la de las 18:00 sigue dentro de 14:00–20:00
    expect(Object.values(x.shifts[1].staff).every(v => v === 0)).toBe(true);
    expect(w.shifts[0].end).toBe('14:00'); // no toca la original
  });
});

describe('optimización', () => {
  it('baja el costo de mano de obra y el resultado cumple la meta', async () => {
    const w = jam(x => { x.volumePct = 20; });
    const res = await optimize(w, evaluate, { reps: 2, confirm: 3, maxSteps: 8 });
    expect(res.feasible).toBe(true);
    expect(res.relaxed).toEqual([]);
    expect(meanKpi(res.best.runs, 'laborCost')).toBeLessThan(meanKpi(res.base.runs, 'laborCost'));
    expect(res.best.plan.hours.every(h => h >= MIN_SHIFT_H)).toBe(true);
    expect(meanKpi(res.best.runs, 'unfinished')).toBe(0);
    expect(meanKpi(res.best.runs, 'cptPct')).toBeGreaterThanOrEqual(0.95);
    expect(meanKpi(res.best.runs, 'timeP90')).toBeLessThanOrEqual(24 * 60);
  }, 60000);

  it('si el P90 no se puede bajar con gente (lo fija el horario de los camiones), lo avisa y no lo deja empeorar', async () => {
    const w = jam(x => { x.volumePct = 20; });
    const res = await optimize(w, evaluate, { reps: 2, confirm: 2, maxSteps: 3, goal: { cptMin: 0.95, p90MaxMin: 12 * 60 } });
    expect(res.relaxed).toEqual(['p90']);
    expect(res.feasible).toBe(true);
    expect(meanKpi(res.best.runs, 'timeP90')).toBeLessThanOrEqual(res.goal.p90MaxMin);
    expect(res.goal.p90MaxMin).toBeGreaterThan(20 * 60);
  }, 60000);
});

describe('barrido de volumen', () => {
  it('simula del 80 % al 200 % y el costo por paquete baja al subir el volumen sin horas extra', async () => {
    const rows = await sweep(jam(), evaluate, 1);
    expect(rows.map(r => r.pct)).toEqual([80, 100, 120, 140, 160, 180, 200]);
    expect(meanKpi(rows[0].runs, 'costPerPkg')).toBeGreaterThan(meanKpi(rows[1].runs, 'costPerPkg'));
    expect(rows[1].ok).toBe(true);
  }, 60000);
});
