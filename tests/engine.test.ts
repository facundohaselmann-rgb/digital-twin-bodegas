import { describe, expect, it } from 'vitest';
import { Deque, percentile } from '../src/engine/core';
import { nextProcess, simulate } from '../src/engine/simulate';
import { blankWarehouse, jamaicaWarehouse, referenceWarehouse, modelWarehouse, pachecoWarehouse, weekPkgs } from '../src/model/defaults';
import { TIME_KEYS } from '../src/model/types';
import { computeCost, kpis, summarize } from '../src/engine/kpis';
import { normalize } from '../src/model/normalize';
import { WEEK } from '../src/model/time';

const base = () => { const w = referenceWarehouse(); normalize(w); return w; };

describe('puertas y autoelevadores', () => {
  const run = (f: (w: ReturnType<typeof base>) => void) => { const w = base(); f(w); normalize(w); return simulate(w, { seed: 1, log: false }); };
  it('sin puertas ni autoelevadores no hay cuenta de puertas y la corrida es la de siempre', () => {
    const a = run(() => {}), b = run(w => { w.capacity.doors = 0; w.capacity.forklifts = 0; });
    expect(a.docks).toBeNull();
    expect([b.totals.finished, b.exit.time.mean]).toEqual([a.totals.finished, a.exit.time.mean]);
  });
  it('con menos puertas los camiones esperan más en playa, y se procesa todo igual', () => {
    const one = run(w => { w.capacity.doors = 1; }), four = run(w => { w.capacity.doors = 4; });
    expect(one.docks!.doors).toBe(1);
    expect(one.docks!.inWait.max + one.docks!.outWait.max).toBeGreaterThan(four.docks!.inWait.max + four.docks!.outWait.max);
    expect(one.docks!.doorBusyPct).toBeGreaterThan(four.docks!.doorBusyPct);
    expect(one.totals.pkgs).toBe(four.totals.pkgs);
  });
  it('un arribo grande llega en varios camiones, cada uno con su puerta', () => {
    const r = run(w => { w.capacity.doors = 1; w.capacity.inTruckPkgs = 100; });
    expect(r.docks!.inWait.max).toBeGreaterThan(0); // con una sola puerta, los camiones del mismo arribo se esperan
  });
  it('con autoelevadores las cajas llegan en pallets: todo se descarga, y con más autoelevadores, antes', () => {
    // todo en cajas, en pallets de 2: la descarga la hacen solo los autoelevadores
    const pal = (n: number) => run(w => { w.capacity.forklifts = n; w.inbound.forEach(t => { t.mix = { boxes: 100, uld: 0, loose: 0 }; t.boxesPerPallet = 2; }); });
    const one = pal(1), three = pal(3), plain = run(w => w.inbound.forEach(t => { t.mix = { boxes: 100, uld: 0, loose: 0 }; }));
    const unload = (r: typeof one) => r.inbound.reduce((a, t) => a + (t.unloadEnd! - t.arrival), 0) / r.inbound.length;
    expect(one.inbound.every(t => t.unloadEnd != null)).toBe(true);
    expect(unload(one)).toBeGreaterThan(unload(three));
    expect(one.totals.pkgs).toBe(plain.totals.pkgs);
    expect(one.docks!.forklifts).toBe(1);
    expect(one.docks!.forkBusyPct).toBeGreaterThan(three.docks!.forkBusyPct);
  });
  it('lo que se anota para el plano (puertas, playa y autoelevadores) no cambia la corrida', () => {
    const mk = () => { const w = base(); w.capacity.doors = 1; w.capacity.forklifts = 1; w.inbound.forEach(t => { t.boxesPerPallet = 4; }); normalize(w); return w; };
    const a = simulate(mk(), { seed: 1, log: false }), b = simulate(mk(), { seed: 1 });
    expect([b.totals.finished, b.exit.time.mean, b.docks]).toEqual([a.totals.finished, a.exit.time.mean, a.docks]);
    expect(['dk', 'dkE', 'yd', 'fk', 'fkE'].every(k => b.log.some(e => e.e === k))).toBe(true);
  });
});

