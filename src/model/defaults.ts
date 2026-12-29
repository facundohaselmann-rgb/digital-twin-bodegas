import { autoLayout, DEFAULT_TRAVEL } from './layout';
import { assignChutes, chuteSpan } from './chutes';
import jamaicaData from './jamaica.json';
import pachecoData from './pacheco.json';
import pachecoPlano from '../assets/planos/pacheco.png';
import { STAFFED, type Fixture, type Layout, type PlanBackground, type Zone, type ZoneKind, type Days, type Destination, type LoadMix, type PackageProfile, type Returns, type ProcessKey, type Project, type SortingGroup, type Warehouse, type Shift, type InboundTruck, type Tri, type TimeKey, type Sorter, type FixedCost, type Discrepancies, type Scenario, type SortingType } from './types';

let counter = 0;
export function uid(prefix = 'id'): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

export const MON_SAT: Days = [true, true, true, true, true, true, false];

export const DEFAULT_TIMES: Record<TimeKey, Tri> = {
  unloadBox: { min: 0.3, mode: 0.5, max: 0.8 },     // min por caja
  unloadUld: { min: 2, mode: 3, max: 5 },           // min por ULD (transpaleta)
  unloadLoose: { min: 3, mode: 4, max: 7 },         // s por paquete suelto
  unloadPallet: { min: 1.5, mode: 2, max: 2.5 },    // min por pallet con autoelevador, del camión al stage in
  openBox: { min: 1, mode: 1.5, max: 2.5 },         // min por caja
  emptyUld: { min: 6, mode: 8, max: 12 },           // min por ULD
  sort: { min: 4.5, mode: 6, max: 9 },              // s por paquete, manual con PDA (~550 paq/h)
  sortPtl: { min: 3.5, mode: 4.5, max: 6 },         // s por paquete, Pick to Light (~770 paq/h)
  induct: { min: 2.5, mode: 3, max: 3.6 },          // s por paquete, inducción al sorter (~1.200 paq/h)
  swap: { min: 0.3, mode: 0.5, max: 1 },            // min por canasto lleno
  relabel: { min: 2, mode: 3, max: 5 },             // min por paquete en hospital
  reverify: { min: 4, mode: 5, max: 7 },            // s por paquete
  missortFix: { min: 0.3, mode: 0.5, max: 1 },      // min por paquete mal clasificado (se corrige en el momento)
  container: { min: 1.5, mode: 2, max: 3 },         // min por contenedor
  branchSort: { min: 5, mode: 6, max: 9 },          // s por paquete
  search: { min: 5, mode: 10, max: 20 },            // min por paquete faltante de cartero
  load: { min: 1, mode: 1.5, max: 2.5 },            // min por unidad
  handover: { min: 2, mode: 3, max: 5 },            // min por ruta
  dv1: { min: 5, mode: 8, max: 12 },                // s por paquete devuelto por el cartero (escaneo y estantería)
  custAttend: { min: 2, mode: 3, max: 4 },          // min por cliente que retira
  rt1: { min: 6, mode: 8, max: 12 },                // s por paquete en retornos (escaneo y caja)
  rt2Load: { min: 0.5, mode: 1, max: 1.5 },         // min por caja cargada al camión RT-2
};

/** Costos fijos de catálogo (USD por mes, supuestos editables). Los de sorter y PTL cuentan solo si la bodega los usa. */
/** Costos fijos de catálogo por tamaño de bodega (USD por mes): pequeña con sorting manual, mediana con Pick to Light y grande con sorter.
    El leasing de PTL y de sorter cuenta solo si la bodega usa ese sorting. Supuestos editables. */
