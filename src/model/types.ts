/* =====================================================================
   Modelo de datos v2 del Digital Twin de bodegas cross-dock.
   Todo lo que define una bodega vive en `Warehouse`; un proyecto
   (archivo .dtwin) contiene una bodega y, más adelante, sus escenarios.
   ===================================================================== */

/** Días de la semana, de lunes (0) a domingo (6). */
export type Days = [boolean, boolean, boolean, boolean, boolean, boolean, boolean];

/** Distribución triangular: mínimo, típico, máximo. */
export interface Tri { min: number; mode: number; max: number }

/** Perfil medio de paquete. */
export interface PackageProfile {
  weightKg: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  /** Variación ± en % aplicada a peso y medidas de cada paquete. */
  variationPct: number;
}

/** Composición de la carga de un camión de entrada, en % de paquetes. */
export interface LoadMix { boxes: number; uld: number; loose: number }

/** Camión de entrada recurrente (programa semanal). */
export interface InboundTruck {
  id: string;
  name: string;
  days: Days;
  arrival: string;          // "HH:MM"
  packages: number;         // paquetes por camión
  mix: LoadMix;             // % cajas / ULD / sueltos
  pkgsPerBox: number;
  pkgsPerUld: number;
  volumeVarPct: number;     // variación ± del volumen
  timeVarMin: number;       // variación ± de la hora de llegada
  /** Cajas por pallet: con autoelevadores, las cajas llegan en pallets (sin valor o 0 = se bajan caja por caja). */
  boxesPerPallet?: number;
  /** % de las semanas en que llega (sin valor = 100): con menos, cada semana simulada se sortea si viene. */
  freqPct?: number;
}

/** Camión de salida recurrente de un grupo de sorting. */
export interface OutboundTruck { id: string; days: Days; arrival: string }

export interface Service { id: string; name: string; confirmed: boolean; weight: number }

export type Destination = 'stageout' | 'branch';

/** Grupo de sorting (provider): una sucursal destino con sus canastos (servicios). */
export interface SortingGroup {
  id: string;
  name: string;
  confirmed: boolean;
  sharePct: number;
  reverify: boolean;
  dest: Destination;
  services: Service[];
  outbound: OutboundTruck[];
  /** Perfil propio de paquete; null = usa el de la bodega. */
  profile: PackageProfile | null;
}

export const PROCESSES = ['unload', 'decon', 'sort', 'hospital', 'reverify', 'branch', 'load', 'returns'] as const;
export type ProcessKey = typeof PROCESSES[number];
/** Procesos con dotación propia. Retornos (RT-1/RT-2) no tiene personal fijo: lo hace quien está ocioso. */
export const STAFFED = PROCESSES.filter(p => p !== 'returns');

export interface ShiftBreak { start: string; minutes: number }

export interface Shift {
  id: string;
  name: string;
  days: Days;               // días en que EMPIEZA el turno
  start: string;
  end: string;              // si end <= start, termina al día siguiente
  breaks: ShiftBreak[];
  productivityPct: number;
  costPerHour: number;      // USD
  /** Turno noche: único que admite horas extra. */
  night: boolean;
  /** Horas extra disponibles al cierre (solo turno noche). 0 = el trabajo queda pendiente. */
  overtimeHours: number;
  staff: Record<ProcessKey, number>;
}

export const TIME_KEYS = [
  'unloadBox', 'unloadUld', 'unloadLoose', 'unloadPallet', 'openBox', 'emptyUld',
  'sort', 'sortPtl', 'induct', 'swap', 'relabel', 'reverify', 'missortFix', 'container', 'branchSort', 'search', 'load', 'handover',
  'dv1', 'custAttend', 'rt1', 'rt2Load',
] as const;
export type TimeKey = typeof TIME_KEYS[number];

