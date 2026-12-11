/* Disposición de la bodega en metros y distancias entre zonas. */
import type { Layout, PlanBackground, ProcessKey, Project, Travel, Warehouse, Zone, ZoneKind } from './types';

/** Valores de catálogo (estándar de la industria, editables). */
export const DEFAULT_TRAVEL: Travel = {
  speeds: { walk: 1.2, cart: 1.0, jack: 0.8, forklift: 2.0 },
  handleSec: 30,
  modes: { unload: 'cart', feed: 'cart', baskets: 'cart', containers: 'cart', load: 'cart', hospital: 'walk' },
};

const r1 = (x: number): number => Math.round(x * 10) / 10;
const zone = (kind: ZoneKind, ref: string, x: number, y: number, w: number, h: number): Zone => ({ kind, ref, x: r1(x), y: r1(y), w: r1(w), h: r1(h) });

/** Disposición por defecto (50 × 30 m): la del plano esquemático de la presentación de Jamaica, más una franja de retornos abajo. */
export function autoLayout(w: Warehouse): Layout {
  const so = w.groups.filter(g => g.dest !== 'branch'), br = w.groups.filter(g => g.dest === 'branch');
  const zones: Zone[] = [
    // las zonas que se pasan la carga de mano en mano se tocan (sin viaje); las separadas suman traslado
    zone('inbound', '', 0.5, 6, 5.3, 6.1),
    zone('decon', '', 0.5, 12.1, 5.3, 4.6),
    zone('sort', '', 5.8, 11.4, 25.7, 3.1),
    zone('hospital', '', 0.5, 17.5, 5.3, 4.6),
    zone('reverify', '', 31.5, 1.4, 3.8, 10),
  ];
  // zonas de canastos repartidas a lo ancho de la línea de sorting
  const row = (list: typeof so, y0: number, y1: number, maxW: number): void => {
    const n = list.length, zw = n ? Math.min(maxW, (25 - 0.4 * (n - 1)) / n) : 0;
    list.forEach((g, k) => zones.push(zone('group', g.id, 6.5 + k * (zw + 0.4), y0, zw, y1 - y0)));
  };
  row(so, 1, 11.4, 8.5);
  row(br, 14.5, 24.5, 14);
  const laneH = so.length ? (9.3 - 0.2 * (so.length - 1)) / so.length : 0;
  so.forEach((g, k) => {
    const y = 1.8 + k * (laneH + 0.2);
    zones.push(zone('stage', g.id, 35.3, y, 14.2, laneH), zone('outDoor', g.id, 49.5, y + 0.15, 0.5, Math.max(0.3, laneH - 0.3)));
  });
  if (br.length) zones.push(zone('branch', '', 31.5, 14.5, 18, 10), zone('exit', '', 49.5, 18.5, 0.5, 3), zone('shelf', '', 31.5, 24.5, 9, 5));
  // retornos al lado de la estantería (los vencidos pasan sin viaje) y su puerta RT-2 en la pared
  zones.push(br.length ? zone('returns', '', 40.5, 24.5, 9, 5) : zone('returns', '', 31.5, 24.5, 18, 5), zone('rt2Door', '', 49.5, 25.5, 0.5, 3));
  return { widthM: 50, heightM: 30, zones };
}

/** Crea la disposición si la bodega no tiene (proyectos anteriores a la iteración 4).
    Con disposición, el cambio de puesto es 2 min + caminata: el valor viejo de 5 min pasa a 2. */
export function ensureLayout(w: Warehouse): Layout {
  if (!w.layout) { w.layout = autoLayout(w); if (w.multiskill.changeMin === 5) w.multiskill.changeMin = 2; }
  return w.layout;
}

/** Ajusta el tamaño de la bodega al plano en todos los escenarios; `f` escala las zonas (al corregir la escala). */
export function fitPlan(p: Project, bg: PlanBackground, f = 1): void {
  p.scenarios.forEach(s => {
    const L = ensureLayout(s.warehouse);
    L.widthM = bg.w * bg.scale;
    L.heightM = bg.h * bg.scale;
    if (f !== 1) [...L.zones, ...(L.fixtures ?? [])].forEach(z => { z.x *= f; z.y *= f; z.w *= f; z.h *= f; });
  });
}

export const zoneKey = (z: { kind: ZoneKind; ref: string }): string => z.kind + ':' + z.ref;

/** La inducción del sorter va en la punta de la línea más cercana a la desconsolidación (de ahí llega la carga).
    true = la punta final (derecha si la línea es horizontal, abajo si es vertical); ahí queda también la boca 1. */
export function inductionAtEnd(L: Layout): boolean {
  const s = L.zones.find(z => z.kind === 'sort'), d = L.zones.find(z => z.kind === 'decon');
  if (!s || !d) return false;
  return s.w >= s.h ? d.x + d.w / 2 > s.x + s.w / 2 : d.y + d.h / 2 > s.y + s.h / 2;
}

