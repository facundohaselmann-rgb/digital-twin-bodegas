/* Plano 3D: la misma bodega y el mismo momento del reproductor que el plano 2D, dibujados con three.js.
   Lo fijo se agrupa en un objeto por color (un dibujo por color). Lo que cambia (canastos, carriles, rutas, colas)
   son bloques que se llenan: un objeto por contenedor, no por paquete. Las sombras quedan solo en lo fijo. */
import {
  BoxGeometry, BufferGeometry, CylinderGeometry, DirectionalLight, Euler, Float32BufferAttribute, Group, HemisphereLight, InstancedMesh,
  LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, Object3D, PCFShadowMap, PerspectiveCamera,
  Plane, PlaneGeometry, Quaternion, Raycaster, Scene, SphereGeometry, Vector2, Vector3, WebGLRenderer, Color,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Sample, SimResult } from '../engine/simulate';
import { PROCESSES, type Layout, type ProcessKey, type Warehouse, type Zone, type ZoneKind } from '../model/types';
import { assignChutes, chuteSpan, REJECT_M } from '../model/chutes';
import { feedLine, inductionAtEnd, stripBox, type P2 } from '../model/layout';
import { nf, t } from '../i18n';
import { doorKey, doorList, doorTruck, forkAt, palletized, side, viewLayout, type Fx, type PlayState } from './plan';

const C = {
  ground: 0xdcdfe3, floor: 0xf6f6f7, grid: 0xe6e7e9, wall: 0xd5d8dc, frame: 0x272726, tape: 0xc9cbcf, lane: 0xd5d7da, cad: 0x9aa0a6,
  rvPatch: 0xfff3ee, rvTape: 0xffb39b, dirPatch: 0xf1f8e8, dirTape: 0xa9d474, rv: 0xff7448, dir: 0x8cc83f, sel: 0x76bd1d,
  table: 0x9a7a52, leg: 0x6f757b, metal: 0x8d9399, tan: 0xc9a46c, uld: 0x7b8086, belt: 0x2e3135, beltFrame: 0xa3a8ae, yellow: 0xeda100,
  truck: 0xf4f4f4, cab: 0x9aa0a6, legs: 0x3a3b3d, head: 0x2b2b2a, idle: 0xb3b7bc,
  // sorter de banda angosta y su línea de inducción; edificio
  steel: 0x7d848b, carrier: 0x3a3e43, gap: 0x5b6168, reject: 0x55595e, machine: 0x454b52, tunnel: 0xdde1e5, grating: 0xc4c9cf,
  bagRim: 0x5f666d, column: 0xb4b8bd, office: 0xe1e3e6, seal: 0x1f2022, leveler: 0x969da4,
};
/** Color de cada grupo en las bocas del sorter (azul, ámbar, rosa, violeta, negro, verde azulado, verde; después se repiten). */
const GROUP_C = [0x2a78d6, 0xeda100, 0xe87ba4, 0x6250d6, 0x272726, 0x1a9e8f, 0x76bd1d];
/** Altura de los muros: cortados para ver adentro. */
export const WALL_H = 1.4;
/** A partir de esta distancia de la cámara solo se ven las etiquetas de zona (no las de cada canasto, carril o ruta). */
const DETAIL_M = 28;

type Rect = { x0: number; x1: number; z0: number; z1: number };
const rect = (z: Zone): Rect => ({ x0: z.x + 0.05, x1: z.x + z.w - 0.05, z0: z.y + 0.05, z1: z.y + z.h - 0.05 });
export const zoneKey = (z: Zone): string => `${z.kind}:${z.ref}`;

/** Cajas fijas agrupadas por color: cada color es un único InstancedMesh. Pueden ir giradas (bocas inclinadas, la curva de la cinta). */
class Batch {
  private by = new Map<number, number[]>();
  constructor(private mat: (c: number) => MeshLambertMaterial) {}
  box(x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, c: number): void {
    this.slab((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0), 0, 0, 0, c);
  }
  /** Caja con centro, tamaño y giro (en radianes, sobre x, y y z). */
  slab(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, rx: number, ry: number, rz: number, c: number): void {
    let a = this.by.get(c);
    if (!a) this.by.set(c, (a = []));
    a.push(cx, cy, cz, sx || 0.001, sy || 0.001, sz || 0.001, rx, ry, rz);
  }
  get count(): number { let n = 0; this.by.forEach(a => (n += a.length / 9)); return n; }
  build(shadow: boolean): Group {
    const g = new Group(), m = new Matrix4(), unit = new BoxGeometry(1, 1, 1), q = new Quaternion(), e = new Euler(), p = new Vector3(), s = new Vector3();
    this.by.forEach((a, c) => {
      const im = new InstancedMesh(unit, this.mat(c), a.length / 9);
      for (let i = 0; i < a.length; i += 9) im.setMatrixAt(i / 9, m.compose(p.set(a[i], a[i + 1], a[i + 2]), q.setFromEuler(e.set(a[i + 6], a[i + 7], a[i + 8])), s.set(a[i + 3], a[i + 4], a[i + 5])));
      im.castShadow = shadow; im.receiveShadow = true;
      g.add(im);
    });
    return g;
  }
}

/** Bloques que cambian con el momento: se escalan en altura (0 = no se ve). Un solo InstancedMesh con color por bloque. */
export class Fills {
  private items: { x0: number; x1: number; z0: number; z1: number; y0: number; h: number; c: number }[] = [];
  private idx = new Map<string, number>();
  mesh!: InstancedMesh;
  add(key: string, x0: number, x1: number, z0: number, z1: number, y0: number, h: number, c: number): void {
    this.idx.set(key, this.items.length);
    this.items.push({ x0, x1, z0, z1, y0, h, c });
  }
  has(key: string): boolean { return this.idx.has(key); }
  keys(prefix: string): string[] { return [...this.idx.keys()].filter(k => k.startsWith(prefix)); }
  build(): InstancedMesh {
    this.mesh = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshLambertMaterial(), Math.max(1, this.items.length));
    this.mesh.count = this.items.length;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false; // los bloques cambian de tamaño: el recorte por cámara usaría el tamaño inicial (todo en cero)
    this.items.forEach((_, i) => { this.mesh.setColorAt(i, new Color(this.items[i].c)); this.put(i, 0); });
    return this.mesh;
  }
  /** Altura actual (0–1 de la máxima) de cada bloque, para las pruebas. */
  readonly level = new Map<string, number>();
  set(key: string, frac: number, color?: number): void {
    const i = this.idx.get(key);
    if (i == null) return;
    const f = Math.max(0, Math.min(1, Number.isFinite(frac) ? frac : 0));
    this.level.set(key, f);
    this.put(i, f);
    if (color != null && color !== this.items[i].c) { this.items[i].c = color; this.mesh.setColorAt(i, new Color(color)); }
  }
  private m = new Matrix4();
  private put(i: number, f: number): void {
    const b = this.items[i], hh = b.h * f;
    this.mesh.setMatrixAt(i, f <= 0 ? this.m.makeScale(0, 0, 0) : this.m.makeScale(b.x1 - b.x0, hh, b.z1 - b.z0).setPosition((b.x0 + b.x1) / 2, b.y0 + hh / 2, (b.z0 + b.z1) / 2));
  }
  done(): void { this.mesh.instanceMatrix.needsUpdate = true; if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true; }
}

/** Personal: figuras con chaleco verde (trabajando) o gris (en la zona sin tarea). */
class Crowd {
  legs: InstancedMesh; vest: InstancedMesh; head: InstancedMesh;
  private m = new Matrix4();
  constructor(n: number, mat: (c: number) => MeshLambertMaterial) {
    this.legs = new InstancedMesh(new CylinderGeometry(0.15, 0.13, 0.8, 10), mat(C.legs), n);
    this.vest = new InstancedMesh(new CylinderGeometry(0.21, 0.17, 0.62, 12), new MeshLambertMaterial(), n);
    this.head = new InstancedMesh(new SphereGeometry(0.14, 12, 10), mat(C.head), n);
    for (let i = 0; i < n; i++) this.vest.setColorAt(i, new Color(C.sel));
    [this.legs, this.vest, this.head].forEach(m => (m.frustumCulled = false)); // la gente se mueve: no recortar por el tamaño inicial
    this.set([]);
  }
  get group(): Object3D[] { return [this.legs, this.vest, this.head]; }
  /** Cuántas figuras hay y cuántas trabajan, para las pruebas. */
  shown = 0; busy = 0;
  set(spots: { x: number; z: number; busy: boolean }[]): void {
    const n = Math.min(spots.length, this.legs.instanceMatrix.count);
    spots.slice(0, n).forEach((s, i) => {
      this.legs.setMatrixAt(i, this.m.makeTranslation(s.x, 0.4, s.z));
      this.vest.setMatrixAt(i, this.m.makeTranslation(s.x, 1.1, s.z));
      this.head.setMatrixAt(i, this.m.makeTranslation(s.x, 1.58, s.z));
      this.vest.setColorAt(i, new Color(s.busy ? C.sel : C.idle));
    });
    [this.legs, this.vest, this.head].forEach(m => { m.count = n; m.instanceMatrix.needsUpdate = true; });
    if (this.vest.instanceColor) this.vest.instanceColor.needsUpdate = true;
    this.shown = n; this.busy = spots.slice(0, n).filter(s => s.busy).length;
  }
}

/** Dónde empieza y termina cada movimiento: mesas o inducción, canastos, carriles, andenes y rutas. */
export interface Hub {
  sort: Vector3[]; belt: [Vector3, Vector3] | null; bk: Map<string, Vector3>;
  /** Con cinta de alimentación: el camino de la cinta desde los puestos de inducción hasta el sorter (después de la curva). */
  feed: Vector3[];
  /** Bocas de cada servicio: dónde sale de la cinta, dónde termina la boca y su saca. */
  chute: Map<string, [Vector3, Vector3, Vector3][]>; lane: Map<number, Vector3>; door: Map<number, Vector3>;
  route: Vector3[]; rv: Vector3 | null; br: Vector3 | null; brN: number; next: number;
}
type Size = [number, number, number];
const PKG: Size = [0.34, 0.24, 0.28], UNIT: Size = [0.9, 0.75, 0.9];

/** Paquetes y unidades que viajan entre zonas (uno por evento del reproductor, o 1 de cada `every`). Sin sombra.
    En el sorting a mano y en el de rutas lo lleva una persona caminando: se mueven tantos paquetes como gente trabajando. */