export interface Capacity {
  basketPkgs: number;
  basketLiters: number;
  containerPkgs: number;
  containerLiters: number;
  stageOutSlots: number;
  truckM3: number;
  truckKg: number;
  stations: { sort: number; reverify: number; branch: number };
  /** Puertas de camión, para entrar y para salir (0 = sin límite). Cada puerta libre va al camión con menos tiempo hasta su CPT. */
  doors?: number;
  /** Autoelevadores (0 = no hay: las cajas se bajan a mano). Bajan los pallets al stage in y los llevan a la desconsolidación. */
  forklifts?: number;
  /** Minutos que el camión de salida ocupa la puerta: carga lo que hay y se va (con puertas limitadas). */
  outDoorMin?: number;
  /** Paquetes por camión de entrada: un arribo más grande llega en varios camiones, cada uno con su puerta (0 = un camión por arribo). */
  inTruckPkgs?: number;
}

/** Ventana de retiro: todos los carteros pasan uno tras otro desde `first`. */
export interface PickupWindow { id: string; name: string; days: Days; first: string; everyMin: number }

export interface Routes {
  count: number;
  windows: PickupWindow[];
}

export type SortingType = 'manual' | 'ptl' | 'sorter';

export interface Sorter {
  inductionPoints: number;
  machinePerHour: number;
  chutes: number;
  maxKg: number;
  maxLengthCm: number;
  maxWidthCm: number;
  maxHeightCm: number;
  noReadPct: number;
}

/** Categorías estándar de costos fijos de una bodega. */
export const COST_CATEGORIES = ['rent', 'utilities', 'security', 'cleaning', 'equipment', 'it', 'insurance', 'overhead'] as const;
export type CostCategory = typeof COST_CATEGORIES[number];

/** Costo fijo mensual. `sorting` = solo cuenta si la bodega usa ese tipo de sorting ('' = siempre). */
export interface FixedCost { id: string; category: CostCategory; name: string; usdMonth: number; sorting: SortingType | '' }

export interface Costs {
  overtimeMultiplier: number;
  /** USD por etiqueta de reetiquetado en hospital. */
  relabelUsd: number;
  fixed: FixedCost[];
}

export interface Discrepancies {
  /** % de paquetes con WI-2 que no aparecen en el Scan 1 (se reportan solos; no cuentan para volumen ni CPT). */
  customsPct: number;
  /** % de errores de sorting por tipo; se detectan en la reverificación (AV-1) o en el sorting de rutas (LM-1). */
  missortPct: Record<SortingType, number>;
  /** % de lo que llega a LM-1 que falta; se busca y aparece `postmanFoundPct` % de las veces (el resto es siniestro). */
  postmanPct: number;
  postmanFoundPct: number;
}

/* ---------------------------- layout ---------------------------- */
/** Zonas que se dibujan sobre el plano. `group`, `stage` y `outDoor` existen una por grupo (ref = id del grupo). */
export const ZONE_KINDS = ['inbound', 'decon', 'sort', 'hospital', 'reverify', 'group', 'stage', 'outDoor', 'branch', 'exit', 'shelf', 'returns', 'rt2Door'] as const;
export type ZoneKind = typeof ZONE_KINDS[number];
/** Rectángulo en metros; (0,0) es la esquina superior izquierda de la bodega. */
export interface Zone { kind: ZoneKind; ref: string; x: number; y: number; w: number; h: number }
/** Lo fijo del edificio que no es una zona de trabajo (oficinas y columnas): solo se dibuja, no cambia la simulación. */
export interface Fixture { kind: 'office' | 'column'; x: number; y: number; w: number; h: number }
export interface Layout { widthM: number; heightM: number; zones: Zone[]; fixtures?: Fixture[] }

export type TravelMode = 'walk' | 'cart' | 'jack' | 'forklift';
/** Tramos con medio de transporte elegible (el sorting es siempre a pie y los ULD van siempre en transpaleta). */
export const LEGS = ['unload', 'feed', 'baskets', 'containers', 'load', 'hospital'] as const;
export type Leg = typeof LEGS[number];
export interface Travel {
  /** m/s por medio de transporte. */
  speeds: Record<TravelMode, number>;
  /** Segundos para tomar y dejar la carga en cada viaje. */
  handleSec: number;
  modes: Record<Leg, TravelMode>;
}