describe('camiones de salida', () => {
  it('la tabla incluye los últimos: sus paquetes suman todo lo despachado por Stage out', () => {
    for (const f of [modelWarehouse, pachecoWarehouse]) {
      const w = f(); normalize(w);
      const r = simulate(w, { log: false });
      expect(r.totals.unfinished).toBe(0);
      expect(r.outbound.reduce((a, o) => a + o.pkgs, 0)).toBe(r.groups.filter(g => g.dest !== 'branch').reduce((a, g) => a + g.cpt.n, 0));
    }
  });
});

describe('arribos ocasionales', () => {
  it('el volumen esperado por semana cuenta cada camión según su frecuencia', () => {
    const w = base(), all = weekPkgs(w);
    w.inbound.forEach(t => { t.freqPct = 25; });
    expect(weekPkgs(w)).toBeCloseTo(all / 4, 6);
  });
  it('un camión con frecuencia 0 nunca llega; con 50, llega en parte de las semanas simuladas; con 100, como antes', () => {
    const w = base(), n = (ws: typeof w, seed: number) => simulate(ws, { seed, log: false }).inbound.length;
    const all = n(w, 1);
    const w0 = structuredClone(w); w0.inbound[0].freqPct = 0;
    expect(n(w0, 1)).toBe(all - w.inbound[0].days.filter(Boolean).length);
    const w5 = structuredClone(w); w5.inbound[0].freqPct = 50;
    const runs = [1, 2, 3, 4, 5, 6, 7, 8].map(s => n(w5, s));
    expect(Math.min(...runs)).toBeLessThan(all);
    expect(Math.max(...runs)).toBeGreaterThan(all - w.inbound[0].days.filter(Boolean).length);
    expect(simulate(w, { seed: 1, log: false }).totals.pkgs).toBe(simulate(structuredClone(w), { seed: 1, log: false }).totals.pkgs);
  });
});

describe('core', () => {
  it('Deque mantiene orden FIFO y crece', () => {
    const d = new Deque<number>(2);
    for (let i = 0; i < 100; i++) d.push(i);
    d.unshift(-1);
    expect(d.length).toBe(101);
    expect(d.shift()).toBe(-1);
    expect(d.shift()).toBe(0);
    expect([...d].slice(0, 3)).toEqual([1, 2, 3]);
  });
  it('percentil con interpolación', () => {
    expect(percentile([1, 2, 3, 4, 5], 50)).toBe(3);
    expect(percentile([0, 10], 90)).toBeCloseTo(9);
  });
});

describe('simulación semanal — bodega de referencia (dos turnos)', () => {
  const w = base();
  const r = simulate(w);

  it('procesa y despacha todos los paquetes', () => {
    expect(r.totals.pkgs).toBeGreaterThan(15000);
    expect(r.totals.unfinished).toBe(0);
    expect(r.events['WI-2']).toBe(r.totals.pkgs);
    // los destruidos en el hospital no llegan a canasto ni a RC-0
    expect(r.hospital.in).toBeGreaterThan(0);
    const gone = r.hospital.destroyed + r.discrepancies.customs; // destruidos y faltantes de aduana no llegan a RC-0
    expect(r.events['WI-3 + WI-4']).toBe(r.totals.pkgs - gone);
    expect(r.events['RC-0']).toBe(r.totals.pkgs - gone);
  });

  it('los paquetes con reverificación tienen 2 escaneos', () => {
    const rv = r.groups.filter(g => g.reverify);
    rv.forEach(g => expect(g.spp).toBeCloseTo(2, 1));
  });

  it('las horas extra solo ocurren en el turno noche', () => {
    r.shifts.filter(s => !s.night).forEach(s => expect(s.otMin).toBe(0));
  });

  it('el tiempo WI-2 → RC-0 tiene percentiles ordenados', () => {
    expect(r.time.n).toBe(r.events['RC-0']);
    expect(r.time.p90).toBeLessThanOrEqual(r.time.p95);
    expect(r.time.p95).toBeLessThanOrEqual(r.time.p98);
    expect(r.time.mean).toBeGreaterThan(0);
  });

  it('es reproducible con la misma semilla', () => {
    const r2 = simulate(w);
    expect(r2.time.mean).toBe(r.time.mean);
    expect(r2.endT).toBe(r.endT);
  });

  it('un paquete demorado en el hospital no frena los canastos de su camión', () => {
    const w2 = base();
    // pocos paquetes (0,2 %) que tardan 4 h: casi no suman trabajo, solo demora
    w2.times.relabel = { min: 200, mode: 240, max: 300 }; w2.hospital.exceptionPct = 0.2;
    const r2 = simulate(w2);
    expect(r2.hospital.in).toBeGreaterThan(20);
    expect(r2.totals.unfinished).toBe(0); // los que vuelven tarde igual salen
    expect(r2.cpt.pct).toBeGreaterThan(0.98); // antes: ~82 %, los canastos de cada camión esperaban a su último paquete
  });

  it('horas por proceso y turno: suman las del turno y, entre turnos, las de cada proceso', () => {
    r.shifts.forEach(s => expect(Object.values(s.procMin).reduce((a, b) => a + b, 0)).toBeCloseTo(s.busyMin, 6));
    r.processes.forEach(p => expect(r.shifts.reduce((a, s) => a + s.procMin[p.key], 0)).toBeCloseTo(p.busyMin, 6));
    expect(r.shifts.every(s => s.procMin.sort > 0)).toBe(true);
  });

  it('utilización entre 0 y 100 %', () => {
    r.shifts.forEach(s => { expect(s.util).toBeGreaterThanOrEqual(0); expect(s.util).toBeLessThanOrEqual(1.01); });
  });

  it('el CPT se calcula para cada paquete con RC-0', () => {
    expect(r.cpt.n).toBe(r.events['RC-0']);
    expect(r.cpt.onTime + r.cpt.late + r.cpt.noCpt).toBe(r.cpt.n);
    expect(r.cpt.pct).toBeGreaterThan(0);
  });
});