export class Flights {
  mesh: InstancedMesh;
  /** Personas que caminan con lo que llevan: piernas, chaleco y cabeza. */
  walkers: InstancedMesh[];
  every = 1;
  private live: { pts: Vector3[]; cum: number[]; len: number; t0: number; dur: number; size: Size; c: Color; who?: ProcessKey }[] = [];
  private offered = 0;
  private m = new Matrix4();
  private r = new Matrix4();
  private p = new Vector3();
  constructor(private cap = 240) {
    this.mesh = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshLambertMaterial(), cap);
    this.mesh.count = 0; this.mesh.frustumCulled = false;
    this.mesh.setColorAt(0, new Color(C.rv));
    this.walkers = [new InstancedMesh(new CylinderGeometry(0.15, 0.13, 0.8, 10), new MeshLambertMaterial({ color: C.legs }), 60),
      new InstancedMesh(new CylinderGeometry(0.21, 0.17, 0.62, 12), new MeshLambertMaterial({ color: C.sel }), 60),
      new InstancedMesh(new SphereGeometry(0.14, 12, 10), new MeshLambertMaterial({ color: C.head }), 60)];
    this.walkers.forEach(w => { w.count = 0; w.frustumCulled = false; });
  }
  get active(): number { return this.live.length; }
  /** Cuántas personas de un proceso están caminando con algo: se descuentan de las que se ven quietas en su zona. */
  walking(p: ProcessKey): number { return this.live.filter(f => f.who === p).length; }
  /** `who` y `free`: el proceso que lo lleva y cuántos de ese proceso trabajan ahora. */
  offer(pts: Vector3[], color: number, size: Size, now: number, who?: ProcessKey, free = 0): boolean {
    if (this.offered++ % this.every || this.live.length >= this.cap || pts.length < 2) return false;
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
    const len = cum[cum.length - 1] || 1;
    // a mano, cada paquete que se mueve lo lleva alguien: si todos los que trabajan ya van caminando, ese no se dibuja
    if (who && (this.walking(who) >= free || this.live.filter(f => f.who).length >= this.walkers[0].instanceMatrix.count)) return false;
    this.live.push({ pts, cum, len, t0: now, dur: Math.min(1500, 600 + len * 30), size, c: new Color(color), who });
    return true;
  }
  step(now: number): void {
    this.live = this.live.filter(f => now - f.t0 < f.dur);
    let n = 0;
    this.live.forEach((f, i) => {
      const d = Math.max(0, (now - f.t0) / f.dur) * f.len;
      let k = 1;
      while (k < f.cum.length - 1 && f.cum[k] < d) k++;
      const a = f.pts[k - 1], b = f.pts[k], v = Math.min(1, Math.max(0, (d - f.cum[k - 1]) / ((f.cum[k] - f.cum[k - 1]) || 1)));
      this.p.copy(a).lerp(b, v);
      if (f.who) { // una persona camina por el piso con el paquete en brazos, mirando hacia donde va
        const ang = Math.atan2(b.x - a.x, b.z - a.z), fx = Math.sin(ang) * 0.32, fz = Math.cos(ang) * 0.32;
        [0.4, 1.1, 1.58].forEach((y, j) => this.walkers[j].setMatrixAt(n, this.r.makeRotationY(ang).setPosition(this.p.x, y, this.p.z)));
        this.mesh.setMatrixAt(i, this.m.makeScale(...f.size).setPosition(this.p.x + fx, 1.0 + f.size[1] / 2, this.p.z + fz));
        n++;
      } else this.mesh.setMatrixAt(i, this.m.makeScale(...f.size).setPosition(this.p.x, this.p.y + f.size[1] / 2, this.p.z));
      this.mesh.setColorAt(i, f.c);
    });
    this.mesh.count = this.live.length;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.walkers.forEach(w => { w.count = n; w.instanceMatrix.needsUpdate = true; });
  }
  clear(): void { this.live = []; this.mesh.count = 0; this.walkers.forEach(w => (w.count = 0)); }
}

export interface Anchor { key: string; zone: string; level: 'zone' | 'detail'; p: Vector3 }
export interface Label { title: string; sub?: string; badge?: string }
export interface World {
  scene: Scene; L: Layout; walls: Group; fills: Fills; crowd: Crowd; anchors: Anchor[];
  trucks: Map<string, Object3D>; sel: Group; spots: Record<ProcessKey, [number, number][]>;
  stats: { fixed: number; cages: number; tables: number; chutes: number; bags: number; stations: number };
  /** Bocas del sorter (boca 1 = la primera): dónde están y qué servicios caen en cada una. */
  chutes: { r: [number, number, number, number]; keys: string[] }[];
  /** Encuadre de cada cámara: centro y tamaño de lo que muestra. */
  views: Record<string, { c: Vector3; s: number }>;
  /** Puntos de origen y destino de los paquetes que se mueven. */
  hub: Hub; flights: Flights;
  /** Puertas limitadas: cada puerta en orden (P1…) con su camión y el grupo que da nombre a su etiqueta. */
  slots: { tk: Object3D | undefined; gi: number }[];
  /** Autoelevadores (con el pallet que llevan) y los puntos de su recorrido: puertas, stage in, desconsolidación y dónde se estacionan. */
  forks: { g: Group; pal: Mesh }[];
  fkPts: { door: [number, number][]; stage: [number, number]; decon: [number, number]; park: [number, number][] };
  dispose(): void;
}