const FIXED_BY_SIZE = {
  //                rent   energía seguridad limpieza PDAs [n]  carros  PTL    sorter  sistemas seguros supervisión
  small:  { rent: 3500,  utilities: 700,  security: 1500, cleaning: 400,  pdas: 4,  carts: 100, ptl: 800,  sorter: 4000, it: 300,  insurance: 200, overhead: 1500 },
  medium: { rent: 8000,  utilities: 1500, security: 2500, cleaning: 800,  pdas: 10, carts: 200, ptl: 1200, sorter: 6000, it: 500,  insurance: 400, overhead: 3000 },
  large:  { rent: 16000, utilities: 3500, security: 4000, cleaning: 1600, pdas: 30, carts: 500, ptl: 2500, sorter: 9000, it: 1000, insurance: 900, overhead: 6000 },
};
/** Paquetes esperados por día de la semana (lunes a domingo): cada camión cuenta según en qué % de las semanas llega. */
export const dayPkgs = (w: Warehouse): number[] => [0, 1, 2, 3, 4, 5, 6].map(d => w.inbound.reduce((a, i) => a + (i.days[d] ? i.packages * (i.freqPct ?? 100) / 100 : 0), 0) * (w.volumePct ?? 100) / 100);
export const weekPkgs = (w: Warehouse): number => dayPkgs(w).reduce((a, b) => a + b, 0);

export type WarehouseSize = keyof typeof FIXED_BY_SIZE;
export function defaultFixedCosts(size: WarehouseSize = 'medium'): FixedCost[] {
  const v = FIXED_BY_SIZE[size];
  const c = (category: FixedCost['category'], name: string, usdMonth: number, sorting: FixedCost['sorting'] = ''): FixedCost => ({ id: uid('c'), category, name, usdMonth, sorting });
  return [
    c('rent', 'Alquiler del depósito', v.rent),
    c('utilities', 'Energía, agua e internet', v.utilities),
    c('security', 'Seguridad y vigilancia', v.security),
    c('cleaning', 'Limpieza y mantenimiento edilicio', v.cleaning),
    c('equipment', `PDAs (${v.pdas} × 25 USD)`, v.pdas * 25),
    c('equipment', 'Transpaletas y carros', v.carts),
    c('equipment', 'Pick to Light (leasing + mantenimiento)', v.ptl, 'ptl'),
    c('equipment', 'Sorter automático (leasing + mantenimiento)', v.sorter, 'sorter'),
    c('it', 'Sistemas y licencias (WMS, Tracking)', v.it),
    c('insurance', 'Seguros', v.insurance),
    c('overhead', 'Supervisión y administración', v.overhead),
  ];
}
export const DEFAULT_DISCREPANCIES: Discrepancies = { customsPct: 0.3, missortPct: { manual: 1, ptl: 0.3, sorter: 0.1 }, postmanPct: 0.5, postmanFoundPct: 50 };

/** Retornos por defecto; las cajas son del mismo tamaño que las de aduana. */
export function defaultReturns(pkgsPerBox: number): Returns {
  return { postmanPct: 2, branchPct: 2, pickupPct: 25, holdDays: 14, destroyPct: 50, pkgsPerBox, shelfCapacity: 0, rt2: { day: 4, time: '15:00', maxBoxes: 10 } };
}

/** Valores de catálogo (supuestos editables). */
export const DEFAULT_SORTER: Sorter = { inductionPoints: 2, machinePerHour: 3000, chutes: 24, maxKg: 30, maxLengthCm: 80, maxWidthCm: 60, maxHeightCm: 60, noReadPct: 2 };

function staff(o: Partial<Record<ProcessKey, number>>): Record<ProcessKey, number> {
  return { unload: 0, decon: 0, sort: 0, hospital: 0, reverify: 0, branch: 0, load: 0, returns: 0, ...o };
}

function group(name: string, share: number, reverify: boolean, dest: 'stageout' | 'branch', truck: string | null,
  services: [string, boolean][], confirmed = true): SortingGroup {
  return {
    id: uid('g'), name, confirmed, sharePct: share, reverify, dest,
    services: services.map(([n, ok]) => ({ id: uid('s'), name: n, confirmed: ok, weight: 1 })),
    outbound: truck ? [{ id: uid('o'), days: [...MON_SAT] as Days, arrival: truck }] : [],
    profile: null,
  };
}