describe('reglas de negocio', () => {
  it('los sueltos reciben WI-2 recién al terminar su descarga', () => {
    const w = base();
    w.inbound = [{ ...w.inbound[0], days: [true, false, false, false, false, false, false], packages: 300, mix: { boxes: 0, uld: 0, loose: 100 }, volumeVarPct: 0, timeVarMin: 0 }];
    const r = simulate(w);
    const rel = r.log.filter(e => e.e === 'lrel');
    const lastUnl = r.log.filter(e => e.e === 'unl').pop()!;
    expect(rel.length).toBe(1);
    expect(rel[0].t).toBe(lastUnl.t);
    expect(r.events['WI-2']).toBe(300);
  });

  it('sin horas extra el trabajo queda pendiente y no se registran HE', () => {
    const w = base();
    w.shifts.forEach(s => (s.overtimeHours = 0));
    const r = simulate(w);
    expect(r.shifts.reduce((a, s) => a + s.otMin, 0)).toBe(0);
    expect(r.totals.unfinished).toBe(0);
  });

  it('sin personal los paquetes no terminan y se advierte', () => {
    const w = base();
    w.shifts.forEach(s => Object.keys(s.staff).forEach(k => ((s.staff as Record<string, number>)[k] = 0)));
    const r = simulate(w);
    expect(r.totals.unfinished).toBeGreaterThan(0);
    expect(r.warnings.some(x => x.key === 'w.unfinished')).toBe(true);
  });

  it('la productividad más baja alarga el trabajo', () => {
    const a = base(), b = base();
    b.shifts.forEach(s => (s.productivityPct = 60));
    const ra = simulate(a, { log: false }), rb = simulate(b, { log: false });
    expect(rb.processes.find(p => p.key === 'sort')!.busyMin).toBeGreaterThan(ra.processes.find(p => p.key === 'sort')!.busyMin);
  });

  it('la utilización se mide por turno, no se reparte', () => {
    const w = base();
    w.shifts[0].staff.sort = 3; w.shifts[1].staff.sort = 10; w.capacity.stations.sort = 20;
    const r = simulate(w, { log: false });
    const u = (night: boolean) => r.shifts.find(s => s.night === night)!.util;
    expect(u(true)).toBeLessThan(u(false)); // 10 personas de noche no pueden estar tan ocupadas como 3 de día
  });

  it('con muchas horas extra nadie trabaja más horas de las pagadas', () => {
    const w = base();
    w.shifts[0].staff.sort = 0; w.shifts[1].staff.sort = 1; w.shifts[1].overtimeHours = 16;
    w.inbound.forEach(i => (i.packages *= 3));
    const r = simulate(w, { log: false });
    // 1 % de margen: la tarea en curso al cierre del turno se termina (antes del arreglo daba 114 %)
    r.shifts.forEach(s => expect(s.busyMin).toBeLessThanOrEqual(s.paidMin * 1.01));
    expect(r.shifts.find(s => s.night)!.otMin).toBeGreaterThan(0);
  });

  it('el peso y volumen del paquete limitan la carga del camión', () => {
    const w = base();
    w.capacity.truckM3 = 1; // camión diminuto: necesita varios viajes
    const r = simulate(w, { log: false });
    r.outbound.forEach(o => expect(o.units === 1 || o.m3 <= 1 + 1e-9).toBe(true));
  });
});