/** Arma la escena (sin pantalla: se puede usar en las pruebas). */
export function buildWorld(w: Warehouse): World {
  const L = viewLayout(w), W = L.widthM, H = L.heightM, gs = w.groups;
  const mats = new Map<number, MeshLambertMaterial>();
  const mat = (c: number) => { let m = mats.get(c); if (!m) mats.set(c, (m = new MeshLambertMaterial({ color: c }))); return m; };
  const scene = new Scene(), fix = new Batch(mat), flat = new Batch(mat), wb = new Batch(mat), fills = new Fills();
  const anchors: Anchor[] = [], trucks = new Map<string, Object3D>(), stats = { fixed: 0, cages: 0, tables: 0, chutes: 0, bags: 0, stations: 0 };
  const spots = Object.fromEntries(PROCESSES.map(p => [p, [] as [number, number][]])) as Record<ProcessKey, [number, number][]>;
  const Z = (kind: ZoneKind, ref = '') => L.zones.find(z => z.kind === kind && z.ref === ref);
  const chutes: World['chutes'] = [];
  const hub: Hub = { sort: [], belt: null, bk: new Map(), feed: [], chute: new Map(), lane: new Map(), door: new Map(), route: [], rv: null, br: null, brN: 0, next: 0 };
  const top = ([x0, x1, z0, z1]: [number, number, number, number], y = 0.95) => new Vector3((x0 + x1) / 2, y, (z0 + z1) / 2);
  const anchor = (key: string, zone: Zone, level: Anchor['level'], x: number, y: number, z: number) => anchors.push({ key, zone: zoneKey(zone), level, p: new Vector3(x, y, z) });
  const tape = (r: Rect, c: number, t2 = 0.07) => { const y = 0.012; flat.box(r.x0, r.x1, r.z0, r.z0 + t2, 0, y, c); flat.box(r.x0, r.x1, r.z1 - t2, r.z1, 0, y, c); flat.box(r.x0, r.x0 + t2, r.z0, r.z1, 0, y, c); flat.box(r.x1 - t2, r.x1, r.z0, r.z1, 0, y, c); };
  const table = (x0: number, x1: number, z0: number, z1: number) => {
    fix.box(x0, x1, z0, z1, 0.85, 0.9, C.table); stats.tables++;
    for (const x of [x0 + 0.05, x1 - 0.13]) for (const z of [z0 + 0.05, z1 - 0.13]) fix.box(x, x + 0.08, z, z + 0.08, 0, 0.85, C.leg);
  };
  const cage = (x0: number, z0: number, s: number, h: number) => {
    const b = 0.04;
    fix.box(x0, x0 + s, z0, z0 + s, 0.08, 0.13, C.metal);
    for (const [a, c] of [[0, 0], [s - b, 0], [0, s - b], [s - b, s - b]]) fix.box(x0 + a, x0 + a + b, z0 + c, z0 + c + b, 0.13, h, C.metal);
    fix.box(x0, x0 + s, z0, z0 + 0.03, h - b, h, C.metal); fix.box(x0, x0 + s, z0 + s - 0.03, z0 + s, h - b, h, C.metal);
    fix.box(x0, x0 + 0.03, z0, z0 + s, h - b, h, C.metal); fix.box(x0 + s - 0.03, x0 + s, z0, z0 + s, h - b, h, C.metal);
    stats.cages++;
  };
  /** Marco de una zona según su lado largo: u a lo largo, v a lo ancho. `flip`: u corre desde la otra punta. */
  const frame = (r: Rect, flip = false) => {
    const horiz = r.x1 - r.x0 >= r.z1 - r.z0, len = horiz ? r.x1 - r.x0 : r.z1 - r.z0, dep = horiz ? r.z1 - r.z0 : r.x1 - r.x0;
    const m = (u: number): number => (flip ? len - u : u);
    const at = (u0: number, u1: number, v0: number, v1: number): [number, number, number, number] => {
      const a = Math.min(m(u0), m(u1)), b = Math.max(m(u0), m(u1));
      return horiz ? [r.x0 + a, r.x0 + b, r.z0 + v0, r.z0 + v1] : [r.x0 + v0, r.x0 + v1, r.z0 + a, r.z0 + b];
    };
    const pt = (u: number, v: number): [number, number] => horiz ? [r.x0 + m(u), r.z0 + v] : [r.x0 + v, r.z0 + m(u)];
    return { len, dep, at, pt, horiz };
  };
  /** Fila de mesas a lo largo de la zona; la gente se para adelante. Devuelve las tapas de las mesas y dónde termina la fila. */
  const tables = (z: Zone, n: number, p: ProcessKey, u0 = 0.2): { end: number; tops: [number, number, number, number][] } => {
    const f = frame(rect(z)), tl = Math.min(1.1, Math.max(0.5, (f.len - u0 - 0.2) / Math.max(1, n) - 0.25)), td = Math.min(0.8, f.dep * 0.3), v0 = Math.max(0.15, f.dep * 0.25 - td / 2);
    const tops: [number, number, number, number][] = [];
    for (let i = 0; i < n; i++) {
      const u = u0 + i * (tl + 0.25);
      if (u + tl > f.len) break;
      const top = f.at(u, u + tl, v0, v0 + td);
      table(...top); tops.push(top);
      spots[p].push(f.pt(u + tl / 2, Math.min(f.dep - 0.25, v0 + td + 0.45)));
    }
    return { end: u0 + n * (tl + 0.25), tops };
  };
  /** Lugares de reserva para la gente que no tiene mesa: grilla dentro de la zona. */
  const grid = (z: Zone, p: ProcessKey, n = 12) => {
    const r = rect(z);
    for (let i = 0; spots[p].length < n && i < 200; i++) {
      const cols = Math.max(1, Math.floor((r.x1 - r.x0 - 0.6) / 0.8)), x = r.x0 + 0.5 + (i % cols) * 0.8, zz = r.z1 - 0.5 - Math.floor(i / cols) * 0.8;
      if (zz < r.z0 + 0.3) break;
      spots[p].push([x, zz]);
    }
  };
  const pile = (key: string, x0: number, x1: number, z0: number, z1: number, h = 1.4) => { fix.box(x0, x1, z0, z1, 0, 0.12, C.tan); fills.add(key, x0 + 0.04, x1 - 0.04, z0 + 0.04, z1 - 0.04, 0.12, h, C.tan); };
  /** Camión afuera de una puerta; se muestra cuando está en el andén. Los grupos que comparten puerta comparten camión. */
  const doorTruck = new Map<string, Object3D>();
  const truck = (key: string, zone: Zone, len = 4.2) => {
    const dk = doorKey(zone), same = doorTruck.get(dk);
    if (same) { trucks.set(key, same); return false; }
    const sd = side(zone, L), g = new Group(), cx = zone.x + zone.w / 2, cz = zone.y + zone.h / 2, wdt = Math.max(1.2, Math.min(2.4, (sd === 'l' || sd === 'r' ? zone.h : zone.w) - 0.1));
    const body = new Mesh(new BoxGeometry(1, 1, 1), mat(C.truck)), cab = new Mesh(new BoxGeometry(1, 1, 1), mat(C.cab));
    const o = 0.35, horiz = sd === 'l' || sd === 'r', dir = sd === 'r' || sd === 'b' ? 1 : -1;
    const edge = sd === 'r' ? W : sd === 'l' ? 0 : sd === 'b' ? H : 0;
    const a = edge + dir * o, b = edge + dir * (o + len), c0 = edge + dir * (o + len), c1 = edge + dir * (o + len + 1.1);
    const put = (m: Mesh, u0: number, u1: number, y0: number, y1: number, wd: number) => {
      const [p0, p1] = [Math.min(u0, u1), Math.max(u0, u1)];
      m.scale.set(horiz ? p1 - p0 : wd, y1 - y0, horiz ? wd : p1 - p0);
      m.position.set(horiz ? (p0 + p1) / 2 : cx, (y0 + y1) / 2, horiz ? cz : (p0 + p1) / 2);
      g.add(m);
    };
    put(body, a, b, 0.45, 2.1, wdt); put(cab, c0, c1, 0.45, 1.75, wdt * 0.95);
    g.visible = false; trucks.set(key, g); doorTruck.set(dk, g); scene.add(g);
    return true;
  };

  /* piso, grilla, fondo y muros */
  const floor = new Mesh(new PlaneGeometry(W, H), new MeshLambertMaterial({ color: C.floor }));
  floor.rotation.x = -Math.PI / 2; floor.position.set(W / 2, 0, H / 2); floor.receiveShadow = true; scene.add(floor);
  const step = Math.max(W, H) > 120 ? 5 : 1, gl: number[] = [];
  for (let x = step; x < W; x += step) gl.push(x, 0.003, 0, x, 0.003, H);
  for (let z = step; z < H; z += step) gl.push(0, 0.003, z, W, 0.003, z);
  const gridG = new BufferGeometry(); gridG.setAttribute('position', new Float32BufferAttribute(gl, 3));
  scene.add(new LineSegments(gridG, new LineBasicMaterial({ color: C.grid })));
  // el plano de fondo queda solo en el 2D: en el piso del 3D sus líneas se confunden con lo dibujado
  // huecos de las puertas en cada pared (andenes de salida, salida de carteros, RT-2 y la entrada), una vez por puerta:
  // marco, rampa niveladora adentro y burletes y topes afuera
  const gaps: Record<'l' | 'r' | 't' | 'b', [number, number][]> = { l: [], r: [], t: [], b: [] }, seen = new Set<string>();
  const door = (sd: 'l' | 'r' | 't' | 'b', a: number, b: number) => {
    const m = (a + b) / 2, hw = Math.max(0.6, (b - a) / 2), dk = `${sd}:${m.toFixed(1)}:${hw.toFixed(1)}`;
    if (seen.has(dk)) return;
    seen.add(dk); gaps[sd].push([m - hw, m + hw]);
    const pos = sd === 'l' ? 0 : sd === 'r' ? W : sd === 't' ? 0 : H, v = sd === 'l' || sd === 'r', out = sd === 'r' || sd === 'b' ? 1 : -1;
    /** Caja en coordenadas de la puerta: u a lo largo de la pared, n hacia afuera (negativo = adentro). */
    const at = (u0: number, u1: number, n0: number, n1: number, y0: number, y1: number, c: number) => {
      const p0 = pos + out * n0, p1 = pos + out * n1;
      v ? wb.box(Math.min(p0, p1), Math.max(p0, p1), u0, u1, y0, y1, c) : wb.box(u0, u1, Math.min(p0, p1), Math.max(p0, p1), y0, y1, c);
    };
    for (const u of [m - hw, m + hw]) at(u - 0.06, u + 0.06, -0.15, 0.15, 0, 2.7, C.frame);
    at(m - hw, m + hw, -0.15, 0.15, 2.55, 2.7, C.frame);
    at(m - hw + 0.1, m + hw - 0.1, -2, 0, 0, 0.03, C.leveler); // rampa niveladora
    at(m - hw + 0.1, m + hw - 0.1, -0.12, 0, 0.03, 0.035, C.yellow);
    for (const u of [m - hw - 0.2, m + hw]) at(u, u + 0.2, 0.15, 0.45, 0, 2.75, C.seal); // burletes
    at(m - hw - 0.2, m + hw + 0.2, 0.15, 0.45, 2.55, 2.75, C.seal);
    for (const u of [m - hw + 0.15, m + hw - 0.4]) at(u, u + 0.25, 0.15, 0.35, 0.95, 1.25, C.seal); // topes
  };
  L.zones.filter(z => z.kind === 'outDoor' || z.kind === 'exit' || z.kind === 'rt2Door').forEach(z => { const sd = side(z, L); sd === 'l' || sd === 'r' ? door(sd, z.y, z.y + z.h) : door(sd, z.x, z.x + z.w); });
  const zin = Z('inbound');
  if (zin) { const sd = side(zin, L), v = sd === 'l' || sd === 'r', a = v ? zin.y : zin.x, len = v ? zin.h : zin.w, m = a + len / 2; door(sd, m - Math.min(1.6, len / 2 - 0.2), m + Math.min(1.6, len / 2 - 0.2)); }
  const wall = (sd: 'l' | 'r' | 't' | 'b') => {
    const v = sd === 'l' || sd === 'r', len = v ? H : W, pos = sd === 'l' ? 0 : sd === 'r' ? W : sd === 't' ? 0 : H;
    let u = 0;
    [...gaps[sd].sort((a, b) => a[0] - b[0]), [len, len] as [number, number]].forEach(([a, b]) => {
      if (a > u) v ? wb.box(pos - 0.1, pos + 0.1, u, a, 0, WALL_H, C.wall) : wb.box(u, a, pos - 0.1, pos + 0.1, 0, WALL_H, C.wall);
      u = Math.max(u, b);
    });
  };
  (['l', 'r', 't', 'b'] as const).forEach(wall);
  /* lo fijo del edificio: columnas y oficinas (cortadas a la altura de los muros, como los muros) */
  (L.fixtures ?? []).forEach((f, i) => {
    if (f.kind === 'column') { wb.box(f.x, f.x + f.w, f.y, f.y + f.h, 0, 3, C.column); return; }
    const x1 = f.x + f.w, z1 = f.y + f.h, t3 = 0.12;
    flat.box(f.x, x1, f.y, z1, 0, 0.008, C.office);
    for (const [a0, a1, b0, b1] of [[f.x, x1, f.y, f.y + t3], [f.x, x1, z1 - t3, z1], [f.x, f.x + t3, f.y, z1], [x1 - t3, x1, f.y, z1]]) wb.box(a0, a1, b0, b1, 0, WALL_H, C.wall);
    anchors.push({ key: 'd:of:' + i, zone: 'fixture:' + i, level: 'detail', p: new Vector3((f.x + x1) / 2, 1.8, (f.y + z1) / 2) });
  });

  /* zonas pintadas en el piso, con los colores del 2D */
  L.zones.forEach(z => {
    const r = rect(z);
    if (z.kind === 'group') { const g = gs.find(x => x.id === z.ref); if (!g) return; flat.box(r.x0, r.x1, r.z0, r.z1, 0, 0.006, g.reverify ? C.rvPatch : C.dirPatch); tape(r, g.reverify ? C.rvTape : C.dirTape); }
    else if (z.kind === 'stage') tape(r, C.lane, 0.05);
    else if (z.kind !== 'outDoor' && z.kind !== 'exit' && z.kind !== 'rt2Door') tape(r, C.tape);
  });

  /* inbound: unidades esperando y el camión en el andén */
  if (zin) {
    const r = rect(zin), cols = Math.max(1, Math.floor((r.x1 - r.x0 - 0.4) / 0.75));
    for (let i = 0; i < 24; i++) { const x = r.x0 + 0.3 + (i % cols) * 0.75, z = r.z0 + 0.4 + Math.floor(i / cols) * 0.75; if (z + 0.6 < r.z1) fills.add('ib' + i, x, x + 0.6, z, z + 0.6, 0, 0.5, C.tan); }
    anchor('z:inbound', zin, 'zone', (r.x0 + r.x1) / 2, 1.6, r.z0 + 0.3);
    grid(zin, 'unload', 6);
    truck('tk:in', zin, 6);
  }
  const zd = Z('decon');
  /* sorter con la desconsolidación lejos (Pacheco): cinta de alimentación que sale de la desconsolidación, con los puestos de
     volcado (los puntos de inducción) a los dos lados, y llega con curvas a la punta de la inducción del sorter; antes de la última
     curva, la plataforma con el separador de pilas y el singulador */
  const zs = Z('sort'), ST = w.sorting.type, sorterF = zs && ST === 'sorter' ? frame(rect(zs), inductionAtEnd(L)) : null;
  const dir = (a: P2, b: P2): P2 => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const dist = (a: P2, b: P2) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const fl = sorterF ? feedLine(L, w.sorting.sorter.inductionPoints) : null, feed = fl?.path ?? null;
  if (fl && feed) {
    const n = feed.length, { rad } = fl;
    /** Rectángulo a lo largo de un tramo recto: de `d0` a `d1` metros desde `o` en la dirección `d`, y de `l0` a `l1` a lo ancho. */
    const legRect = (o: P2, d: P2, d0: number, d1: number, l0: number, l1: number): [number, number, number, number] => {
      const [x0, x1, z0, z1] = stripBox({ o, d, u0: d0, u1: d1, v0: l0, v1: l1 });
      return [Math.max(0.05, x0), Math.min(W - 0.05, x1), Math.max(0.05, z0), Math.min(H - 0.05, z1)];
    };
    const leg = (o: P2, d: P2, d0: number, d1: number, l0: number, l1: number, y0: number, y1: number, c: number, into = fix) => into.box(...legRect(o, d, d0, d1, l0, l1), y0, y1, c);
    for (let i = 0; i + 1 < n; i++) { // tramos rectos: bastidor, banda y patas
      const a = feed[i], d = dir(a, feed[i + 1]), d0 = rad[i], d1 = dist(a, feed[i + 1]) - rad[i + 1];
      leg(a, d, d0, d1, -0.5, 0.5, 0.72, 0.9, C.steel); leg(a, d, d0, d1, -0.4, 0.4, 0.9, 0.93, C.carrier);
      for (let t2 = d0 + 0.3; t2 < d1; t2 += 2) for (const l of [-0.47, 0.41]) leg(a, d, t2, t2 + 0.06, l, l + 0.06, 0, 0.72, C.leg);
    }
    for (let i = 1; i < n - 1; i++) { // curvas de 90°, en 6 tramos girados
      const r2 = rad[i], dA = dir(feed[i - 1], feed[i]), dB = dir(feed[i], feed[i + 1]), c = feed[i];
      const S: P2 = [c[0] - dA[0] * r2, c[1] - dA[1] * r2], O: P2 = [S[0] + dB[0] * r2, S[1] + dB[1] * r2], v1: P2 = [S[0] - O[0], S[1] - O[1]], v2: P2 = [dA[0] * r2, dA[1] * r2];
      const q = (k: number): P2 => { const a = (k / 6) * Math.PI / 2; return [O[0] + v1[0] * Math.cos(a) + v2[0] * Math.sin(a), O[1] + v1[1] * Math.cos(a) + v2[1] * Math.sin(a)]; };
      for (let k = 0; k < 6; k++) {
        const p0 = q(k), p1 = q(k + 1), mx = (p0[0] + p1[0]) / 2, mz = (p0[1] + p1[1]) / 2, ln = dist(p0, p1) + 0.06, yaw = Math.atan2(p1[0] - p0[0], p1[1] - p0[1]);
        fix.slab(mx, 0.81, mz, 1.0, 0.18, ln, 0, yaw, 0, C.steel); fix.slab(mx, 0.915, mz, 0.8, 0.03, ln, 0, yaw, 0, C.carrier);
      }
      const mid = q(3);
      hub.feed.push(new Vector3(S[0], 0.95, S[1]), new Vector3(mid[0], 0.95, mid[1]), new Vector3(c[0] + dB[0] * r2, 0.95, c[1] + dB[1] * r2));
    }
    hub.feed.push(new Vector3(feed[n - 1][0], 1.0, feed[n - 1][1]));
    // plataforma, singulador y separador de pilas, en el tramo que llega a la última curva (si hay lugar)
    if (fl.equip) {
      const { platform: P, singulator: Sg, separator: Sp } = fl.equip, o = P.o, back = P.d;
      leg(o, back, P.u0, P.u1, P.v0, P.v1, 0, 0.012, C.grating, flat);
      leg(o, back, Sg.u0, Sg.u1, Sg.v0, Sg.v1, 0.68, 0.95, C.machine);
      for (const l of [-0.5, -0.03, 0.44]) leg(o, back, Sg.u0 + 0.1, Sg.u1 - 0.1, l, l + 0.06, 0.95, 0.956, C.gap);
      const s0 = Sp.u0, s1 = Sp.u1;
      for (const d2 of [s0, s1 - 0.1]) for (const l of [-0.95, 0.85]) leg(o, back, d2, d2 + 0.1, l, l + 0.1, 0, 2.3, C.steel);
      for (const l of [-0.95, 0.85]) leg(o, back, s0, s1, l, l + 0.1, 2.2, 2.3, C.steel);
      leg(o, back, s0 + 0.6, s1 - 0.6, -0.6, 0.6, 2.3, 2.7, C.machine);
    }
    // puestos de volcado a los dos lados de la cinta, dentro de la desconsolidación: ahí se para quien induce (y al lado, quien abre)
    const d0 = dir(feed[0], feed[1]), px = -d0[1], pz = d0[0];
    fl.stations.forEach((st, i) => {
      const a = (st.u0 + st.u1) / 2, sd = Math.sign(st.v0), cx = feed[0][0] + d0[0] * a, cz = feed[0][1] + d0[1] * a;
      leg(feed[0], d0, st.u0, st.u1, st.v0, st.v1, 0, 0.12, C.machine); // tarima del puesto
      fills.add(`op${i}`, ...legRect(feed[0], d0, a - 0.2, a + 0.2, sd * 0.05, sd * 0.4), 0.94, 0.32, C.tan); // la caja que se vuelca
      spots.sort.push([cx + px * sd * 1.0, cz + pz * sd * 1.0]); spots.decon.push([cx + px * sd * 1.75 + d0[0] * 0.3, cz + pz * sd * 1.75 + d0[1] * 0.3]);
      hub.sort.push(new Vector3(cx, 0.95, cz)); stats.stations++;
    });
    // lo que espera para inducir: en la cola de la cinta
    leg(feed[0], d0, -1.5, -0.3, -0.6, 0.6, 0, 0.12, C.tan);
    fills.add('q:sort', ...legRect(feed[0], d0, -1.46, -0.34, -0.56, 0.56), 0.12, 1.4, C.tan);
  }
  if (zd) {
    const f = frame(rect(zd));
    if (!feed) {
      // cajas que se están abriendo: dos por mesa
      tables(zd, Math.max(1, Math.min(3, Math.floor(f.len / 1.6))), 'decon').tops.forEach(([x0, x1, z0, z1], i) => {
        const alongX = x1 - x0 >= z1 - z0, m = alongX ? (x0 + x1) / 2 : (z0 + z1) / 2;
        [0, 1].forEach(k => alongX ? fills.add(`op${i * 2 + k}`, k ? m + 0.05 : x0 + 0.1, k ? x1 - 0.1 : m - 0.05, z0 + 0.1, z1 - 0.1, 0.9, 0.3, C.tan)
          : fills.add(`op${i * 2 + k}`, x0 + 0.1, x1 - 0.1, k ? m + 0.05 : z0 + 0.1, k ? z1 - 0.1 : m - 0.05, 0.9, 0.3, C.tan));
      });
      grid(zd, 'decon');
    }
    const [x, z] = f.pt(f.len / 2, f.dep / 2); anchor('z:decon', zd, 'zone', x, 2.0, z);
  }
  const zh = Z('hospital');
  if (zh) {
    const f = frame(rect(zh));
    tables(zh, 1, 'hospital');
    pile('hos', ...f.at(Math.max(0.2, f.len - 1.4), f.len - 0.2, Math.max(0.1, f.dep - 1.4), f.dep - 0.2), 1.1);
    const [x, z] = f.pt(f.len / 2, f.dep / 2); anchor('z:hospital', zh, 'zone', x, 1.8, z);
    grid(zh, 'hospital');
  }

  /* sorting de entrada: mesas (manual), mesas con luces (Pick to Light) o sorter de banda angosta con bocas */
  if (zs) {
    const f = sorterF ?? frame(rect(zs));
    if (!feed) pile('q:sort', ...f.at(0.1, 1.3, Math.max(0.1, f.dep / 2 - 0.6), Math.min(f.dep - 0.1, f.dep / 2 + 0.6)));
    if (ST === 'sorter') {
      const sr = w.sorting.sorter, bv = f.dep / 2, { u0: iu0, u1, cu0, pitch, cw } = chuteSpan(f.len, sr.chutes, sr.inductionPoints), u0 = feed ? 0 : iu0;
      // línea principal: bastidor, banda de carros angostos con sus juntas, patas y el cabezal del final
      fix.box(...f.at(u0, u1, bv - 0.55, bv + 0.55), 0.82, 1.0, C.steel);
      fix.box(...f.at(u0, u1, bv - 0.45, bv + 0.45), 1.0, 1.04, C.carrier);
      for (let u = u0 + 0.2, k = 0; u < u1 && k < 240; u += 0.3, k++) fix.box(...f.at(u, u + 0.03, bv - 0.45, bv + 0.45), 1.04, 1.043, C.gap);
      for (let u = u0 + 0.3; u < u1; u += 2.5) for (const dv of [-0.5, 0.44]) fix.box(...f.at(u, u + 0.06, bv + dv, bv + dv + 0.06), 0, 0.82, C.leg);
      fix.box(...f.at(u1, Math.min(f.len, u1 + 0.25), bv - 0.62, bv + 0.62), 0.55, 1.12, C.machine);
      // túnel de lectura (6 caras, peso y volumen): con cinta de alimentación, entrando al sorter; si no, antes de la primera boca
      const tunnel = (ua: number, ub: number) => {
        for (const dv of [-0.75, 0.67]) fix.box(...f.at(ua, ub, bv + dv, bv + dv + 0.08), 0.82, 2.0, C.tunnel);
        fix.box(...f.at(ua, ub, bv - 0.75, bv + 0.75), 1.92, 2.0, C.tunnel);
        fix.box(...f.at(ua + Math.min(0.1, (ub - ua) / 4), ub - Math.min(0.1, (ub - ua) / 4), bv - 0.3, bv + 0.3), 2.0, 2.12, C.machine);
      };
      feed ? tunnel(0.4, 2.0) : tunnel(cu0 - 0.38, cu0 - 0.1);
      /** Boca inclinada desde el borde de la cinta hacia afuera, con barandas. */
      const LC = 1.1, DROP = 0.28, th = Math.atan2(DROP, LC), hyp = Math.hypot(LC, DROP);
      const chute = (u: number, wd: number, north: boolean, color: number) => {
        const s = north ? -1 : 1, vEdge = bv + s * 0.55, vEnd = bv + s * (0.55 + LC), vm = (vEdge + vEnd) / 2, ym = 1.0 - DROP / 2 - 0.02;
        const rx = f.horiz ? s * th : 0, rz = f.horiz ? 0 : -s * th, along = (wd2: number): [number, number] => (f.horiz ? [wd2, hyp] : [hyp, wd2]);
        const [cx, cz] = f.pt(u + wd / 2, vm), [sx, sz] = along(wd);
        fix.slab(cx, ym, cz, sx, 0.03, sz, rx, 0, rz, color);
        for (const du of [0.02, wd - 0.02]) { const [x2, z2] = f.pt(u + du, vm), [sx2, sz2] = along(0.03); fix.slab(x2, ym + 0.07, z2, sx2, 0.14, sz2, rx, 0, rz, C.steel); }
        return { vEdge, vEnd };
      };
      /** Saca colgada de su soporte al pie de la boca; el bloque de adentro sube a medida que se llena y la tapa marca que se cerró. */
      const bag = (u: number, wd: number, north: boolean, i: number, c: number): Vector3 => {
        const s = north ? -1 : 1, a = bv + s * (0.55 + LC - 0.05), b = a + s * 0.8, bs = Math.min(0.85, wd - 0.05), um = u + wd / 2;
        const [x0, x1, z0, z1] = f.at(um - bs / 2, um + bs / 2, Math.min(a, b), Math.max(a, b));
        for (const [x, z] of [[x0, z0], [x1 - 0.04, z0], [x0, z1 - 0.04], [x1 - 0.04, z1 - 0.04]]) fix.box(x, x + 0.04, z, z + 0.04, 0, 0.95, C.bagRim);
        fix.box(x0, x1, z0, z0 + 0.03, 0.92, 0.95, C.bagRim); fix.box(x0, x1, z1 - 0.03, z1, 0.92, 0.95, C.bagRim);
        fix.box(x0, x0 + 0.03, z0, z1, 0.92, 0.95, C.bagRim); fix.box(x1 - 0.03, x1, z0, z1, 0.92, 0.95, C.bagRim);
        fills.add('bag:' + i, x0 + 0.05, x1 - 0.05, z0 + 0.05, z1 - 0.05, 0.03, 0.86, c);
        fills.add('tie:' + i, x0 + 0.1, x1 - 0.1, z0 + 0.1, z1 - 0.1, 0.89, 0.05, C.tan);
        stats.bags++;
        return new Vector3((x0 + x1) / 2, 0.7, (z0 + z1) / 2);
      };
      assignChutes(w).forEach((keys, i) => {
        // cada boca del color del grupo de su servicio (las compartidas, del primero), con su saca; de a pares, una de cada lado
        const north = i % 2 === 0, u = cu0 + Math.floor(i / 2) * pitch, gi = keys.length ? +keys[0].split('-')[0] : -1;
        const { vEdge, vEnd } = chute(u, cw, north, gi >= 0 ? GROUP_C[gi % GROUP_C.length] : C.steel); stats.chutes++;
        const pBag = bag(u, cw, north, i, gs[gi]?.reverify ? C.rv : C.dir);
        const [bx, bz] = f.pt(u + cw / 2, bv), [ex, ez] = f.pt(u + cw / 2, vEnd + (north ? 0.1 : -0.1));
        keys.forEach(k => { (hub.chute.get(k) ?? hub.chute.set(k, []).get(k)!).push([new Vector3(bx, 1.05, bz), new Vector3(ex, 0.8, ez), pBag]); if (!hub.bk.has(k)) hub.bk.set(k, pBag); });
        chutes.push({ r: f.at(u, u + cw, Math.min(vEdge, vEnd), Math.max(vEdge, vEnd)), keys });
        anchor('d:ch:' + i, zs, 'detail', pBag.x, 1.3, pBag.z);
      });
      // las 2 bocas de rechazo al final de la línea, con su carro (van al hospital)
      for (const north of [true, false]) {
        const u = u1 - REJECT_M + 0.15, rw = REJECT_M - 0.3, { vEnd } = chute(u, rw, north, C.reject), s = north ? -1 : 1, a = vEnd - s * 0.05, b = a + s * 0.7;
        fix.box(...f.at(u + 0.15, u + rw - 0.15, Math.min(a, b), Math.max(a, b)), 0, 0.6, C.uld);
      }
      if (!feed) for (let i = 0; i < Math.min(Math.max(1, sr.inductionPoints), 8); i++) { // inducción a mano sobre la línea
        const u = u0 + 0.1 + Math.floor(i / 2) * 0.9, north = i % 2 === 0, v0 = north ? bv - 1.25 : bv + 0.55;
        fix.box(...f.at(u, u + 0.6, v0, v0 + 0.7), 0.82, 0.88, C.carrier);
        spots.sort.push(f.pt(u + 0.3, north ? v0 - 0.3 : v0 + 1.0));
      }
      const [ax, az] = f.pt(u0 + 0.3, bv), [bx, bz] = f.pt(u1 - 0.3, bv);
      hub.belt = [new Vector3(ax, 1.05, az), new Vector3(bx, 1.05, bz)];
      if (!feed) hub.sort.push(hub.belt[0]);
      const [x, z] = f.pt((u0 + u1) / 2, bv); anchor('z:sort', zs, 'zone', x, 2.2, z);
    } else {
      hub.sort.push(...tables(zs, w.capacity.stations.sort, 'sort', 1.5).tops.map(t2 => top(t2)));
      if (ST === 'ptl') spots.sort.forEach(([x, z]) => fix.box(x - 0.45, x + 0.45, z - 0.9, z - 0.85, 1.4, 1.5, C.sel)); // barra de luces
      const [x, z] = f.pt(f.len / 2, f.dep / 2); anchor('z:sort', zs, 'zone', x, 1.8, z);
    }
    grid(zs, 'sort');
  }

  /* canastos de cada servicio, de cara al pasillo de sorting */
  const sortCz = zs ? zs.y + zs.h / 2 : H / 2;
  gs.forEach((g, gi) => {
    const z = Z('group', g.id);
    if (!z) return;
    const r = rect(z), m = g.services.length, cols = Math.max(1, Math.min(m, Math.floor((r.x1 - r.x0 - 0.2) / 1.45))), rows = Math.ceil(m / cols);
    const cw = (r.x1 - r.x0 - 0.2) / cols, ch = Math.min(1.7, (r.z1 - r.z0 - 0.4) / rows), s = Math.max(0.35, Math.min(1.15, cw - 0.3, ch - 0.3)), ht = s >= 0.8 ? 1.05 : 0.8;
    const fromBottom = z.y + z.h / 2 < sortCz; // la zona está arriba del pasillo: los canastos van abajo, del lado del pasillo
    // con muchos grupos, sus nombres aparecen de cerca (si no, se pisan)
    const glabel = () => anchor('z:group:' + g.id, z, gs.length > 12 ? 'detail' : 'zone', (r.x0 + r.x1) / 2, 1.8, fromBottom ? r.z0 + 0.6 : r.z1 - 0.6);
    if (ST === 'sorter') { // con sorter, lo de cada servicio va en las sacas de sus bocas: la zona lleva la franja del color de sus bocas
      flat.box(r.x0 + 0.1, r.x1 - 0.1, fromBottom ? r.z1 - 0.2 : r.z0 + 0.08, fromBottom ? r.z1 - 0.08 : r.z0 + 0.2, 0, 0.01, GROUP_C[gi % GROUP_C.length]);
      glabel();
      return;
    }
    g.services.forEach((_, j) => {
      const c = j % cols, rr = Math.floor(j / cols), x0 = r.x0 + 0.1 + c * cw + (cw - s) / 2;
      const z0 = fromBottom ? r.z1 - 0.2 - (rr + 1) * ch + (ch - s) / 2 : r.z0 + 0.2 + rr * ch + (ch - s) / 2, key = gi + '-' + j;
      cage(x0, z0, s, ht);
      fills.add('bk:' + key, x0 + 0.05, x0 + s - 0.05, z0 + 0.05, z0 + s - 0.05, 0.13, ht - 0.2, g.reverify ? C.rv : C.dir);
      fills.add('lid:' + key, x0, x0 + s, z0, z0 + s, ht, 0.05, C.tan);
      anchor('d:bk:' + key, z, 'detail', x0 + s / 2, ht + 0.2, z0 + s / 2);
      hub.bk.set(key, new Vector3(x0 + s / 2, ht * 0.6, z0 + s / 2));
    });
    glabel();
  });

  /* reverificación (Scan 2): solo si algún grupo reverifica */
  const zr = gs.some(g => g.reverify) ? Z('reverify') : undefined;
  if (zr) {
    const f = frame(rect(zr));
    const { end, tops } = tables(zr, w.capacity.stations.reverify, 'reverify');
    if (tops[0]) hub.rv = top(tops[0]);
    if (end + 1.2 < f.len) pile('q:rv', ...f.at(end + 0.1, Math.min(f.len - 0.1, end + 1.3), Math.max(0.1, f.dep / 2 - 0.6), Math.min(f.dep - 0.1, f.dep / 2 + 0.6)), 1.0);
    const [x, z] = f.pt(f.len / 2, f.dep / 2); anchor('z:reverify', zr, 'zone', x, 1.8, z);
    grid(zr, 'reverify');
  }

  /* Stage out: un carril por grupo con sus unidades listas, y el camión en su andén */
  const K2 = w.capacity.stageOutSlots, laneZ: Zone[] = [];
  gs.forEach((g, gi) => {
    if (g.dest !== 'stageout') return;
    const zl = Z('stage', g.id), zo = Z('outDoor', g.id);
    if (zl) {
      laneZ.push(zl);
      const r = rect(zl), horiz = r.x1 - r.x0 >= r.z1 - r.z0, len = horiz ? r.x1 - r.x0 : r.z1 - r.z0, dep = horiz ? r.z1 - r.z0 : r.x1 - r.x0;
      const sz = Math.max(0.3, Math.min(1.2, (len - 0.4) / K2 - 0.25, dep - 0.3)), toDoor = zo ? (horiz ? zo.x > zl.x : zo.y > zl.y) : true;
      for (let i = 0; i < K2; i++) {
        const u = toDoor ? len - 0.2 - (i + 1) * (sz + 0.25) + 0.25 : 0.2 + i * (sz + 0.25), v = (dep - sz) / 2;
        const [x0, x1, z0, z1] = horiz ? [r.x0 + u, r.x0 + u + sz, r.z0 + v, r.z0 + v + sz] : [r.x0 + v, r.x0 + v + sz, r.z0 + u, r.z0 + u + sz];
        fills.add(`ln:${gi}:${i}`, x0, x1, z0, z1, 0, 0.95, g.reverify ? C.rv : C.dir);
      }
      anchor('d:ln:' + gi, zl, 'detail', horiz ? r.x0 + 1.2 : (r.x0 + r.x1) / 2, 1.0, horiz ? (r.z0 + r.z1) / 2 : r.z0 + 1.2);
      hub.lane.set(gi, new Vector3((r.x0 + r.x1) / 2, 0.05, (r.z0 + r.z1) / 2));
    }
    if (zo) {
      const first = truck('tk:' + gi, zo), p = zo, sd = side(p, L); // los grupos que comparten puerta comparten camión y etiqueta
      hub.door.set(gi, new Vector3(sd === 'r' ? W + 1.5 : sd === 'l' ? -1.5 : p.x + p.w / 2, 0.5, sd === 'b' ? H + 1.5 : sd === 't' ? -1.5 : p.y + p.h / 2));
      if (first) anchor('d:tk:' + gi, zo, 'detail', p.x + p.w / 2 + (sd === 'r' ? 2.5 : sd === 'l' ? -2.5 : 0), 2.4, p.y + p.h / 2 + (sd === 'b' ? 2.5 : sd === 't' ? -2.5 : 0));
    }
  });
  if (laneZ.length) {
    const x0 = Math.min(...laneZ.map(z => z.x)), x1 = Math.max(...laneZ.map(z => z.x + z.w)), z0 = Math.min(...laneZ.map(z => z.y)), z1 = Math.max(...laneZ.map(z => z.y + z.h));
    anchor('z:stage', laneZ[0], 'zone', (x0 + x1) / 2, 1.6, z0 - 0.2);
    for (let i = 0; i < 12; i++) spots.load.push([x1 - 0.6 - (i % 4) * 0.8, z1 + 0.5 + Math.floor(i / 4) * 0.8]);
  }

  /* puertas limitadas: el camión de cada puerta y la playa donde esperan; autoelevadores estacionados en el stage in */
  const nDoors = w.capacity.doors ?? 0, dlist = nDoors ? doorList(w, L).slice(0, nDoors) : [];
  const slots = dlist.map(d => ({ tk: trucks.get('tk:' + d.gis[0]), gi: d.gis[0] }));
  if (dlist.length) {
    const d0 = dlist[0], d1 = dlist[dlist.length - 1], c = (d0.c + d1.c) / 2, o = 3;
    const [x, z] = d0.sd === 'b' ? [c, H + o] : d0.sd === 't' ? [c, -o] : d0.sd === 'r' ? [W + o, c] : [-o, c];
    anchor('d:yard', d0.zo, 'zone', x, 3.4, z); // arriba de los camiones, entre las puertas
  }
  const ctr = (z: Zone | undefined): [number, number] => (z ? [z.x + z.w / 2, z.y + z.h / 2] : [W / 2, H / 2]);
  const fkPts: World['fkPts'] = { door: dlist.map(d => ctr(d.zo)), stage: ctr(zin), decon: ctr(zd), park: [] }, forks: World['forks'] = [];
  for (let i = 0; i < (w.capacity.forklifts ?? 0); i++) {
    const g = new Group(), part = (c: number, sx: number, sy: number, sz: number, x: number, y: number, z: number) => { const m = new Mesh(new BoxGeometry(sx, sy, sz), mat(c)); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };
    part(C.yellow, 1.0, 1.1, 1.6, 0, 0.7, -0.2); part(C.head, 0.8, 0.08, 0.8, 0, 2.05, -0.3); // cuerpo y techo de la cabina
    for (const x of [-0.38, 0.38]) part(C.head, 0.06, 1.9, 0.06, x, 1.1, -0.68);
    part(C.head, 0.12, 2.0, 0.12, 0, 1.0, 0.65); // mástil
    for (const x of [-0.25, 0.25]) part(C.metal, 0.1, 0.05, 1.0, x, 0.15, 1.2); // uñas
    const pal = part(C.tan, 1.0, 0.9, 1.1, 0, 0.65, 1.2);
    const [px, pz] = zin ? [zin.x + zin.w - 1.2 - i * 1.6, zin.y + zin.h - 1.2] : [W / 2, H / 2];
    g.position.set(px, 0, pz); fkPts.park.push([px, pz]); scene.add(g); forks.push({ g, pal });
  }

  /* Branch: mesas de sorting de rutas y una estantería por ruta */
  const zb = Z('branch');
  if (zb) {
    const r = rect(zb), nB = w.capacity.stations.branch, R2 = w.routes.count;
    for (let i = 0; i < nB; i++) { const z = r.z0 + 0.5 + i * 1.6; if (z + 0.9 < r.z1) { table(r.x0 + 0.4, r.x0 + 1.9, z, z + 0.9); spots.branch.push([r.x0 + 2.35, z + 0.45]); hub.br ??= top([r.x0 + 0.4, r.x0 + 1.9, z, z + 0.9]); hub.brN++; } }
    const ax0 = r.x0 + 3.2, aw = r.x1 - ax0 - 0.2, ah = r.z1 - r.z0 - 0.6, rRows = R2 <= 5 ? 1 : R2 <= 12 ? 2 : R2 <= 24 ? 3 : 4, rCols = Math.ceil(R2 / rRows);
    const cw = aw / Math.max(1, rCols), chh = ah / rRows, sw = Math.max(0.3, Math.min(1.7, cw - 0.4)), sd = Math.max(0.3, Math.min(0.7, chh - 0.6)), sh = 1.6;
    for (let i = 0; i < R2; i++) {
      const x = ax0 + (i % rCols) * cw + (cw - sw) / 2, z = r.z0 + 0.4 + Math.floor(i / rCols) * chh + (chh - sd) / 2;
      for (const yy of [0.1, 0.65, 1.2]) fix.box(x, x + sw, z, z + sd, yy, yy + 0.04, C.uld);
      for (const xx of [x, x + sw - 0.04]) for (const zz of [z, z + sd - 0.04]) fix.box(xx, xx + 0.04, zz, zz + 0.04, 0, sh, C.uld);
      fills.add('rt:' + i, x + 0.06, x + sw - 0.06, z + 0.06, z + sd - 0.06, 0.14, sh - 0.3, C.dir);
      anchor('d:rt:' + i, zb, 'detail', x + sw / 2, sh + 0.2, z + sd / 2);
      hub.route.push(new Vector3(x + sw / 2, 0.7, z + sd / 2));
    }
    anchor('z:branch', zb, 'zone', (r.x0 + r.x1) / 2, 2.2, r.z0 + 0.3);
    grid(zb, 'branch');
  }

  /* estantería de retiro (LM-4), retornos (RT-1) y el camión RT-2 */
  const zsh = Z('shelf');
  if (zsh) {
    const r = rect(zsh), rows = Math.max(1, Math.min(3, Math.floor((r.z1 - r.z0 - 0.4) / 1.4)));
    for (let k = 0; k < rows; k++) {
      const z = r.z0 + 0.6 + k * 1.4, x0 = r.x0 + 0.5, x1 = r.x1 - 0.5;
      for (const yy of [0.1, 0.8, 1.5]) fix.box(x0, x1, z, z + 0.6, yy, yy + 0.04, C.uld);
      for (let x = x0; x <= x1; x += Math.max(0.8, (x1 - x0) / 6)) fix.box(x, x + 0.05, z, z + 0.6, 0, 1.6, C.uld);
      fills.add('shf:' + k, x0 + 0.05, x1 - 0.05, z + 0.08, z + 0.52, 0.14, 1.3, C.tan);
    }
    anchor('z:shelf', zsh, 'zone', (r.x0 + r.x1) / 2, 2.0, r.z0 + 0.3);
  }
  const zrt = Z('returns');
  if (zrt) {
    const r = rect(zrt), cols = Math.max(1, Math.floor((r.x1 - r.x0 - 0.4) / 1.3));
    for (let i = 0; i < 12; i++) { const x = r.x0 + 0.4 + (i % cols) * 1.3, z = r.z0 + 0.5 + Math.floor(i / cols) * 1.3; if (z + 1 < r.z1) fills.add('rb' + i, x, x + 1.0, z, z + 1.0, 0, 0.8, C.tan); }
    anchor('z:returns', zrt, 'zone', (r.x0 + r.x1) / 2, 1.6, r.z0 + 0.3);
    grid(zrt, 'returns');
  }
  const zr2 = Z('rt2Door');
  if (zr2) { truck('tk:rt2', zr2); anchor('d:rt2', zr2, 'detail', zr2.x + zr2.w / 2 + (side(zr2, L) === 'r' ? 2.5 : 0), 2.4, zr2.y + zr2.h / 2); }

  /* personal que todavía no tiene lugar (zonas sin mesas) */
  PROCESSES.forEach(p => { if (spots[p].length) return; const z = p === 'unload' ? zin : p === 'load' ? laneZ[0] : p === 'returns' ? zrt : undefined; if (z) grid(z, p, 8); });

  stats.fixed = fix.count + flat.count;
  scene.add(fix.build(true), flat.build(false));
  const walls = wb.build(true); scene.add(walls);
  scene.add(fills.build());
  const maxStaff = Math.max(8, ...w.shifts.map(s => PROCESSES.reduce((a, p) => a + (s.staff[p] ?? 0), 0))) + 8;
  const crowd = new Crowd(maxStaff, mat); scene.add(...crowd.group);
  const flights = new Flights(); scene.add(flights.mesh, ...flights.walkers);

  /* zona elegida: un borde verde que se mueve a la zona */
  const sel = new Group(), sm = new MeshBasicMaterial({ color: C.sel });
  for (let i = 0; i < 4; i++) sel.add(new Mesh(new BoxGeometry(1, 1, 1), sm));
  sel.visible = false; scene.add(sel);

  /* luces */
  scene.add(new HemisphereLight(0xffffff, 0xc9ccd0, 2.2));
  const sun = new DirectionalLight(0xffffff, 2.6), span = Math.max(W, H) * 0.8;
  sun.position.set(W * 0.36, Math.max(W, H) * 0.8, H * 1.6); sun.target.position.set(W / 2, 0, H / 2);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0005;
  Object.assign(sun.shadow.camera, { left: -span, right: span, top: span * 0.75, bottom: -span * 0.75, near: 1, far: Math.max(W, H) * 4 });
  scene.add(sun, sun.target);

  /* encuadres de las cámaras */
  const box = (zs2: (Zone | undefined)[]) => {
    const z = zs2.filter((x): x is Zone => !!x);
    if (!z.length) return null;
    const x0 = Math.min(...z.map(a => a.x)), x1 = Math.max(...z.map(a => a.x + a.w)), z0 = Math.min(...z.map(a => a.y)), z1 = Math.max(...z.map(a => a.y + a.h));
    return { c: new Vector3((x0 + x1) / 2, 0, (z0 + z1) / 2), s: Math.max(x1 - x0, z1 - z0) };
  };
  const general = { c: new Vector3(W * 0.53, 0, H * 0.5), s: Math.max(W, H * 1.67) };
  const views: World['views'] = { general, sort: box([zs]) ?? general, stage: box([...laneZ, ...gs.map(g => Z('outDoor', g.id))]) ?? general, branch: box([zb]) ?? general };

  return {
    scene, L, walls, fills, crowd, anchors, trucks, sel, spots, stats, chutes, views, hub, flights, slots, forks, fkPts,
    dispose() { scene.traverse(o => { const m = o as Mesh; m.geometry?.dispose(); const mm = m.material; (Array.isArray(mm) ? mm : mm ? [mm] : []).forEach(x => { (x as MeshBasicMaterial).map?.dispose(); x.dispose(); }); }); },
  };
}

