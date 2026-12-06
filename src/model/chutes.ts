/* Bocas del sorter: qué servicio cae en cada boca. La asignación es automática (editarla queda pendiente).
   Con más servicios que bocas se reparten en ronda, y las bocas con más de un servicio se reclasifican a mano (así lo simula el motor).
   Si sobran bocas: una por servicio y las que sobran, según el volumen esperado de cada servicio. */
import type { SortingGroup, Warehouse } from './types';

/** Parte de los paquetes del grupo que va a cada servicio, como la reparte la simulación (por peso; sin pesos, en partes iguales). */
export function serviceFrac(g: SortingGroup, si: number): number {
  const tw = g.services.reduce((a, s) => a + Math.max(0, s.weight), 0);
  return tw > 0 ? Math.max(0, g.services[si].weight) / tw : 1 / g.services.length;
}

/** Servicios ("grupo-servicio") de cada boca, en orden: boca 1, boca 2, … */
export function assignChutes(w: Warehouse): string[][] {
  const n = Math.max(1, w.sorting.sorter.chutes), tot = w.groups.reduce((a, g) => a + g.sharePct, 0) || 1;
  const keys: string[] = [], share: number[] = [];
  w.groups.forEach((g, gi) => g.services.forEach((_, si) => { keys.push(gi + '-' + si); share.push((g.sharePct / tot) * serviceFrac(g, si)); }));
  if (keys.length >= n || !keys.length) { const out = Array.from({ length: n }, () => [] as string[]); keys.forEach((k, i) => out[i % n].push(k)); return out; }
  // cada boca que sobra va al servicio con más paquetes por boca
  const cnt = keys.map(() => 1);
  for (let extra = n - keys.length; extra > 0; extra--) {
    let best = 0;
    share.forEach((s, i) => { if (s / cnt[i] > share[best] / cnt[best]) best = i; });
    cnt[best]++;
  }
  return keys.flatMap((k, i) => Array.from({ length: cnt[i] }, () => [k]));
}