describe('iteración 2', () => {
  it('multiskill: con toda la gente asignada a descarga igual se hace todo, cambiando de puesto', () => {
    const w = base();
    w.shifts.forEach(s => { const n = Object.values(s.staff).reduce((a, b) => a + b, 0); Object.keys(s.staff).forEach(k => ((s.staff as Record<string, number>)[k] = 0)); s.staff.unload = n; });
    const r = simulate(w, { log: false });
    expect(r.totals.unfinished).toBe(0);
    expect(r.shifts.reduce((a, s) => a + s.changes, 0)).toBeGreaterThan(0);
    r.shifts.forEach(s => expect(s.busyMin).toBeLessThanOrEqual(s.paidMin * 1.01));
  });

  it('multiskill: la espera antes de cambiar reduce los cambios de puesto', () => {
    const a = base(), b = base();
    a.multiskill.bufferMin = 0; b.multiskill.bufferMin = 10;
    const ra = simulate(a, { log: false }), rb = simulate(b, { log: false });
    const ch = (r: typeof ra) => r.shifts.reduce((x, s) => x + s.changes, 0);
    expect(ch(rb)).toBeLessThan(ch(ra));
    expect(rb.totals.unfinished).toBe(0);
    rb.shifts.forEach(s => expect(s.busyMin).toBeLessThanOrEqual(s.paidMin * 1.01));
  });

  it('sorter: no supera la capacidad de la máquina', () => {
    const w = base();
    w.sorting.type = 'sorter'; w.sorting.sorter.machinePerHour = 600; w.sorting.sorter.inductionPoints = 8;
    w.shifts.forEach(s => { s.staff.sort = 8; s.productivityPct = 150; }); // la productividad no acelera la máquina
    const r = simulate(w, { log: false });
    expect(r.sorter!.inducted).toBeGreaterThan(0);
    expect(r.sorter!.peakPerHour).toBeLessThanOrEqual(600 * 1.05);
    expect(r.totals.unfinished).toBe(0);
  });

  it('sorter: no mecanizables y bocas compartidas se clasifican a mano', () => {
    const w = base();
    w.sorting.type = 'sorter'; w.sorting.sorter.maxKg = 1.8; w.sorting.sorter.chutes = 5;
    const r = simulate(w, { log: false });
    expect(r.sorter!.nonConveyable).toBeGreaterThan(0);
    expect(r.sorter!.sharedChute).toBeGreaterThan(0);
    expect(r.totals.unfinished).toBe(0);
  });

  it('hospital: ~75 % se reetiqueta y vuelve, el resto se destruye', () => {
    const w = base();
    w.hospital.exceptionPct = 20;
    const r = simulate(w, { log: false });
    expect(r.hospital.in / r.totals.pkgs).toBeCloseTo(0.2, 1);
    expect(r.hospital.relabeled / r.hospital.in).toBeCloseTo(0.75, 1);
    expect(r.hospital.relabeled + r.hospital.destroyed).toBe(r.hospital.in);
    expect(r.events['RC-0'] + r.hospital.destroyed + r.discrepancies.customs).toBe(r.totals.pkgs);
    expect(r.totals.unfinished).toBe(0);
  });

  it('CPT: un paquete que se fue en su camión cumple aunque la carga termine después de la hora de salida', () => {
    const w = base();
    // cada carga empieza al llegar el camión y termina 1 min después de su salida programada
    w.outboundLoadWindowMin = 1; w.times.load = { min: 2, mode: 2, max: 2 };
    w.multiskill.changeMin = 0; w.multiskill.bufferMin = 0;
    w.shifts.forEach(s => (s.staff.load = 10));
    const r = simulate(w, { log: false });
    r.groups.filter(g => g.dest !== 'branch').forEach(g => expect(g.cpt.pct).toBeGreaterThan(0.5)); // antes del arreglo daba ~0 %
  });

  it('multiskill: vuelve a su puesto, la carga va primero y después el orden de ayuda', () => {
    const order = ['unload', 'decon', 'sort', 'hospital', 'reverify', 'branch', 'load'] as const;
    const help = (...ps: string[]) => (p: string) => ps.includes(p);
    expect(nextProcess('unload', 'sort', help('unload', 'load'), help('sort'), order)).toBe('unload'); // vuelve aunque donde está haya trabajo
    expect(nextProcess('unload', 'sort', help('load'), help('sort'), order)).toBe('sort');            // se queda si hay trabajo
    expect(nextProcess('unload', 'sort', help('decon', 'load'), help(), order)).toBe('load');          // camión esperando primero
    expect(nextProcess('unload', 'sort', help('branch', 'decon'), help(), order)).toBe('decon');       // después el orden de ayuda
    expect(nextProcess('unload', 'sort', help(), help(), order)).toBe('sort');                         // nada que hacer: se queda
  });

  it('CPT: con más tiempo esperado de procesamiento, más paquetes a tiempo', () => {
    const a = base(), b = base();
    a.cptLeadMin = 0; b.cptLeadMin = 600;
    const ra = simulate(a, { log: false }), rb = simulate(b, { log: false });
    expect(rb.cpt.pct).toBeGreaterThanOrEqual(ra.cpt.pct);
  });

  it('Branch: el RC-0 ocurre al llenarse el canasto, antes de cerrar el camión', () => {
    const w = base();
    w.capacity.basketPkgs = 10;
    const r = simulate(w);
    const firstClose = r.log.find(e => e.e === 'close')!.t;
    expect(r.log.some(e => e.e === 'brT' && e.t < firstClose)).toBe(true);
  });

  it('carteros: retiran en las dos ventanas del día', () => {
    const r = simulate(base(), { log: false });
    const tue = r.pickups.filter(p => p.day === 1 && p.pkgs > 0).map(p => Math.floor((p.time % 1440) / 60));
    expect(tue.some(h => h < 12)).toBe(true);
    expect(tue.some(h => h >= 14)).toBe(true);
  });
});