/** Elige la zona de un punto del piso (la más chica que lo contiene, como en el 2D se toca la de arriba). */
export function zoneAt(W: World, x: number, z: number): string | null {
  const hit = W.L.zones.filter(a => x >= a.x && x <= a.x + a.w && z >= a.y && z <= a.y + a.h).sort((a, b) => a.w * a.h - b.w * b.h)[0];
  return hit ? zoneKey(hit) : null;
}

/** Boca del sorter en ese punto, a la altura de las bocas ("chute:N", N desde 1). */
export function chuteAt(W: World, x: number, z: number): string | null {
  const i = W.chutes.findIndex(({ r }) => x >= r[0] - 0.05 && x <= r[1] + 0.05 && z >= r[2] - 0.05 && z <= r[3] + 0.05);
  return i < 0 ? null : 'chute:' + (i + 1);
}

/** Borde verde alrededor de la zona o la boca elegida. */
export function selectZone(W: World, key: string | null): void {
  const z = key ? W.L.zones.find(a => zoneKey(a) === key) : undefined, ch = key?.startsWith('chute:') ? W.chutes[+key.slice(6) - 1] : undefined;
  const b = ch ? { x0: ch.r[0], x1: ch.r[1], z0: ch.r[2], z1: ch.r[3], y0: 0.82, t2: 0.06 } : z ? { x0: z.x, x1: z.x + z.w, z0: z.y, z1: z.y + z.h, y0: 0, t2: 0.16 } : null;
  W.sel.visible = !!b;
  if (!b) return;
  const { x0: X0, x1: X1, z0: Z0, z1: Z1, y0, t2 } = b, y = 0.03, [m1, m2, m3, m4] = W.sel.children as Mesh[];
  const put = (m: Mesh, x0: number, x1: number, z0: number, z1: number) => { m.scale.set(x1 - x0, y, z1 - z0); m.position.set((x0 + x1) / 2, y0 + y / 2, (z0 + z1) / 2); };
  put(m1, X0, X1, Z0, Z0 + t2); put(m2, X0, X1, Z1 - t2, Z1); put(m3, X0, X0 + t2, Z0, Z1); put(m4, X1 - t2, X1, Z0, Z1);
}

