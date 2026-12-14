import { describe, expect, it } from 'vitest';
import { jamaicaWarehouse, pachecoWarehouse, sorterWarehouse } from '../src/model/defaults';
import { normalize } from '../src/model/normalize';
import { simulate } from '../src/engine/simulate';
import { apply, forkAt, freshState } from '../src/plan/plan';
import { buildWorld, chuteAt, fxPath, selectZone, updateWorld, zoneAt } from '../src/plan/plan3d';

describe('plano 3D', () => {
  const w = jamaicaWarehouse(); normalize(w);
  const r = simulate(w, { log: false });
  const W = buildWorld(w);
  it('un canasto por servicio, una estantería por ruta y un lugar por unidad de Stage out, desde el layout', () => {
    const services = w.groups.reduce((a, g) => a + g.services.length, 0), so = w.groups.filter(g => g.dest === 'stageout').length;
    expect(W.stats.cages).toBe(services);
    expect(W.fills.keys('bk:').length).toBe(services);
    expect(W.fills.keys('rt:').length).toBe(w.routes.count);
    expect(W.fills.keys('ln:').length).toBe(so * w.capacity.stageOutSlots);
    expect(W.stats.tables).toBeGreaterThanOrEqual(w.capacity.stations.sort + w.capacity.stations.reverify + w.capacity.stations.branch);
    expect(W.stats.chutes).toBe(0); // manual: sin cinta
    expect(new Set(W.anchors.filter(a => a.level === 'zone').map(a => a.key.split(':')[1]))).toEqual(new Set(['inbound', 'decon', 'hospital', 'sort', 'group', 'reverify', 'stage', 'branch', 'shelf', 'returns']));
  });
  it('lo fijo se dibuja en pocos objetos (uno por color), no uno por caja', () => {
    let meshes = 0;
    W.scene.traverse(o => { if ((o as { isMesh?: boolean }).isMesh) meshes++; });
    expect(W.stats.fixed).toBeGreaterThan(500);
    expect(meshes).toBeLessThan(60);
  });
  it('el momento del reproductor llena canastos y carriles, muestra camiones y personal, y da los textos del 2D', () => {
    const S = freshState(w), gi = w.groups.findIndex(g => g.dest === 'stageout'), cap = w.capacity.basketPkgs;
    S.bk['0-0'] = Math.round(cap / 2); S.closed['0-0'] = true; S.lane[gi] = 2; S.lanePk[gi] = 40; S.tk[gi] = 1; S.stB = 3;
    const smp = { ...r.samples[0], busy: { ...r.samples[0].busy, sort: 2 }, duty: { ...r.samples[0].duty, sort: 2, decon: 1 } };
    const lb = updateWorld(W, S, 600, w, r, smp);
    expect(W.fills.level.get('bk:0-0')).toBeCloseTo(0.5, 1);
    expect(W.fills.level.get('lid:0-0')).toBe(1);
    expect([0, 1, 2].map(i => W.fills.level.get(`ln:${gi}:${i}`))).toEqual([1, 1, 0]);
    expect(W.trucks.get('tk:' + gi)!.visible).toBe(true);
    expect([0, 1, 2, 3].map(i => W.fills.level.get('ib' + i))).toEqual([1, 1, 1, 0]);
    expect(W.crowd.shown).toBeGreaterThanOrEqual(3);
    expect(W.crowd.busy).toBeGreaterThanOrEqual(2);
    expect(lb.get('z:sort')!.badge).toBe('2/2');
    expect(lb.get('d:bk:0-0')!.sub).toBe(String(Math.round(cap / 2)));
  });
  it('tocar el piso elige la zona de abajo, como en el 2D; el borde verde la marca', () => {
    const z = W.L.zones.find(a => a.kind === 'sort')!;
    expect(zoneAt(W, z.x + z.w / 2, z.y + z.h / 2)).toBe('sort:');
    expect(zoneAt(W, -5, -5)).toBeNull();
    selectZone(W, 'sort:'); expect(W.sel.visible).toBe(true);
    selectZone(W, null); expect(W.sel.visible).toBe(false);
  });
  it('con sorter: cinta con todas sus bocas, cada una con su saca (los grupos no llevan canastos)', () => {
    const ws = sorterWarehouse(); normalize(ws);
    const S = buildWorld(ws);
    expect([S.stats.chutes, S.stats.bags, S.stats.cages]).toEqual([ws.sorting.sorter.chutes, ws.sorting.sorter.chutes, 0]);
    expect(S.stats.stations).toBe(0); // la desconsolidación está al lado: sin cinta de alimentación
  });
  it('Pacheco: cinta de alimentación con sus 10 puestos en la desconsolidación, sacas en las 50 bocas, sin Scan 2 y un camión por puerta', () => {
    const wp = pachecoWarehouse(); normalize(wp);
    const P = buildWorld(wp), d = wp.layout!.zones.find(z => z.kind === 'decon')!;
    expect(P.stats.stations).toBe(10);
    expect(P.hub.sort.every(p => p.x >= d.x && p.x <= d.x + d.w && p.z >= d.y && p.z <= d.y + d.h)).toBe(true);
    expect([P.stats.chutes, P.stats.bags, P.stats.cages]).toEqual([50, 50, 0]);
    const p = fxPath(P, wp, 'sort', '0-0')!; // sale de un puesto de volcado, sigue la cinta y su curva y entra al sorter
    expect(P.hub.sort).toContain(p.pts[0]);
    expect(p.pts).toContain(P.hub.belt![0]);
    expect(p.pts.length).toBeGreaterThan(6);
    expect(new Set(wp.groups.map((_, gi) => P.trucks.get('tk:' + gi))).size).toBe(4); // 32 despachos por 4 puertas
    expect(P.anchors.some(a => a.key === 'z:reverify')).toBe(false); // nadie reverifica
    expect(P.anchors.filter(a => a.key.startsWith('d:of:')).length).toBe(2); // las dos oficinas
    expect(P.anchors.filter(a => a.key.startsWith('z:group:')).every(a => a.level === 'detail')).toBe(true); // 33 nombres: de cerca
    const w0 = { ...wp, capacity: { ...wp.capacity, doors: 0 } }, P0 = buildWorld(w0); // sin puertas limitadas, cada camión va a la puerta de su grupo
    const S = freshState(w0), gi = 0, other = w0.groups.findIndex((_, i) => i !== gi && P0.trucks.get('tk:' + i) === P0.trucks.get('tk:' + gi));
    S.tk[other] = 1; // el camión de otro grupo de la misma puerta: se ve el camión y la etiqueta de la puerta dice cuál es
    const lb = updateWorld(P0, S, 600, w0, simulate(w0, { log: false }), null);
    expect(P0.trucks.get('tk:' + gi)!.visible).toBe(true);
    expect(lb.get('d:tk:' + gi)!.title.startsWith(w0.groups[other].name.slice(0, 10))).toBe(true);
  });
  it('puertas y autoelevadores (Pacheco): un camión por puerta, la playa, los pallets del stage in y los autoelevadores en movimiento', () => {
    const wp = pachecoWarehouse(); normalize(wp);
    const r = simulate(wp), P = buildWorld(wp), S = freshState(wp);
    expect([P.slots.length, P.forks.length]).toEqual([4, 2]);
    let kinds = '', maxPal = 0, checked = 0;
    for (const e of r.log) {
      if (e.e === 'dk') expect(S.dk[e.d as number]).toBeNull(); // nunca dos camiones en la misma puerta
      apply(S, e);
      expect(S.pal).toBeGreaterThanOrEqual(0);
      maxPal = Math.max(maxPal, S.pal);
      if (e.e === 'dk' && !kinds.includes(e.k as string)) { // el primero de entrada y el primero de salida: se ve el camión y la etiqueta dice la puerta
        kinds += e.k;
        const d = e.d as number, lb = updateWorld(P, S, e.t, wp, r, null);
        expect(P.slots[d].tk!.visible).toBe(true);
        expect(lb.get('d:tk:' + P.slots[d].gi)!.title.startsWith(`P${d + 1} · `)).toBe(true);
        expect(lb.has('d:yard')).toBe(true);
      }
      if (e.e === 'fk' && checked < 2) { // a mitad de la ida, el autoelevador está entre la puerta (o el stage in) y su destino, con el pallet
        const f = forkAt(S, e.f as number, e.t + (e.m as number) / 4, P.fkPts.door, P.fkPts.stage, P.fkPts.decon)!;
        expect(f.load).toBe(true);
        expect(f.p).not.toEqual(P.fkPts.park[e.f as number]);
        checked++;
      }
    }
    expect(kinds.length).toBe(2);
    expect(maxPal).toBeGreaterThan(0);
    expect(S.fk.every(f => f === null)).toBe(true); // al final de la corrida, todos libres
  });
  it('la inducción y la boca 1 van en la punta de la cinta más cercana a la desconsolidación', () => {
    const ws = sorterWarehouse(); normalize(ws);
    const s = ws.layout!.zones.find(z => z.kind === 'sort')!, d = ws.layout!.zones.find(z => z.kind === 'decon')!, mid = s.x + s.w / 2;
    const a = buildWorld(ws);
    expect(a.chutes[0].r[0]).toBeLessThan(mid); // modelos: desconsolidación a la izquierda, como siempre
    expect(a.hub.belt![0].x).toBeLessThan(mid);
    d.x = s.x + s.w + 1; // la desconsolidación pasa a la derecha del sorter
    const b = buildWorld(ws);
    expect(b.chutes.length).toBe(a.chutes.length);
    expect(b.chutes[0].r[0]).toBeGreaterThan(mid);
    expect(b.hub.belt![0].x).toBeGreaterThan(mid);
    expect(b.spots.sort.slice(0, ws.sorting.sorter.inductionPoints).every(([x]) => x > mid)).toBe(true); // los puestos de inducción
  });
  it('bocas asignadas: cada paquete baja por una boca de su servicio; tocar una boca la elige y su etiqueta dice su número y servicio', () => {
    const ws = sorterWarehouse(); normalize(ws);
    const S = buildWorld(ws), k = S.chutes.findIndex(c => c.keys[0] === '0-0');
    expect(S.chutes.length).toBe(40);
    const own = S.chutes.flatMap((c, i) => (c.keys.includes('0-0') ? [i] : []));
    for (let n = 0; n < own.length * 2; n++) { // va pasando por todas sus bocas
      const p = fxPath(S, ws, 'sort', '0-0')!, end = p.pts[2], r = S.chutes[own[n % own.length]].r;
      expect(end.x >= r[0] && end.x <= r[1] && end.z >= r[2] && end.z <= r[3]).toBe(true);
      expect(p.pts[3].distanceTo(end)).toBeLessThan(1.2); // y cae en la saca de esa boca
    }
    expect(S.hub.bk.get('0-0')).toBe(S.hub.chute.get('0-0')![0][2]); // lo juntado por el servicio sale de su primera saca
    const r = S.chutes[k].r;
    expect(chuteAt(S, (r[0] + r[1]) / 2, (r[2] + r[3]) / 2)).toBe('chute:' + (k + 1));
    expect(chuteAt(S, -5, -5)).toBeNull();
    selectZone(S, 'chute:' + (k + 1)); expect(S.sel.visible).toBe(true);
    const lb = updateWorld(S, freshState(ws), 0, ws, simulate(ws, { log: false }), null).get('d:ch:' + k)!;
    expect(lb.title).toContain(String(k + 1));
    expect(lb.sub!.startsWith(ws.groups[0].services[0].name.slice(0, 8))).toBe(true);
  });
  it('los paquetes que se mueven: de la mesa a su canasto, del carril al camión; 1 de cada N con el selector', () => {
    const gi = w.groups.findIndex(g => g.dest === 'stageout'), F = W.flights;
    const s1 = fxPath(W, w, 'sort', '0-0')!, bk = W.hub.bk.get('0-0')!, end = s1.pts[s1.pts.length - 1];
    expect(s1.who).toBe('sort'); // a mano: lo lleva una persona, por el piso, hasta el frente del canasto
    expect(s1.pts.every(p => p.y === 0)).toBe(true);
    expect(Math.hypot(end.x - bk.x, end.z - bk.z)).toBeLessThan(1);
    expect(s1.color).toBe(w.groups[0].reverify ? 0xff7448 : 0x8cc83f);
    const ld = fxPath(W, w, 'load', gi)!;
    expect(ld.pts[0].equals(W.hub.lane.get(gi)!)).toBe(true);
    expect(ld.pts[1].equals(W.hub.door.get(gi)!)).toBe(true);
    expect(fxPath(W, w, 'route', 0)!.who).toBe('branch');
    F.clear(); F.every = 2;
    for (let i = 0; i < 10; i++) F.offer(s1.pts, s1.color, [0.3, 0.2, 0.3], 0);
    F.step(100);
    expect(F.active).toBe(5);
    expect(F.mesh.count).toBe(5);
    F.step(5000); // ya llegaron
    expect(F.active).toBe(0);
    F.every = 1;
  });
  it('quien camina con un paquete es uno de los que trabajan: no se duplica y, sin nadie libre, ese paquete no se dibuja', () => {
    const F = W.flights, S = freshState(w), s1 = fxPath(W, w, 'sort', '0-0')!;
    const smp = { ...r.samples[0], busy: { ...r.samples[0].busy, sort: 1 }, duty: { ...r.samples[0].duty, sort: 2 } };
    F.clear(); F.every = 1;
    updateWorld(W, S, 600, w, r, smp); const quietos = W.crowd.shown;
    F.offer(s1.pts, s1.color, [0.3, 0.2, 0.3], 0, 'sort', 1); // camina el único que trabaja
    expect(F.offer(s1.pts, s1.color, [0.3, 0.2, 0.3], 0, 'sort', 1)).toBe(false); // no hay otro libre: no vuela solo
    F.step(100);
    expect([F.active, F.walking('sort'), F.walkers[0].count]).toEqual([1, 1, 1]);
    updateWorld(W, S, 600, w, r, smp);
    expect(W.crowd.shown).toBe(quietos - 1);
    F.clear();
  });
});