describe('iteración 3', () => {
  it('faltantes de aduana: no se procesan ni cuentan como entrantes', () => {
    const w = base(); w.discrepancies.customsPct = 5;
    const r = simulate(w, { log: false });
    expect(r.discrepancies.customs / r.totals.pkgs).toBeCloseTo(0.05, 1);
    expect(r.totals.inbound).toBe(r.totals.pkgs - r.discrepancies.customs);
    expect(r.events['RC-0'] + r.hospital.destroyed + r.discrepancies.customs).toBe(r.totals.pkgs);
    expect(r.totals.unfinished).toBe(0);
  });

  it('errores de sorting: se corrigen en AV-1 o LM-1 y suman tiempo', () => {
    const a = base(), b = base();
    a.discrepancies.missortPct.manual = 0; b.discrepancies.missortPct.manual = 10;
    const ra = simulate(a, { log: false }), rb = simulate(b, { log: false });
    expect(rb.discrepancies.missortFixed / rb.events['WI-3 + WI-4']).toBeCloseTo(0.1, 1);
    expect(rb.discrepancies.missortUndetected).toBe(0); // en Jamaica todos los grupos pasan por AV-1 o LM-1
    const rv = (r: typeof ra) => r.processes.find(p => p.key === 'reverify')!.busyMin;
    expect(rv(rb)).toBeGreaterThan(rv(ra));
  });

  it('faltantes de cartero: ~50 % aparece y el resto es siniestro', () => {
    const w = base(); w.discrepancies.postmanPct = 10;
    const r = simulate(w, { log: false });
    const branch = r.groups.filter(g => g.dest === 'branch').reduce((x, g) => x + g.pkgs, 0);
    expect(r.discrepancies.postman / branch).toBeCloseTo(0.1, 1);
    expect(r.discrepancies.postmanFound / r.discrepancies.postman).toBeCloseTo(0.5, 1);
    expect(r.discrepancies.postmanFound + r.discrepancies.losses).toBe(r.discrepancies.postman);
    expect(r.totals.unfinished).toBe(0);
  });

  it('costo: el total es la suma de sus partes y se reparte sobre los entrantes', () => {
    const w = base();
    const r = simulate(w, { log: false }), c = computeCost(r, w);
    expect(c.total).toBeCloseTo(c.labor + c.overtime + c.fixedTotal + c.supplies, 6);
    expect(c.perPkg * r.totals.inbound).toBeCloseTo(c.total, 6);
    // con sorting manual no cuentan los costos del sorter ni del Pick to Light
    const expected = w.costs.fixed.filter(f => !f.sorting).reduce((x, f) => x + f.usdMonth, 0) * 12 / 52;
    expect(c.fixedTotal).toBeCloseTo(expected, 6);
  });

  it('corridas múltiples: el margen se achica con más corridas', () => {
    const w = base();
    const runs = Array.from({ length: 20 }, (_, k) => kpis(simulate(w, { seed: 1 + k, log: false }), w).timeMean);
    const s5 = summarize(runs.slice(0, 5)), s20 = summarize(runs);
    expect(s20.ci).toBeLessThan(s5.ci);
    expect(summarize([0, 1]).ci).toBeCloseTo(6.353, 3); // con 2 corridas, t = 12,706 (no la aproximación)
    expect(s20.mean).toBeGreaterThanOrEqual(s20.min);
    expect(s20.mean).toBeLessThanOrEqual(s20.max);
  });

  it('bodega Modelo (Pick to Light) es válida y se procesa completa', () => {
    const w = modelWarehouse();
    expect(normalize(w).filter(x => x.key !== 'w.staffGtStations')).toEqual([]);
    expect(w.sorting.type).toBe('ptl');
    const r = simulate(w, { log: false });
    expect(r.totals.pkgs).toBeGreaterThan(25000);
    expect(r.totals.unfinished).toBe(0);
  });
});