/** Recorrido de un evento del reproductor (los mismos que anima el 2D): de dónde sale, a dónde llega, color y tamaño. */
export function fxPath(W: World, w: Warehouse, kind: Parameters<Fx>[0], a: string | number, b?: string | null): { pts: Vector3[]; color: number; size: Size; who?: ProcessKey } | null {
  const H = W.hub, col = (gi: number) => (w.groups[gi]?.reverify ? C.rv : C.dir), up = (p: Vector3, y: number) => new Vector3(p.x, y, p.z);
  /** A pie, por el piso: desde donde se para quien trabaja hasta el frente del canasto o la estantería. */
  const walk = (from: [number, number], to: Vector3, off: number): Vector3[] => { const fz = to.z + (from[1] > to.z ? off : -off); return [new Vector3(from[0], 0, from[1]), new Vector3(from[0], 0, fz), new Vector3(to.x, 0, fz)]; };
  if (kind === 'sort') {
    const t2 = H.bk.get(a as string), gi = +String(a).split('-')[0];
    if (!t2) return null;
    if (H.belt) { // (desde un puesto de volcado, por la cinta de alimentación) por la cinta hasta una de las bocas de su servicio y por la boca a su saca
      const ch = H.chute.get(a as string);
      if (!ch?.length) return null;
      const [p, end, bag] = ch[H.next++ % ch.length], from = H.feed.length && H.sort.length ? [H.sort[H.next % H.sort.length], ...H.feed] : [];
      return { pts: [...from, H.belt[0], p, end, bag], color: col(gi), size: PKG };
    }
    const k = H.next++ % Math.max(1, H.sort.length), sp = W.spots.sort[k];
    if (!sp) return null;
    return { pts: walk(sp, t2, 0.9), color: col(gi), size: PKG, who: 'sort' }; // a mano: sale de su mesa y camina al canasto
  }
  if (kind === 'stage') {
    const gi = a as number, s0 = (b ? H.bk.get(b) : null) ?? H.rv, t2 = H.lane.get(gi);
    return s0 && t2 ? { pts: [up(s0, 0.3), new Vector3(t2.x, 0.3, s0.z), t2], color: col(gi), size: UNIT } : null;
  }
  if (kind === 'load') {
    const gi = a as number, s0 = H.lane.get(gi), t2 = H.door.get(b != null ? W.slots[+b]?.gi ?? gi : gi); // a la puerta donde está su camión
    return s0 && t2 ? { pts: [s0, t2], color: col(gi), size: UNIT } : null;
  }
  const sp = W.spots.branch[H.next++ % Math.max(1, H.brN)], t2 = H.route[a as number];
  return sp && t2 && H.brN ? { pts: walk(sp, t2, 0.7), color: C.dir, size: PKG, who: 'branch' } : null;
}