/** Deja una zona por cada elemento de la configuración: conserva las dibujadas, agrega las que faltan y quita las que sobran. */
export function syncLayout(w: Warehouse): void {
  if (!w.layout) return;
  const have = new Map(w.layout.zones.map(z => [zoneKey(z), z]));
  w.layout.zones = autoLayout(w).zones.map(a => have.get(zoneKey(a)) ?? a);
  // una zona nueva puede caer fuera de una bodega dibujada más chica (p. ej. retornos en un layout de 50 × 25)
  w.layout.widthM = Math.max(w.layout.widthM, ...w.layout.zones.map(z => z.x + z.w));
  w.layout.heightM = Math.max(w.layout.heightM, ...w.layout.zones.map(z => z.y + z.h));
}

/** Distancia en ángulo recto entre los bordes más cercanos de dos zonas (0 si se tocan o se superponen).
    El recorrido dentro de cada zona ya está incluido en los tiempos estándar. */
export function zoneGap(a: Zone | null | undefined, b: Zone | null | undefined): number {
  if (!a || !b) return 0;
  const dx = Math.max(0, b.x - (a.x + a.w), a.x - (b.x + b.w));
  const dy = Math.max(0, b.y - (a.y + a.h), a.y - (b.y + b.h));
  return dx + dy;
}

export type P2 = [number, number];
/** Rectángulo sobre un tramo recto de la cinta: de `u0` a `u1` metros desde `o` en la dirección `d`, y de `v0` a `v1` a lo ancho. */
export interface Strip { o: P2; d: P2; u0: number; u1: number; v0: number; v1: number }
/** Cinta de alimentación del sorter, en metros. La dibujan el 2D y el 3D. */
export interface Feed {
  /** Vértices, en ángulo recto: de la punta lejana de la desconsolidación a la punta de la inducción. */
  path: P2[];
  /** Radio de la curva en cada vértice (0 en las puntas). */
  rad: number[];
  /** Plataforma con el singulador y el separador de pilas, en el tramo que llega a la última curva (si mide 14 m o más). */
  equip: { platform: Strip; singulator: Strip; separator: Strip } | null;
  /** Tarimas de los puestos de volcado (uno por punto de inducción, hasta 10), a los dos lados de la cinta: el signo de v es el lado. */
  stations: Strip[];
}

/** Caja (x0, x1, y0, y1) de un rectángulo sobre un tramo. */
export function stripBox(s: Strip): [number, number, number, number] {
  const px = -s.d[1], py = s.d[0], xs: number[] = [], ys: number[] = [];
  for (const u of [s.u0, s.u1]) for (const v of [s.v0, s.v1]) { xs.push(s.o[0] + s.d[0] * u + px * v); ys.push(s.o[1] + s.d[1] * u + py * v); }
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
}

/** Con sorter y la desconsolidación lejos (3 m o más, como en Pacheco), la carga llega por una cinta de alimentación: sale de la
    desconsolidación (ahí están los puestos de volcado) y llega con curvas a la punta de la inducción. Sin esa distancia, null. */
