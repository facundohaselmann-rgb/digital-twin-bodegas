import { describe, expect, it } from 'vitest';
import { COUNTRIES, MODELS, newProject } from '../src/model/defaults';
import { inductionAtEnd } from '../src/model/layout';
import { normalize } from '../src/model/normalize';
import { simulate } from '../src/engine/simulate';

describe('catálogo del selector de bodegas', () => {
  it('7 países; Argentina y Jamaica tienen datos (el resto, «Próximamente»), cada bodega con su país', () => {
    expect(COUNTRIES.map(c => c.name)).toEqual(['Argentina', 'Colombia', 'Costa Rica', 'El Salvador', 'Jamaica', 'Perú', 'República Dominicana']);
    expect(COUNTRIES.filter(c => c.warehouses.length).map(c => c.code)).toEqual(['AR', 'JM']);
    COUNTRIES.forEach(c => c.warehouses.forEach(f => expect(f().country).toBe(c.name)));
  });

  it('Pacheco: sorter de 50 bocas, 32 proveedores que salen por camión sin reverificar, y el plano de fondo a la medida del layout', () => {
    const f = COUNTRIES.find(c => c.code === 'AR')!.warehouses[0], w = f(), plan = f.plan!();
    expect([w.name, w.sorting.type, w.sorting.sorter.chutes, w.sorting.sorter.machinePerHour]).toEqual(['Pacheco', 'sorter', 50, 7500]);
    expect(w.groups.length).toBe(32); // calibrada: los proveedores de los eventos de Tracking, con su boca y su despacho
    expect(w.groups.every(g => g.dest === 'stageout' && !g.reverify && g.outbound.length >= 1 && g.services.length === 1)).toBe(true);
    expect(w.notes).toContain('Tracking');
    expect(w.routes.count).toBe(0);
    expect(plan.w * plan.scale).toBeCloseTo(w.layout!.widthM, 1);
    expect(plan.h * plan.scale).toBeCloseTo(w.layout!.heightM, 1);
    expect(inductionAtEnd(w.layout!)).toBe(true); // la inducción, a la derecha como en el plano
    const L = w.layout!; // cada proveedor tiene su zona de contenedores, su carril y su puerta, adentro del depósito
    for (const g of w.groups) for (const k of ['group', 'stage', 'outDoor']) {
      const z = L.zones.find(a => a.kind === k && a.ref === g.id)!;
      expect(z.x >= 0 && z.y >= 0 && z.x + z.w <= L.widthM && z.y + z.h <= L.heightM, g.name + ' ' + k).toBe(true);
    }
    expect(newProject(w, plan).plan).toEqual(plan);
    expect(L.fixtures!.map(f => f.kind).sort()).toEqual(['column', 'column', 'office', 'office']); // columnas y oficinas del plano
    const n = structuredClone(w); normalize(n);
    expect(n.layout!.fixtures).toEqual(L.fixtures); // se guardan y vuelven a abrir
  });

  it('costos fijos de catálogo por tamaño: manual chico < Modelo (PTL) < sorter', () => {
    const fixed = (w: ReturnType<typeof MODELS[number]>) => w.costs.fixed.filter(f => !f.sorting || f.sorting === w.sorting.type).reduce((a, f) => a + f.usdMonth, 0);
    const [ptl, chico, sorter] = MODELS.map(f => fixed(f()));
    expect(chico).toBeLessThan(ptl);
    expect(ptl).toBeLessThan(sorter);
  });

  it('modelos: Pick to Light, manual chico de un turno y sorter de 40 bocas', () => {
    const [ptl, chico, sorter] = MODELS.map(f => f());
    expect(ptl.sorting.type).toBe('ptl');
    expect([chico.sorting.type, chico.shifts.length]).toEqual(['manual', 1]);
    expect([sorter.sorting.type, sorter.sorting.sorter.chutes]).toEqual(['sorter', 40]);
  });

  it('cada bodega predefinida se valida sin avisos y termina la semana sin pendientes', () => {
    for (const f of [...COUNTRIES.flatMap(c => c.warehouses), ...MODELS]) {
      const w = f();
      expect(normalize(w), w.name).toEqual([]);
      expect(simulate(w, { log: false }).totals.unfinished, w.name).toBe(0);
    }
  }, 60000);

  it('cada llamada da una copia nueva: abrir una bodega no cambia la predefinida', () => {
    const a = MODELS[1](); a.name = 'cambiada';
    expect(MODELS[1]().name).toBe('Modelo manual chico');
  });
});
