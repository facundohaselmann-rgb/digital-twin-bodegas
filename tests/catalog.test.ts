import { describe, expect, it } from 'vitest';
import { COUNTRIES, MODELS } from '../src/model/defaults';
import { normalize } from '../src/model/normalize';
import { simulate } from '../src/engine/simulate';

describe('catálogo del selector de bodegas', () => {
  it('Jamaica y Perú, cada bodega con el nombre de su país', () => {
    expect(COUNTRIES.map(c => c.name)).toEqual(['Jamaica', 'Perú']);
    COUNTRIES.forEach(c => c.warehouses.forEach(f => { const w = f(); expect([w.name, w.country]).toEqual([c.name, c.name]); }));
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