/** Operación de un país, de su archivo en tools/paises: tipo de sorting, estaciones y el turno con su dotación. */
export interface CountryOperation {
  sorting: SortingType;
  estaciones: { sort: number; reverify: number; branch: number };
  turno: { nombre: string; dias: boolean[]; inicio: string; fin: string; pausa?: { inicio: string; minutos: number };
    horasExtra: number; costoHora: number; productividad: number; personas: Partial<Record<ProcessKey, number>>; nota?: string };
}
/** Datos de una bodega real calculados con los eventos de Tracking (npm run calibrar): llegadas, grupos, salidas, perfil y operación. */
export interface CountryData {
  pais: string;
  operacion: CountryOperation;
  fuente: string;
  packageProfile: PackageProfile;
  inbound: { name: string; days: boolean[]; arrival: string; packages: number; volumeVarPct: number; timeVarMin: number; freqPct?: number }[];
  mix: LoadMix; pkgsPerBox: number;
  groups: { name: string; sharePct: number; dest: Destination; reverify: boolean; services: { name: string; weight: number }[];
    outbound: { days: boolean[]; arrival: string }[]; profile: PackageProfile | null }[];
  routes: { count: number; windows: { name: string; days: boolean[]; first: string; everyMin: number }[] };
  /** De la actividad de usuarios: segundos por paquete del WI-3 (también del LM-1) y paquetes por contenedor. */
  scan1Sec?: Tri; containerPkgs?: number;
  /** Minutos entre la llegada del camión de salida y su corte (la calibración lo pone así de antes del corte). */
  ventanaDeCargaMin?: number;
}
/** Jamaica calibrada: la operación real de noviembre de 2026 (un turno de 8 a 18 h de lunes a viernes; después, horas extra). */
export function jamaicaWarehouse(): Warehouse {
  return countryFrom(jamaicaData as CountryData);
}
/** Dibuja la disposición por defecto para los grupos de la bodega. */
function withLayout(w: Warehouse): Warehouse { w.layout = autoLayout(w); return w; }

/** Arma la bodega de un país con sus datos calibrados (el nombre de la bodega es el del país). */
export function countryFrom(d: CountryData): Warehouse {
  const days = (x: boolean[]) => [...x] as Days, op = d.operacion, T = op.turno;
  const times = structuredClone(DEFAULT_TIMES);
  if (d.scan1Sec) times.sort = { ...d.scan1Sec };
  times.branchSort = structuredClone(times.sort); // el sorting de rutas (LM-1) va al mismo ritmo que el escaneo WI-3
  const cont = d.containerPkgs ?? 0;
  return withLayout({
    id: uid('w'),
    name: d.pais,
    country: d.pais,
    notes: d.fuente,
    seed: 1,
    packageProfile: { ...d.packageProfile },
    inbound: d.inbound.map(i => ({ id: uid('i'), name: i.name, days: days(i.days), arrival: i.arrival, packages: i.packages, mix: { ...d.mix },
      pkgsPerBox: d.pkgsPerBox, pkgsPerUld: 150, volumeVarPct: i.volumeVarPct, timeVarMin: i.timeVarMin, freqPct: i.freqPct ?? 100, boxesPerPallet: 0 })),
    groups: d.groups.map(g => ({ id: uid('g'), name: g.name, confirmed: true, sharePct: g.sharePct, reverify: g.reverify, dest: g.dest,
      services: g.services.map(v => ({ id: uid('s'), name: v.name, confirmed: true, weight: v.weight })),
      outbound: g.outbound.map(o => ({ id: uid('o'), days: days(o.days), arrival: o.arrival })), profile: g.profile ? { ...g.profile } : null })),
    routes: { count: d.routes.count, windows: d.routes.windows.map(v => ({ id: uid('v'), name: v.name, days: days(v.days), first: v.first, everyMin: v.everyMin })) },
    times,
    capacity: {
      // la caja del WI-3 es la misma que se cierra y se despacha: canasto y contenedor con los paquetes medidos
      basketPkgs: cont || 60, basketLiters: 500, containerPkgs: cont || 150, containerLiters: 1500,
      stageOutSlots: 6, truckM3: 18, truckKg: 3500,
      stations: { ...op.estaciones }, doors: 0, forklifts: 0, outDoorMin: 20, inTruckPkgs: 0,
    },
    shifts: [{ id: uid('t'), name: T.nombre, days: days(T.dias), start: T.inicio, end: T.fin,
      breaks: T.pausa ? [{ start: T.pausa.inicio, minutes: T.pausa.minutos }] : [], productivityPct: T.productividad, costPerHour: T.costoHora, night: false, overtimeHours: T.horasExtra,
      staff: staff(T.personas) }],
    outboundLoadWindowMin: d.ventanaDeCargaMin ?? 60,
    volumePct: 100,
    costs: { overtimeMultiplier: 1.5, relabelUsd: 0.05, fixed: defaultFixedCosts() },
    sorting: { type: op.sorting, sorter: structuredClone(DEFAULT_SORTER) },
    hospital: { exceptionPct: 1.5, relabelPct: 75 },
    multiskill: { bufferMin: 10, changeMin: 2, priority: [...STAFFED] },
    cptLeadMin: 240,
    discrepancies: structuredClone(DEFAULT_DISCREPANCIES),
    replicas: 20,
    layout: null,
    travel: structuredClone(DEFAULT_TRAVEL),
    returns: defaultReturns(d.pkgsPerBox),
  });
}