const trunc = (s: string, n: number): string => (s.length > n ? s.slice(0, Math.max(1, n - 1)) + '…' : s);

/** Pone la escena en el momento del reproductor y devuelve el texto de cada etiqueta (el mismo que el plano 2D). */
export function updateWorld(W: World, S: PlayState, tNow: number, w: Warehouse, r: SimResult, smp: Sample | null): Map<string, Label> {
  const F = W.fills, cap = w.capacity.basketPkgs, out = new Map<string, Label>(), gs = w.groups;
  const badge = (k: ProcessKey) => `${smp?.busy[k] ?? 0}/${smp?.duty[k] ?? 0}`;
  const q = { sort: smp?.wip.sort ?? 0, reverify: smp?.wip.reverify ?? 0, branch: smp?.wip.branch ?? 0 };
  // con pallets, el stage in muestra los pallets bajados que esperan el autoelevador; con puertas limitadas, el de entrada atraca en una puerta
  const pal = palletized(w), units = pal ? S.pal : S.stU + S.stB;
  for (let i = 0; i < 24; i++) F.set('ib' + i, i < units ? 1 : 0, !pal && i < S.stU ? C.uld : C.tan);
  const tin = W.trucks.get('tk:in'); if (tin) tin.visible = !W.slots.length && S.inDoor > 0;
  out.set('z:inbound', { title: pal ? t('plan.stageIn') : t('plan.inbound'), sub: (pal ? t('plan.palletsN', { n: nf(Math.max(0, S.pal)) }) + ' · ' : '') + `${nf(S.stB)} ${t('plan.boxes')} · ${nf(S.stU)} ${t('plan.ulds')}` + (S.inDoor && !W.slots.length ? ' · ' + t('plan.trucksAtDoor', { n: S.inDoor }) : ''), badge: badge('unload') });
  W.forks.forEach(({ g, pal: pl }, i) => {
    const f = forkAt(S, i, tNow, W.fkPts.door, W.fkPts.stage, W.fkPts.decon), [x, z] = f?.p ?? W.fkPts.park[i];
    g.position.set(x, 0, z); pl.visible = !!f?.load;
    if (f) g.rotation.y = Math.atan2(f.dir[0], f.dir[1]);
  });
  const open = S.openB + S.openU;
  F.keys('op').forEach((k, i) => F.set(k, i < open ? 1 : 0));
  out.set('z:decon', { title: t('plan.decon'), sub: t('plan.opening', { n: open }), badge: badge('decon') });
  F.set('hos', S.hos / 60);
  out.set('z:hospital', { title: t('plan.hospital'), sub: t('plan.inHospital', { n: nf(S.hos) }), badge: badge('hospital') });
  F.set('q:sort', q.sort / 800); F.set('q:rv', q.reverify / 300);
  const ST = w.sorting.type;
  out.set('z:sort', { title: ST === 'sorter' ? t('plan.sorter', { b: w.sorting.sorter.chutes }) : ST === 'ptl' ? t('plan.ptl') : t('plan.scan1'), sub: t('plan.queue', { n: nf(q.sort) }), badge: badge('sort') });
  const svc = (k: string) => { const [gi, si] = k.split('-').map(Number); return gs[gi]?.services[si]?.name ?? ''; };
  W.chutes.forEach((c, i) => {
    // la saca de cada boca muestra lo juntado por su servicio (en las compartidas, el primero), y la tapa si se cerró
    const k = c.keys[0], n = k ? Math.max(0, S.bk[k] ?? 0) : 0, cur = n ? n % cap || cap : 0;
    F.set('bag:' + i, cur / cap); F.set('tie:' + i, k && S.closed[k] && n ? 1 : 0);
    out.set('d:ch:' + i, { title: t('plan.chuteN', { n: i + 1 }), sub: trunc(c.keys.map(svc).join(' · '), 18) + (k ? ' · ' + nf(n) : '') });
  });
  (W.L.fixtures ?? []).forEach((f, i) => { if (f.kind === 'office') out.set('d:of:' + i, { title: t('plan.offices') }); });
  gs.forEach((g, gi) => {
    let sum = 0;
    g.services.forEach((sv, j) => {
      const k = gi + '-' + j, c = Math.max(0, S.bk[k] ?? 0), nb = c ? Math.ceil(c / cap) : 0, cur = c ? c % cap || cap : 0;
      sum += c;
      F.set('bk:' + k, cur / cap); F.set('lid:' + k, S.closed[k] && c ? 1 : 0);
      out.set('d:bk:' + k, { title: trunc(sv.name, 22), sub: c ? (nb > 1 ? `${nf(c)} · ${nb}` : nf(c)) : '0' });
    });
    out.set('z:group:' + g.id, { title: g.name, sub: t('plan.pkg', { n: nf(sum) }) });
  });
  out.set('z:reverify', { title: t('plan.scan2'), sub: t('plan.queue', { n: nf(q.reverify) }), badge: badge('reverify') });
  const K2 = w.capacity.stageOutSlots, byTruck = new Map<Object3D, number[]>();
  let lanePk = 0;
  gs.forEach((g, gi) => {
    if (g.dest !== 'stageout') return;
    for (let i = 0; i < K2; i++) F.set(`ln:${gi}:${i}`, i < S.lane[gi] ? 1 : 0);
    lanePk += S.lanePk[gi];
    out.set('d:ln:' + gi, { title: trunc(g.name.replace(/ Branch$/, ''), 16), sub: t('plan.pkg', { n: nf(S.lanePk[gi]) }) + (S.lane[gi] > K2 ? ` · +${S.lane[gi] - K2}` : '') });
    const tk = W.trucks.get('tk:' + gi);
    if (tk) (byTruck.get(tk) ?? byTruck.set(tk, []).get(tk)!).push(gi);
  });
  // con puertas limitadas, cada puerta muestra el camión que está en ella (de entrada o de salida) y la playa, cuántos esperan
  if (W.slots.length) {
    W.slots.forEach(({ tk, gi }, i) => {
      const d = S.dk[i];
      if (tk) tk.visible = !!d;
      out.set('d:tk:' + gi, { title: `P${i + 1} · ` + (!d ? t('plan.doorFree') : d.k === 'i' ? d.nm + (d.of > 1 ? ` ${d.c}/${d.of}` : '') : trunc(gs[d.g].name.replace(/ Branch$/, ''), 14)),
        sub: !d ? '' : d.k === 'i' ? t('plan.unloadLeft', { n: nf(Math.max(0, d.left)), of: nf(d.n) }) : t('plan.truckHere', { n: nf(S.tkPk[d.g]) }) });
    });
    out.set('d:yard', { title: t('plan.yardT'), sub: S.yi + S.yo ? t('plan.yardN', { i: S.yi, o: S.yo }) : t('plan.yardEmpty') });
  } else byTruck.forEach((gis, tk) => { // un camión por puerta: se ve si está el de alguno de sus grupos; la etiqueta (del primer grupo de la puerta) dice cuál está, o el que salió o viene
    const d = doorTruck(w, S, gis, tNow);
    tk.visible = d.state === 'here';
    out.set('d:tk:' + gis[0], { title: trunc(gs[d.gi].name.replace(/ Branch$/, ''), 16), sub: d.sub });
  });
  out.set('z:stage', { title: t('plan.stageout'), sub: t('plan.pkg', { n: nf(lanePk) }), badge: badge('load') });
  const maxR = Math.max(1, ...r.routeTotals.map(x => x / 6));
  S.route.forEach((c0, i) => { const c = Math.max(0, c0); F.set('rt:' + i, c / maxR); out.set('d:rt:' + i, { title: 'R' + (i + 1), sub: nf(c) }); });
  out.set('z:branch', { title: t('plan.branch'), sub: t('plan.queue', { n: nf(q.branch) }), badge: badge('branch') });
  const shelfRows = F.keys('shf:');
  shelfRows.forEach((k, i) => F.set(k, Math.max(0, S.shelf) / 120 - i));
  out.set('z:shelf', { title: t('plan.shelf'), sub: t('plan.shelfN', { n: nf(Math.max(0, S.shelf)) }) });
  F.keys('rb').forEach((k, i) => F.set(k, i < S.boxes ? 1 : 0));
  out.set('z:returns', { title: t('plan.returns'), sub: t('plan.rtBoxes', { n: nf(Math.max(0, S.boxes)) }), badge: badge('returns') });
  const r2 = W.trucks.get('tk:rt2'); if (r2) r2.visible = !!S.rt2;
  out.set('d:rt2', { title: 'RT-2', sub: S.rt2 ? t('plan.rt2Here') : '' });
  F.done();
  /* personal: los que trabajan con chaleco verde, el resto de su zona en gris */
  const ppl: { x: number; z: number; busy: boolean }[] = [];
  PROCESSES.forEach(p => { const go = W.flights.walking(p), d = Math.max(0, (smp?.duty[p] ?? 0) - go), b = Math.max(0, (smp?.busy[p] ?? 0) - go), sp = W.spots[p]; for (let i = 0; i < d && sp.length; i++) { const [x, z] = sp[i % sp.length]; ppl.push({ x: x + (i >= sp.length ? 0.35 : 0), z, busy: i < b }); } });
  W.crowd.set(ppl);
  return out;
}

