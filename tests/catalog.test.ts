import { describe, expect, it } from 'vitest';
import { COUNTRIES, MODELS } from '../src/model/defaults';
import { normalize } from '../src/model/normalize';
import { simulate } from '../src/engine/simulate';

describe('catálogo del selector de bodegas', () => {
  it('7 países; solo Jamaica tiene datos (el resto, «Próximamente»), con el nombre del país', () => {
    expect(COUNTRIES.map(c => c.name)).toEqual(['Argentina', 'Colombia', 'Costa Rica', 'El Salvador', 'Jamaica', 'Perú', 'República Dominicana']);
    expect(COUNTRIES.filter(c => c.warehouses.length).map(c => c.code)).toEqual(['JM']);
    COUNTRIES.forEach(c => c.warehouses.forEach(f => { const w = f(); expect([w.name, w.country]).toEqual([c.name, c.name]); }));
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