/** Bodega de referencia con dos turnos y valores de catálogo (la plantilla de Jamaica anterior a la calibración); base de los modelos y de las pruebas del motor. */
export function referenceWarehouse(): Warehouse { return withLayout(referenceBase()); }
function referenceBase(): Warehouse {
  const inbound: InboundTruck[] = [
    { id: uid('i'), name: 'Aduana AM', days: [...MON_SAT] as Days, arrival: '07:30', packages: 2000,
      mix: { boxes: 70, uld: 20, loose: 10 }, pkgsPerBox: 60, pkgsPerUld: 150, volumeVarPct: 10, timeVarMin: 30 },
    { id: uid('i'), name: 'Aduana PM', days: [...MON_SAT] as Days, arrival: '15:00', packages: 1500,
      mix: { boxes: 50, uld: 30, loose: 20 }, pkgsPerBox: 60, pkgsPerUld: 150, volumeVarPct: 15, timeVarMin: 45 },
  ];
  const shifts: Shift[] = [
    { id: uid('t'), name: 'Turno día', days: [...MON_SAT] as Days, start: '06:00', end: '14:00',
      breaks: [{ start: '10:00', minutes: 30 }], productivityPct: 100, costPerHour: 5, night: false, overtimeHours: 0,
      staff: staff({ unload: 1, decon: 2, sort: 3, reverify: 1, branch: 1, load: 1 }) },
    { id: uid('t'), name: 'Turno noche', days: [...MON_SAT] as Days, start: '14:00', end: '22:00',
      breaks: [{ start: '18:00', minutes: 30 }], productivityPct: 95, costPerHour: 5.5, night: true, overtimeHours: 2,
      staff: staff({ unload: 1, decon: 1, sort: 2, reverify: 1, branch: 1, load: 1 }) },
  ];
  return {
    id: uid('w'),
    name: 'Referencia',
    country: 'Jamaica',
    notes: '',
    seed: 1,
    packageProfile: { weightKg: 2, lengthCm: 30, widthCm: 22, heightCm: 12, variationPct: 25 },
    inbound,
    groups: [
      group('Others', 12, true, 'stageout', '14:30', [['Tara', false]]),
      group('Montego Bay Branch', 18, true, 'stageout', '13:00', [['Montego Bay', true], ['Hanover', true], ['Westmoreland', false]]),
      group('Ocho Rios Branch', 15, true, 'stageout', '13:30', [['Ocho Rios', true], ['Trelawny', false], ['St. Mary', true]]),
      group('Mandeville Branch', 15, true, 'stageout', '14:00', [['Mandeville', true], ['Manchester', false], ['St. Elizabeth', true]]),
      group('Kingston Branch', 40, false, 'branch', null, [['Kingston', true], ['Portmore', true], ['Spanish Town', true]]),
    ],
    routes: { count: 10, windows: [
      { id: uid('v'), name: 'Mañana', days: [...MON_SAT] as Days, first: '08:00', everyMin: 10 },
      { id: uid('v'), name: 'Tarde', days: [...MON_SAT] as Days, first: '14:00', everyMin: 10 },
    ] },
    times: structuredClone(DEFAULT_TIMES),
    capacity: {
      basketPkgs: 60, basketLiters: 500, containerPkgs: 150, containerLiters: 1500,
      stageOutSlots: 6, truckM3: 18, truckKg: 3500,
      stations: { sort: 4, reverify: 2, branch: 2 }, doors: 0, forklifts: 0, outDoorMin: 20, inTruckPkgs: 0,
    },
    shifts,
    outboundLoadWindowMin: 30,
    volumePct: 100,
    costs: { overtimeMultiplier: 1.5, relabelUsd: 0.05, fixed: defaultFixedCosts() },
    sorting: { type: 'manual', sorter: structuredClone(DEFAULT_SORTER) },
    hospital: { exceptionPct: 1.5, relabelPct: 75 },
    multiskill: { bufferMin: 10, changeMin: 2, priority: [...STAFFED] },
    cptLeadMin: 240,
    discrepancies: structuredClone(DEFAULT_DISCREPANCIES),
    replicas: 20,
    layout: null,
    travel: structuredClone(DEFAULT_TRAVEL),
    returns: defaultReturns(60),
  };
}