/** ¿Hay aceleración gráfica (WebGL)? Sin ella el 3D no se ofrece. */
export function webglOk(): boolean {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') ?? c.getContext('webgl')); } catch { return false; }
}

export type Cam = 'general' | 'sort' | 'stage' | 'branch';
export interface Flags { walls: boolean; labels: boolean; people: boolean; packages: boolean }

/** Vista 3D en pantalla: render, cámara que gira y se acerca, etiquetas HTML encima y clic en las zonas. */
export class View3D {
  private R: WebGLRenderer;
  private cam = new PerspectiveCamera(30, 1, 0.1, 2000);
  private ctl: OrbitControls;
  private world: World;
  private lab = document.createElement('div');
  private els = new Map<string, { el: HTMLDivElement; t: HTMLElement; b: HTMLElement; s: HTMLElement; txt: string; w: number; h: number }>();
  private ro: ResizeObserver;
  private flags: Flags = { walls: true, labels: true, people: true, packages: true };
  private selKey: string | null = null;
  private down: Vector2 | null = null;
  private v = new Vector3();
  /** Calidad liviana (sin sombras y menos resolución): se activa sola si la PC no llega a ~20 cuadros por segundo reproduciendo. */
  lite = false;
  private frames: number[] = [];
  private lastNow = 0;