describe('escala', () => {
  it('30.000 paquetes por día (≈180.000 por semana) en pocos segundos', () => {
    const w = base();
    w.shifts.forEach(s => { Object.keys(s.staff).forEach(k => ((s.staff as Record<string, number>)[k] *= 9)); });
    w.capacity.stations = { sort: 60, reverify: 30, branch: 30 };
    w.capacity.truckM3 = 400; w.capacity.truckKg = 80000;
    const t0 = performance.now();
    const r = simulate(w, { volume: 30000 / 3500, log: false });
    const ms = performance.now() - t0;
    expect(r.totals.pkgs).toBeGreaterThan(150000);
    expect(r.endT).toBeLessThan(2 * WEEK);
    expect(ms).toBeLessThan(15000);
  });
});

describe('paquetes sin terminar', () => {
  it('cuentan fuera de CPT y con su espera en el P90 (sin turno noche quedan miles pendientes)', () => {
    const w = referenceWarehouse();
    Object.keys(w.shifts[1].staff).forEach(p => { w.shifts[1].staff[p as keyof typeof w.shifts[1]['staff']] = 0; });
    normalize(w);
    const r = simulate(w, { log: false });
    expect(r.totals.unfinished).toBeGreaterThan(1000);
    expect(r.cpt.n).toBe(r.totals.inbound - r.hospital.destroyed); // todos los paquetes cuentan, terminados o no
    expect(r.time.n).toBe(r.cpt.n);
    expect(r.cpt.pct).toBeLessThan(0.9);
    expect(r.time.p90).toBeGreaterThan(24 * 60);
  });
});

describe('CPT de Branch', () => {
  it('un paquete de Branch que llega a RC-0 después de su retiro cuenta tarde', () => {
    // sin tiempo esperado de procesamiento, el CPT es el primer retiro de las 08:00: lo del camión de las 07:30 no llega
    const w = referenceWarehouse(); w.cptLeadMin = 0; normalize(w);
    const r = simulate(w, { log: false }), br = r.groups.find(g => g.dest === 'branch')!;
    expect(br.cpt.late).toBeGreaterThan(0);
    expect(br.cpt.pct).toBeLessThan(1);
  });
});