/** Bodega mínima para empezar desde cero. */
export function blankWarehouse(): Warehouse {
  const w = referenceBase();
  w.name = 'Nueva bodega';
  w.country = '';
  w.inbound = [w.inbound[0]];
  w.inbound[0].name = 'Camión 1';
  w.inbound[0].packages = 1000;
  w.outboundLoadWindowMin = 60;
  w.groups = [group('Grupo 1', 100, false, 'stageout', '16:00', [['Servicio 1', true]])];
  return withLayout(w);
}

/** Bodega modelo genérica: todas las funciones activas y sorting con Pick to Light. Valores supuestos editables. */
export function modelWarehouse(): Warehouse {
  const w = referenceBase();
  const truck = (name: string, arrival: string, packages: number, boxes: number, uld: number, loose: number): InboundTruck =>
    ({ id: uid('i'), name, days: [...MON_SAT] as Days, arrival, packages, mix: { boxes, uld, loose }, pkgsPerBox: 50, pkgsPerUld: 160, volumeVarPct: 10, timeVarMin: 30 });
  const two = (g: SortingGroup, second: string): SortingGroup => { g.outbound.push({ id: uid('o'), days: [...MON_SAT] as Days, arrival: second }); return g; };
  return withLayout({
    ...w,
    id: uid('w'), name: 'Bodega Modelo', country: '', notes: 'Plantilla genérica con Pick to Light, hospital, discrepancias, multiskill y costos.',
    packageProfile: { weightKg: 1.8, lengthCm: 28, widthCm: 20, heightCm: 12, variationPct: 25 },
    inbound: [truck('Camión 1', '06:30', 1800, 60, 30, 10), truck('Camión 2', '11:00', 1700, 70, 20, 10), truck('Camión 3', '16:00', 1500, 50, 30, 20)],
    groups: [
      two(group('Norte', 15, true, 'stageout', '13:00', [['Norte 1', true], ['Norte 2', true]]), '21:30'),
      two(group('Sur', 15, true, 'stageout', '13:30', [['Sur 1', true], ['Sur 2', true]]), '22:00'),
      group('Este', 12, true, 'stageout', '14:00', [['Este 1', true], ['Este 2', true]]),
      group('Oeste', 12, true, 'stageout', '14:30', [['Oeste 1', true], ['Oeste 2', true]]),
      group('Centro', 10, true, 'stageout', '15:00', [['Centro', true]]),
      group('Corporativo', 6, false, 'stageout', '16:00', [['Corporativo', true]]),
      group('Ciudad', 30, false, 'branch', null, [['Zona A', true], ['Zona B', true], ['Zona C', true], ['Zona D', true]]),
    ],
    routes: { count: 12, windows: [
      { id: uid('v'), name: 'Mañana', days: [...MON_SAT] as Days, first: '08:00', everyMin: 8 },
      { id: uid('v'), name: 'Tarde', days: [...MON_SAT] as Days, first: '14:00', everyMin: 8 },
    ] },
    capacity: { ...w.capacity, truckM3: 24, truckKg: 5000, stations: { sort: 6, reverify: 3, branch: 3 } },
    shifts: [
      { ...w.shifts[0], id: uid('t'), staff: staff({ unload: 2, decon: 2, sort: 4, hospital: 1, reverify: 2, branch: 2, load: 2 }) },
      { ...w.shifts[1], id: uid('t'), staff: staff({ unload: 2, decon: 1, sort: 3, reverify: 2, branch: 2, load: 2 }) },
    ],
    sorting: { type: 'ptl', sorter: structuredClone(DEFAULT_SORTER) },
    returns: defaultReturns(50),
  });
}