  constructor(private host: HTMLElement, private w: Warehouse, private onPick: (zone: string | null) => void) {
    this.world = buildWorld(w);
    this.R = new WebGLRenderer({ antialias: true });
    this.R.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.R.shadowMap.enabled = true; this.R.shadowMap.type = PCFShadowMap;
    this.R.shadowMap.autoUpdate = false; this.R.shadowMap.needsUpdate = true; // solo lo fijo hace sombra: se calcula una vez
    this.world.scene.background = new Color(C.ground);
    host.appendChild(this.R.domElement);
    this.lab.className = 'l3d'; host.appendChild(this.lab);
    this.ctl = new OrbitControls(this.cam, this.R.domElement);
    this.ctl.maxPolarAngle = 1.45; this.ctl.minDistance = 3; this.ctl.maxDistance = this.world.views.general.s * 3;
    this.ctl.addEventListener('change', () => this.render());
    const cv = this.R.domElement;
    cv.addEventListener('pointerdown', e => (this.down = new Vector2(e.clientX, e.clientY)));
    cv.addEventListener('pointerup', e => { if (this.down && this.down.distanceTo(new Vector2(e.clientX, e.clientY)) < 5) this.pick(e); this.down = null; });
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.setCamera('general');
  }
  private resize(): void {
    const w = this.host.clientWidth || 800, h = this.host.clientHeight || 500;
    this.R.setSize(w, h); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); this.render();
  }
  private pick(e: PointerEvent): void {
    const b = this.R.domElement.getBoundingClientRect(), p = new Vector2(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1);
    const rc = new Raycaster(); rc.setFromCamera(p, this.cam);
    const atChute = rc.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -0.8), new Vector3()), hit = rc.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), new Vector3());
    this.onPick((atChute && chuteAt(this.world, atChute.x, atChute.z)) || (hit ? zoneAt(this.world, hit.x, hit.z) : null));
  }
  setCamera(c: Cam): void {
    const v = this.world.views[c] ?? this.world.views.general, gen = c === 'general';
    const dir = gen ? new Vector3(-0.07, 0.73, 0.69) : new Vector3(-0.45, 0.6, 0.66);
    const dist = gen ? v.s * 1.24 : v.s * 0.75 + 6;
    this.ctl.target.copy(v.c);
    this.cam.position.copy(v.c).addScaledVector(dir.normalize(), dist);
    this.ctl.update(); this.render();
  }
  set(k: keyof Flags, on: boolean): void {
    this.flags[k] = on;
    if (this.world.walls.visible !== this.flags.walls) this.R.shadowMap.needsUpdate = true;
    this.world.walls.visible = this.flags.walls;
    this.world.crowd.group.forEach(o => (o.visible = this.flags.people));
    this.world.flights.walkers.forEach(o => (o.visible = this.flags.people));
    if (!this.flags.packages) this.world.flights.clear(); // apagados: ni se calculan (bodegas de mucho volumen)
    this.lab.style.display = this.flags.labels ? '' : 'none';
    this.render();
  }
  select(key: string | null): void { this.selKey = key; selectZone(this.world, key); this.render(); }
  /** Pone el momento; con `now` (reproduciendo) también avanzan los paquetes que viajan. */
  update(S: PlayState, tNow: number, w: Warehouse, r: SimResult, smp: Sample | null, now?: number): void {
    this.w = w; this.busy = smp?.busy ?? null;
    const texts = updateWorld(this.world, S, tNow, w, r, smp);
    texts.forEach((lb, key) => this.text(key, lb));
    if (now != null) { this.world.flights.step(now); this.watch(now); }
    this.render();
  }
  private watch(now: number): void {
    const dt = now - this.lastNow;
    this.lastNow = now;
    if (this.lite || dt <= 0 || dt > 1000) return;
    this.frames.push(dt);
    if (this.frames.length < 40) return;
    const slow = this.frames.sort((a, b) => a - b)[20] > 50;
    this.frames = [];
    if (!slow) return;
    this.lite = true;
    this.R.shadowMap.enabled = false;
    this.world.scene.traverse(o => { const m = (o as Mesh).material; (Array.isArray(m) ? m : m ? [m] : []).forEach(x => (x.needsUpdate = true)); });
    this.R.setPixelRatio(Math.min(1, window.devicePixelRatio || 1) * 0.7);
    this.resize();
  }
  /** Eventos del reproductor: cada uno lanza un paquete o una unidad (o 1 de cada N, según el selector). */
  private busy: Record<ProcessKey, number> | null = null;
  fx: Fx = (kind, a, b) => {
    if (!this.flags.packages) return;
    const p = fxPath(this.world, this.w, kind, a, b);
    if (p) this.world.flights.offer(p.pts, p.color, p.size, performance.now(), p.who, p.who ? this.busy?.[p.who] ?? 0 : 0);
  };
  clearFx(): void { this.world.flights.clear(); this.render(); }
  setEvery(n: number): void { this.world.flights.every = Math.max(1, Math.round(n)); }
  private text(key: string, lb: Label): void {
    let e = this.els.get(key);
    if (!e) {
      const el = document.createElement('div'), tt = document.createElement('b'), b = document.createElement('span'), s = document.createElement('small');
      el.className = 'lb3' + (key.startsWith('d:') ? ' det' : ''); b.className = 'bd'; el.append(tt, b, s); this.lab.appendChild(el);
      el.style.display = 'none'; // solo se ven las que tienen lugar en la escena (ver place): sin zona, no aparecen sueltas en una esquina
      this.els.set(key, (e = { el, t: tt, b, s, txt: '', w: 0, h: 0 }));
    }
    const txt = `${lb.title}|${lb.badge ?? ''}|${lb.sub ?? ''}`;
    if (txt === e.txt) return;
    e.txt = txt; e.w = 0; e.t.textContent = lb.title; e.b.textContent = lb.badge ?? ''; e.b.style.display = lb.badge ? '' : 'none'; e.s.textContent = lb.sub ?? ''; e.s.style.display = lb.sub ? '' : 'none';
  }
  /** Ubica las etiquetas sobre la escena: las de zona siempre; las de cada canasto, carril o ruta solo de cerca y sin pisar a otra. */
  private place(): void {
    if (!this.flags.labels) return;
    const w = this.host.clientWidth, h = this.host.clientHeight, taken: [number, number, number, number][] = [];
    const order = [...this.world.anchors].map(a => ({ a, d: this.cam.position.distanceTo(a.p) })).sort((x, y) => (x.a.level === y.a.level ? x.d - y.d : x.a.level === 'zone' ? -1 : 1));
    order.forEach(({ a, d }) => {
      const e = this.els.get(a.key);
      if (!e) return;
      this.v.copy(a.p).project(this.cam);
      let vis = (a.level === 'zone' || d < DETAIL_M) && this.v.z < 1 && Math.abs(this.v.x) < 1.05 && Math.abs(this.v.y) < 1.05;
      let x = (this.v.x + 1) / 2 * w;
      const y = Math.max(0, (1 - this.v.y) / 2 * h);
      if (vis) {
        e.el.style.display = '';
        if (!e.w) { e.w = e.el.offsetWidth; e.h = e.el.offsetHeight; }
        x = Math.min(Math.max(x, e.w / 2 + 4), w - e.w / 2 - 4); // que no quede cortada contra el borde
        const r: [number, number, number, number] = [x - e.w / 2, y - e.h, x + e.w / 2, y];
        if (y < e.h || (a.level === 'detail' && taken.some(q => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]))) vis = false;
        else taken.push(r);
      }
      e.el.style.display = vis ? '' : 'none';
      if (!vis) return;
      e.el.style.transform = `translate(${x.toFixed(0)}px, ${y.toFixed(0)}px) translate(-50%, -100%)`;
      e.el.classList.toggle('sel', a.zone === this.selKey && a.level === 'zone');
    });
  }
  render(): void { this.R.render(this.world.scene, this.cam); this.place(); }
  /** Imagen PNG de lo que se ve, con las etiquetas. */
  png(): string {
    this.render();
    const src = this.R.domElement, c = document.createElement('canvas'), k = src.width / (src.clientWidth || 1);
    c.width = src.width; c.height = src.height;
    const g = c.getContext('2d')!, hb = this.host.getBoundingClientRect();
    g.drawImage(src, 0, 0);
    if (this.flags.labels) this.els.forEach(e => {
      if (e.el.style.display === 'none' || !e.el.isConnected) return;
      const b = e.el.getBoundingClientRect(), x = (b.left - hb.left) * k, y = (b.top - hb.top) * k;
      g.fillStyle = 'rgba(255,255,255,.94)'; g.strokeStyle = e.el.classList.contains('sel') ? '#76bd1d' : '#c9cbcf'; g.lineWidth = k;
      g.beginPath(); g.roundRect(x, y, b.width * k, b.height * k, 6 * k); g.fill(); g.stroke();
      const title = (e.t.textContent ?? '').toUpperCase() === e.t.textContent || e.el.classList.contains('det') ? e.t.textContent ?? '' : (e.t.textContent ?? '').toUpperCase();
      g.fillStyle = '#000'; g.font = `700 ${10.5 * k}px Roboto, Arial, sans-serif`; g.fillText(title, x + 7 * k, y + 14 * k);
      if (e.b.textContent) { // distintivo de personal, como en la pantalla
        const bx = x + 7 * k + g.measureText(title).width + 6 * k, bw = g.measureText(e.b.textContent).width + 12 * k;
        g.fillStyle = '#272726'; g.beginPath(); g.roundRect(bx, y + 4 * k, bw, 13 * k, 6.5 * k); g.fill();
        g.fillStyle = '#fff'; g.fillText(e.b.textContent, bx + 6 * k, y + 14 * k);
      }
      if (e.s.textContent) { g.fillStyle = '#272726'; g.font = `${10.5 * k}px Roboto, Arial, sans-serif`; g.fillText(e.s.textContent, x + 7 * k, y + 27 * k); }
    });
    return c.toDataURL('image/png');
  }
  dispose(): void {
    this.ro.disconnect(); this.ctl.dispose(); this.world.dispose(); this.R.dispose();
    this.R.domElement.remove(); this.lab.remove();
  }
}