export function feedLine(L: Layout, inductionPoints: number): Feed | null {
  const s = L.zones.find(z => z.kind === 'sort'), d = L.zones.find(z => z.kind === 'decon');
  if (!s || !d || zoneGap(d, s) < 3) return null;
  const dist = (a: P2, b: P2) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const dir = (a: P2, b: P2): P2 => { const l = dist(a, b) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const sh = s.w >= s.h, end = inductionAtEnd(L), E: P2 = sh ? [end ? s.x + s.w : s.x, s.y + s.h / 2] : [s.x + s.w / 2, end ? s.y + s.h : s.y];
  const dh = d.w >= d.h, cx = d.x + d.w / 2, cy = d.y + d.h / 2;
  let A: P2 = dh ? [d.x, cy] : [cx, d.y], B: P2 = dh ? [d.x + d.w, cy] : [cx, d.y + d.h];
  if (dist(A, E) > dist(B, E)) [A, B] = [B, A]; // A: la punta de la desconsolidación del lado del sorter
  const path: P2[] = [];
  for (const p of [B, A, (sh ? [A[0], E[1]] : [E[0], A[1]]) as P2, E]) { // sin puntos repetidos ni en línea
    if (path.length && dist(p, path[path.length - 1]) < 0.05) continue;
    if (path.length >= 2) { const a = path[path.length - 2], b = path[path.length - 1]; if ((Math.abs(a[0] - b[0]) < 0.01 && Math.abs(b[0] - p[0]) < 0.01) || (Math.abs(a[1] - b[1]) < 0.01 && Math.abs(b[1] - p[1]) < 0.01)) path.pop(); }
    path.push(p);
  }
  if (path.length < 2) return null;
  const n = path.length, rad = path.map((_, i) => (i === 0 || i === n - 1 ? 0 : Math.min(1, dist(path[i - 1], path[i]) / 2, dist(path[i], path[i + 1]) / 2)));
  const k = n >= 3 ? n - 2 : n - 1, o = path[k], back = dir(path[k], path[k - 1]), lk = dist(path[k - 1], path[k]), r0 = rad[k];
  const on = (u0: number, u1: number, v0: number, v1: number): Strip => ({ o, d: back, u0, u1, v0, v1 });
  const equip = lk >= 14 ? { platform: on(-2.8, Math.min(20, lk * 0.62), -2.8, 2.8), singulator: on(r0 + 2, r0 + 5.5, -0.8, 0.8), separator: on(r0 + 7.5, r0 + 10, -0.95, 0.95) } : null;
  const d0 = dir(path[0], path[1]), lenD = Math.max(1.2, dh ? d.w : d.h), nSt = Math.max(1, Math.min(10, inductionPoints)), gap = (lenD - 1) / Math.ceil(nSt / 2);
  const stations = Array.from({ length: nSt }, (_, i): Strip => {
    const a = 0.6 + (Math.floor(i / 2) + 0.5) * gap, sd = i % 2 ? 1 : -1;
    return { o: path[0], d: d0, u0: a - 0.35, u1: a + 0.35, v0: sd * 0.62, v1: sd * 1.32 };
  });
  return { path, rad, equip, stations };
}

export interface Distances {
  unloadDecon: number; looseSort: number; deconSort: number; hospital: number; routeExit: number;
  /** Por grupo: sorting → zona de canastos. */
  sortGroup: number[];
  /** Por grupo: canastos → reverificación, o directo a Stage out / sorting de rutas. */
  first: number[];
  /** Por grupo con reverificación: reverificación → Stage out / sorting de rutas. */
  second: number[];
  /** Por grupo de Stage out: carril → puerta de su camión. */
  stageDock: number[];
  /** Retornos: Branch → estantería (atención de clientes), estantería → retornos (vencidos), hospital → retornos, retornos → puerta RT-2. */
  shelfWalk: number; expired: number; hospRet: number; rt2: number;
  /** Por grupo de Stage out: puerta de su camión → retornos (devoluciones de sucursales). */
  branchRet: number[];
  /** Entre procesos, para el cambio de puesto. */
  change: Record<ProcessKey, Record<ProcessKey, number>>;
}

/** Distancias en metros; todas 0 si la bodega no tiene layout. */
export function distances(w: Warehouse): Distances {
  const zones = w.layout?.zones ?? [];
  const find = (kind: ZoneKind, ref = ''): Zone | undefined => zones.find(z => z.kind === kind && z.ref === ref);
  const stages = zones.filter(z => z.kind === 'stage');
  // la carga se mueve entre todos los carriles: se toma el rectángulo que los contiene
  const loadZone: Zone | undefined = stages.length ? (() => {
    const x = Math.min(...stages.map(z => z.x)), y = Math.min(...stages.map(z => z.y));
    return { kind: 'stage', ref: '', x, y, w: Math.max(...stages.map(z => z.x + z.w)) - x, h: Math.max(...stages.map(z => z.y + z.h)) - y };
  })() : undefined;
  const P: Record<ProcessKey, Zone | undefined> = { unload: find('inbound'), decon: find('decon'), sort: find('sort'), hospital: find('hospital'), reverify: find('reverify'), branch: find('branch'), load: loadZone, returns: find('returns') };
  const keys = Object.keys(P) as ProcessKey[];
  const change = Object.fromEntries(keys.map(a => [a, Object.fromEntries(keys.map(b => [b, zoneGap(P[a], P[b])]))])) as Distances['change'];
  const next = (g: Warehouse['groups'][number]): Zone | undefined => (g.dest === 'branch' ? P.branch : find('stage', g.id));
  return {
    unloadDecon: zoneGap(P.unload, P.decon), looseSort: zoneGap(P.unload, P.sort), deconSort: zoneGap(P.decon, P.sort),
    hospital: zoneGap(P.sort, P.hospital), routeExit: zoneGap(P.branch, find('exit')),
    sortGroup: w.groups.map(g => zoneGap(P.sort, find('group', g.id))),
    first: w.groups.map(g => zoneGap(find('group', g.id), g.reverify ? P.reverify : next(g))),
    second: w.groups.map(g => (g.reverify ? zoneGap(P.reverify, next(g)) : 0)),
    stageDock: w.groups.map(g => zoneGap(find('stage', g.id), find('outDoor', g.id))),
    shelfWalk: zoneGap(P.branch, find('shelf')), expired: zoneGap(find('shelf'), P.returns), hospRet: zoneGap(P.hospital, P.returns), rt2: zoneGap(P.returns, find('rt2Door')),
    branchRet: w.groups.map(g => zoneGap(find('outDoor', g.id), P.returns)),
    change,
  };
}