/** Modelo chico: sorting manual con PDA, un camión por día y un solo turno de 08:00 a 16:00. Valores supuestos editables. */
export function manualSmallWarehouse(): Warehouse {
  const w = referenceBase();
  return withLayout({
    ...w,
    id: uid('w'), name: 'Modelo manual chico', country: '', notes: 'Plantilla genérica chica: sorting manual con PDA y un turno.',
    inbound: [{ id: uid('i'), name: 'Camión 1', days: [...MON_SAT] as Days, arrival: '07:00', packages: 900,
      mix: { boxes: 70, uld: 10, loose: 20 }, pkgsPerBox: 50, pkgsPerUld: 150, volumeVarPct: 10, timeVarMin: 30 }],
    groups: [
      group('Norte', 35, false, 'stageout', '14:30', [['Norte', true]]),
      group('Sur', 35, false, 'stageout', '15:00', [['Sur', true]]),
      group('Ciudad', 30, false, 'branch', null, [['Ciudad', true]]),
    ],
    routes: { count: 4, windows: [
      { id: uid('v'), name: 'Mañana', days: [...MON_SAT] as Days, first: '09:00', everyMin: 10 },
      { id: uid('v'), name: 'Tarde', days: [...MON_SAT] as Days, first: '14:00', everyMin: 10 },
    ] },
    capacity: { ...w.capacity, stageOutSlots: 3, stations: { sort: 2, reverify: 1, branch: 1 } },
    shifts: [{ ...w.shifts[0], id: uid('t'), start: '08:00', end: '16:00', breaks: [{ start: '12:00', minutes: 30 }],
      staff: staff({ unload: 1, decon: 1, sort: 1, branch: 1, load: 1 }) }],
    costs: { ...w.costs, fixed: defaultFixedCosts('small') },
    returns: defaultReturns(50),
  });
}

/** Modelo grande con sorter automático de 40 bocas y 4 puntos de inducción, sobre la bodega Modelo con 2,5 veces su volumen. */
export function sorterWarehouse(): Warehouse {
  const m = modelWarehouse();
  m.inbound.forEach(t => { t.packages = Math.round(t.packages * 2.5); });
  const w: Warehouse = {
    ...m,
    id: uid('w'), name: 'Modelo con sorter (40 bocas)', notes: 'Plantilla genérica grande: sorter automático de 40 bocas.',
    sorting: { type: 'sorter', sorter: { ...structuredClone(DEFAULT_SORTER), chutes: 40, inductionPoints: 4, machinePerHour: 6000 } },
    costs: { ...m.costs, fixed: defaultFixedCosts('large') },
    capacity: { ...m.capacity, stageOutSlots: 8, stations: { sort: 4, reverify: 5, branch: 4 } },
    shifts: [
      { ...m.shifts[0], id: uid('t'), staff: staff({ unload: 4, decon: 4, sort: 4, hospital: 1, reverify: 5, branch: 4, load: 4 }) },
      { ...m.shifts[1], id: uid('t'), staff: staff({ unload: 4, decon: 3, sort: 4, hospital: 1, reverify: 5, branch: 4, load: 4 }) },
    ],
  };
  return withLayout(w);
}

/** Pacheco (Argentina), calibrada con los eventos de Tracking desde el arranque del sorter (npm run calibrar -- tools/paises/argentina.json).
    Real: el plano (recuadro verde, 62 × 62 m), el sorter (50 bocas más 2 de rechazo, 7.500 paquetes por hora, inducción automática
    con 10 puestos de volcado), las llegadas, los proveedores (cada uno con su boca y su despacho) y sus salidas, y el perfil del paquete.
    Supuesto hasta tener la operación: el turno, la dotación y los tiempos de catálogo. */