/** Plano de fondo (compartido por todos los escenarios): imagen (PNG/JPG o PDF ya rasterizado) o trazos de un DXF. */
export interface PlanBackground {
  kind: 'image' | 'dxf';
  name: string;
  /** data URL de la imagen, o atributo `d` de un path SVG para el DXF. */
  data: string;
  /** Tamaño en unidades propias: píxeles de la imagen o unidades del dibujo CAD. */
  w: number; h: number;
  /** Metros por unidad propia. */
  scale: number;
}

/** Retornos: devoluciones de carteros (DV-1 → estantería LM-4), de sucursales y del hospital, clasificados en RT-1 y retirados en RT-2. */
export interface Returns {
  /** % de lo que se lleva cada cartero que vuelve en su próximo retiro. */
  postmanPct: number;
  /** % de lo despachado a cada sucursal que vuelve (en uno de cada dos camiones). */
  branchPct: number;
  /** % de la estantería que retiran los clientes antes de `holdDays` días corridos desde DV-1. */
  pickupPct: number;
  holdDays: number;
  /** % de RT-1 que va a destrucción (el resto, a retorno). Lo destruido en el hospital va siempre a destrucción. */
  destroyPct: number;
  pkgsPerBox: number;
  /** Posiciones de la estantería; 0 = sin límite. Si se supera, se avisa. */
  shelfCapacity: number;
  /** El camión RT-2 pasa una vez por semana (día 0 = lunes) o antes, cuando se juntan `maxBoxes` cajas llenas. */
  rt2: { day: number; time: string; maxBoxes: number };
}

export interface Warehouse {
  id: string;
  name: string;
  country: string;
  notes: string;
  seed: number;
  packageProfile: PackageProfile;
  inbound: InboundTruck[];
  groups: SortingGroup[];
  routes: Routes;
  times: Record<TimeKey, Tri>;
  capacity: Capacity;
  shifts: Shift[];
  outboundLoadWindowMin: number;
  /** Multiplicador de volumen de llegadas (100 = programa tal cual). */
  volumePct: number;
  costs: Costs;
  /** Sorting de entrada (WI-3); el de rutas y la reverificación son siempre manuales con PDA. */
  sorting: { type: SortingType; sorter: Sorter };
  /** % de paquetes con excepción en el Scan 1 y % de esos que se reetiquetan (el resto se destruye). */
  hospital: { exceptionPct: number; relabelPct: number };
  /** Espera sin trabajo antes de ir a ayudar a otro proceso, minutos para cambiar de puesto y orden de ayuda (la carga va primero si hay camión). */
  multiskill: { bufferMin: number; changeMin: number; priority: ProcessKey[] };
  /** Tiempo esperado de procesamiento: el CPT de un paquete es el primero que queda al menos esto después de su WI-2. */
  cptLeadMin: number;
  discrepancies: Discrepancies;
  /** Corridas con distintas semillas para dar cada KPI con su margen de error. */
  replicas: number;
  /** Disposición dibujada; null = sin distancias (proyectos anteriores a la iteración 4). */
  layout: Layout | null;
  travel: Travel;
  returns: Returns;
}

export interface Scenario { id: string; name: string; warehouse: Warehouse }

export interface Project {
  format: 'dtwin';
  version: 2;
  name: string;
  createdAt: string;
  updatedAt: string;
  /** Bodega que se está editando: es la del escenario activo. */
  warehouse: Warehouse;
  scenarios: Scenario[];
  activeScenario: string;
  /** Plano de la bodega real; lo comparten todos los escenarios. */
  plan?: PlanBackground | null;
}

/** Advertencia de validación: clave i18n + parámetros. */
export interface Warning { key: string; params?: Record<string, string | number> }
