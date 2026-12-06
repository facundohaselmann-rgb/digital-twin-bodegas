import { describe, expect, it } from 'vitest';
import { sorterWarehouse } from '../src/model/defaults';
import { assignChutes, serviceFrac } from '../src/model/chutes';

describe('bocas del sorter asignadas solas', () => {
  it('sobran bocas: una por servicio, en orden, y las que sobran al servicio con más paquetes por boca', () => {
    const w = sorterWarehouse(), keys = w.groups.flatMap((g, gi) => g.services.map((_, si) => gi + '-' + si));
    const plan = assignChutes(w);
    expect(plan.length).toBe(40);
    expect(plan.every(c => c.length === 1)).toBe(true);
    expect([...new Set(plan.flat())]).toEqual(keys); // todos los servicios, juntos y en el orden de Configuración
    // a más volumen, nunca menos bocas
    const share = (k: string) => { const [gi, si] = k.split('-').map(Number), g = w.groups[gi]; return g.sharePct * serviceFrac(g, si); };
    const cnt = (k: string, p = plan) => p.filter(c => c[0] === k).length;
    keys.forEach(a => keys.forEach(b => { if (share(a) > share(b)) expect(cnt(a)).toBeGreaterThanOrEqual(cnt(b)); }));
    const before = plan.filter(c => c[0].startsWith('0-')).length;
    w.groups[0].sharePct *= 10; // el primer grupo pasa a tener casi todo el volumen: se lleva más bocas
    expect(assignChutes(w).filter(c => c[0].startsWith('0-')).length).toBeGreaterThan(before);
  });
  it('faltan bocas: en ronda, y comparten las primeras (como reclasifica a mano el motor)', () => {
    const w = sorterWarehouse(), n = w.groups.reduce((a, g) => a + g.services.length, 0);
    w.sorting.sorter.chutes = n - 3;
    const plan = assignChutes(w);
    expect(plan.map(c => c.length)).toEqual([2, 2, 2, ...Array(n - 6).fill(1)]);
    expect(plan[0]).toEqual(['0-0', plan[0][1]]);
    expect(plan.flat().length).toBe(n);
  });
});