export function pachecoWarehouse(): Warehouse {
  return pachecoFrom(pachecoData as CountryData);
}
/** Arma Pacheco con sus datos calibrados: lo de cualquier país, más el sorter real, un servicio por proveedor, sin rutas ni reverificación y el layout del plano. */
export function pachecoFrom(d: CountryData): Warehouse {
  const c = countryFrom(d);
  const w: Warehouse = {
    ...c,
    name: 'Pacheco', notes: `${d.fuente}. Turno, dotación y tiempos: supuestos de catálogo.`,
    // cada proveedor con su boca y su despacho
    groups: c.groups.map(g => ({ ...g, reverify: false, dest: 'stageout' as const, services: [{ id: uid('s'), name: g.name, confirmed: true, weight: 1 }] })),
    inbound: c.inbound.map(t => ({ ...t, boxesPerPallet: 48 })),
    routes: { count: 0, windows: [] }, // sin rutas: todo sale por camión
    times: { ...c.times, induct: { min: 1.5, mode: 2, max: 2.5 } }, // volcado a la cinta: el singulador separa solo
    // 4 puertas para entrar y salir, 2 autoelevadores; camiones de entrada de 15 a 20 mil paquetes en pallets (unos 26 de 48 cajas de 14)
    capacity: { ...c.capacity, stageOutSlots: 8, truckM3: 60, truckKg: 15000, doors: 4, forklifts: 2, outDoorMin: 20, inTruckPkgs: 17500 },
    sorting: { type: 'sorter', sorter: { inductionPoints: 10, machinePerHour: 7500, chutes: 50, maxKg: 30, maxLengthCm: 50, maxWidthCm: 40, maxHeightCm: 40, noReadPct: 2 } },
    costs: { ...c.costs, fixed: defaultFixedCosts('large') },
    returns: { ...c.returns, postmanPct: 0, branchPct: 0 },
  };
  w.layout = pachecoLayout(w);
  return w;
}
/** Zonas sobre el recuadro verde del plano, en metros (0,0 = esquina de arriba a la izquierda; las 6 puertas, en la pared de abajo). */
function pachecoLayout(w: Warehouse): Layout {
  const H = 62.59, r2 = (x: number) => Math.round(x * 100) / 100;
  const z = (kind: ZoneKind, ref: string, x: number, y: number, ww: number, h: number): Zone => ({ kind, ref, x: r2(x), y: r2(y), w: r2(ww), h: r2(h) });
  const S = z('sort', '', 8.33, 11.4, 43.22, 3); // inducción a la derecha (junto a la desconsolidación), bocas de 10,4 a 45,9 m y rechazo a la izquierda, como en el plano
  const zones: Zone[] = [S,
    z('decon', '', 50.9, 38.5, 3.4, 9.9),   // puestos de volcado sobre la cinta de alimentación
    z('hospital', '', 0.4, 9.4, 4.2, 7),    // junto a las bocas de rechazo
    z('reverify', '', 0.4, 17, 4.2, 2.6),   // nadie reverifica, pero toda bodega tiene la zona
    z('inbound', '', 20.6, 54.4, 13.6, 5), // stage in: detrás de las puertas, con pasillo hasta la pared
    z('returns', '', 0.4, 46, 3, 7),
    z('rt2Door', '', 0.9, H - 0.5, 2.4, 0.5)]; // puerta 1
  // zona de cada proveedor junto a sus bocas (con sus sacas), del lado de la cinta donde tiene más; las bocas, donde las dibuja el 3D
  const ch = assignChutes(w), xr = S.x + S.w - 0.05, { cu0, pitch, cw } = chuteSpan(S.w - 0.1, ch.length, w.sorting.sorter.inductionPoints);
  const at = (i: number): [number, number] => { const u = cu0 + Math.floor(i / 2) * pitch; return [xr - u - cw, xr - u]; };
  w.groups.forEach((g, gi) => {
    const idx = ch.flatMap((k, i) => (k.some(s => s.startsWith(gi + '-')) ? [i] : []));
    const up = idx.filter(i => i % 2 === 0), down = idx.filter(i => i % 2 === 1), side = up.length >= down.length ? up : down;
    const x0 = Math.min(...side.map(i => at(i)[0])), x1 = Math.max(...side.map(i => at(i)[1]));
    zones.push(z('group', g.id, x0 - 0.05, side === up ? 9.6 : 14.4, x1 - x0 + 0.1, 1.8));
  });
  // un carril de Stage out por proveedor en 3 columnas de 11, los de más volumen a la derecha (debajo de sus bocas);
  // los 33 despachos comparten las puertas 3 a 6: cada carril usa la más cercana a su columna
  const doors = [12.3, 19.4, 27.3, 32.9];
  w.groups.forEach((g, gi) => {
    const col = 2 - Math.floor(gi / 11), row = gi % 11, door = col === 0 ? doors[0] : col === 2 ? doors[3] : doors[1 + (row % 2)];
    zones.push(z('stage', g.id, 6 + col * 13, 38.5 + row * 1.4, 10, 1.15), z('outDoor', g.id, door - 1.2, H - 0.5, 2.4, 0.5));
  });
  // lo fijo del edificio, del plano: las dos columnas del medio y los dos bloques de oficinas junto a las puertas
  const fixtures: Fixture[] = [
    { kind: 'column', x: 15.3, y: 31, w: 0.4, h: 0.4 }, { kind: 'column', x: 30.9, y: 31, w: 0.4, h: 0.4 },
    { kind: 'office', x: 34.7, y: 56, w: 8, h: H - 56 }, { kind: 'office', x: 50.4, y: 55.7, w: 11.75, h: H - 55.7 },
  ];
  return { widthM: 62.17, heightM: H, zones, fixtures };
}
/** Plano real de Pacheco: el recuadro verde en PNG de 1049 × 1056 px (300 dpi de un plano 1:700). */
export const pachecoPlan = (): PlanBackground => ({ kind: 'image', name: 'Plano Pacheco (recuadro verde)', data: pachecoPlano, w: 1049, h: 1056, scale: 0.05927 });