describe('horas extra para cargar el camión', () => {
  // un solo turno de 06 a 14 h y un camión que llega a las 15 h: sin horas extra nadie lo carga; con horas extra, se quedan a cargarlo
  const run = (ot: number) => {
    const w = referenceWarehouse();
    w.shifts[1].days = [false, false, false, false, false, false, false];
    w.shifts[0].overtimeHours = ot;
    w.groups.filter(g => g.dest === 'stageout').forEach(g => g.outbound.forEach(o => (o.arrival = '15:00')));
    normalize(w);
    return simulate(w, { log: false });
  };
  it('sin horas extra, el camión de después de hora se va vacío; con horas extra, sale cargado', () => {
    expect(run(0).outbound.filter(o => o.day < 6).every(o => o.units === 0)).toBe(true);
    const r = run(3);
    expect(r.outbound.filter(o => o.day < 6).some(o => o.units > 0)).toBe(true);
    expect(r.shifts[0].otMin).toBeGreaterThan(0);
  });
  it('un camión que se va sin cargar no deja carga fantasma: nadie cambia de puesto para cargar lo que volvió a Stage out', () => {
    // el lunes llega una caja; el camión de salida pasa todos los días a las 5, antes del turno, así que nadie lo carga
    const w = blankWarehouse();
    w.inbound = [{ ...w.inbound[0], days: [true, false, false, false, false, false, false], arrival: '06:00', packages: 10, mix: { boxes: 100, uld: 0, loose: 0 }, pkgsPerBox: 10, volumeVarPct: 0, timeVarMin: 0 }];
    w.groups[0].reverify = false;
    w.groups[0].outbound = [{ ...w.groups[0].outbound[0], days: [true, true, true, true, true, true, true], arrival: '05:00' }];
    w.outboundLoadWindowMin = 30;
    w.shifts = [{ ...w.shifts[0], days: [true, true, true, true, true, true, true], start: '06:00', end: '14:00', breaks: [], overtimeHours: 0 }];
    w.shifts[0].staff = { ...w.shifts[0].staff, unload: 1, decon: 1, sort: 1, hospital: 0, reverify: 0, branch: 0, load: 0, returns: 0 };
    w.returns.branchPct = 0; w.hospital.exceptionPct = 0; w.discrepancies.customsPct = 0;
    TIME_KEYS.forEach(k => { w.times[k].mode = w.times[k].max = w.times[k].min; });
    normalize(w);
    const r = simulate(w, { log: false });
    expect(r.outbound.every(o => o.units === 0)).toBe(true);
    expect(r.shifts[0].changes).toBe(0); // antes: cada mañana alguien iba a carga por una tarea ya cancelada
  });
});

describe('Jamaica calibrada con Tracking', () => {
  const w = jamaicaWarehouse(); normalize(w);
  const r = simulate(w, { log: false });
  it('un turno de 8 a 18 h de lunes a viernes con horas extra, y los grupos de los datos', () => {
    expect(w.shifts.map(s => [s.start, s.end, s.days.filter(Boolean).length, s.overtimeHours])).toEqual([['08:00', '18:00', 5, 4]]);
    expect(w.groups.map(g => g.name)).toEqual(['Kingston Branch', 'Montego Bay Branch', 'Mandeville Branch', 'Tara', 'Ocho Rios Branch', 'Shipeast Couriers']);
    expect(w.routes.windows.map(v => [v.name, v.first])).toEqual([['Mañana', '08:30']]); // los carteros salen a las 8:30
    expect(w.times.branchSort).toEqual(w.times.sort); // LM-1 al ritmo del WI-3
  });
  it('despacha todo, con horas extra, y el CPT de salida queda entre los reales (promedio de 5 semillas)', () => {
    expect(r.totals.unfinished).toBe(0);
    expect(r.shifts[0].otMin).toBeGreaterThan(0);
    // varía mucho entre semanas (como en la realidad: 92 % en calibración, 43 % en la semana del 23/11)
    const cpt = [1, 2, 3, 4, 5].reduce((a, k) => a + simulate(w, { seed: k, log: false }).exit.cptPct / 5, 0);
    expect(cpt).toBeGreaterThan(0.6);
    expect(cpt).toBeLessThan(0.95);
  });
});