/** Bodega predefinida; `plan` = su plano de fondo, si lo tiene. */
export type WhFactory = (() => Warehouse) & { plan?: () => PlanBackground };

/** Bodegas reales por país y modelos de referencia del selector de inicio. Un país sin bodegas se muestra como «Próximamente». */
export const COUNTRIES: { code: string; name: string; warehouses: WhFactory[] }[] = [
  { code: 'AR', name: 'Argentina', warehouses: [Object.assign(() => pachecoWarehouse(), { plan: pachecoPlan })] },
  { code: 'CO', name: 'Colombia', warehouses: [] },
  { code: 'CR', name: 'Costa Rica', warehouses: [] },
  { code: 'SV', name: 'El Salvador', warehouses: [] },
  { code: 'JM', name: 'Jamaica', warehouses: [jamaicaWarehouse] },
  { code: 'PE', name: 'Perú', warehouses: [] },
  { code: 'DO', name: 'República Dominicana', warehouses: [] },
];
export const MODELS: (() => Warehouse)[] = [modelWarehouse, manualSmallWarehouse, sorterWarehouse];

/** Siempre 3 escenarios: base, +20 % de volumen y otro tipo de sorting. */
export function defaultScenarios(w: Warehouse): Scenario[] {
  const alt: Record<SortingType, [SortingType, string]> = { manual: ['ptl', 'Pick to Light'], ptl: ['sorter', 'Sorter automático'], sorter: ['manual', 'Manual con PDA'] };
  const vol = structuredClone(w); vol.volumePct = Math.round(w.volumePct * 1.2);
  const srt = structuredClone(w); srt.sorting.type = alt[w.sorting.type][0];
  return [
    { id: uid('e'), name: 'Base', warehouse: w },
    { id: uid('e'), name: '+20 % volumen', warehouse: vol },
    { id: uid('e'), name: alt[w.sorting.type][1], warehouse: srt },
  ];
}

export function newProject(w: Warehouse = jamaicaWarehouse(), plan: PlanBackground | null = null): Project {
  const now = new Date().toISOString();
  const scenarios = defaultScenarios(w);
  return { format: 'dtwin', version: 2, name: w.name, createdAt: now, updatedAt: now, warehouse: w, scenarios, activeScenario: scenarios[0].id, plan };
}
