import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { arriboProgram, arribos, awbArrivals, boxMix, departures, departureSlots, groupData, groupMatcher, inboundProgram, packages, parseTime, parseTracking, realKpis, weekday, type TrackRow } from '../src/calib/tracking';
import { countryFrom, type CountryData } from '../src/model/defaults';
import jamaica from '../src/model/jamaica.json';

// lunes 2 y 9 de noviembre de 2026: un AWB por lunes; 3 paquetes por semana del grupo A, que salen juntos a las 18:00
const H = 'tracking_number;evento;fecha_hora;usuario;provider;provider_service;awb;cn35;container_box_code;manifest_code;peso_kg;largo_cm;ancho_cm;alto_cm';
const pk = (id: string, d: number, prov: string, svc: string, awb: string, cn: string, kg: string, w2: string | null, w3: string, rc0: string | null) => [
  w2 && `${id};WI-2;${d}/11/2026 ${w2};U0000;${prov};${svc};${awb};${cn};;;${kg};30;20;10`,
  `${id};WI-3;${d}/11/2026 ${w3};U0000;${prov};${svc};${awb};${cn};;;${kg};30;20;10`,
  rc0 && `${id};RC-0;${d}/11/2026 ${rc0};U0000;${prov};${svc};${awb};;;;;;;`,
].filter(Boolean).join('\n');
const CSV = [H,
  pk('P1', 2, 'A', 'Ruta 1', 'AWB1', 'C1', '1.0', '12:00', '13:00', '18:00'),
  pk('P2', 2, 'A', 'Ruta 1', 'AWB1', 'C1', '2.0', null, '13:10', '18:00'),
  pk('P3', 2, 'A', 'Ruta 2', 'AWB1', '', '3.0', '15:00', '13:20', '18:00'), // WI-2 después del WI-3: se ignora
  pk('P4', 9, 'A', 'Ruta 1', 'AWB2', 'C2', '1.0', null, '14:00', '18:00'),
  pk('P5', 9, 'A', 'Ruta 1', 'AWB2', 'C2', '1.0', null, '14:10', '18:00'),
  pk('P6', 9, 'A', 'Ruta 2', 'AWB2', 'C2', '1.0', null, '18:30', null), // sin RC-0 (quedó en la bodega)
].join('\n');

describe('CSV de eventos de Tracking', () => {
  const rows = parseTracking(CSV), ps = packages(rows), from = parseTime('02/11/2026 00:00'), gOf = () => 'A';
  it('lee el formato de Tracking (punto y coma, fecha dd/mm/aaaa)', () => {
    expect(rows.length).toBe(13);
    expect(weekday(parseTime('02/11/2026 10:00'))).toBe(0); // lunes
    expect(parseTime('2026-11-02 10:00')).toBe(parseTime('02/11/2026 10:00'));
    expect(ps.length).toBe(6);
    expect(ps.find(p => p.row.pk === 'P3')!.w2).toBeUndefined();
  });
  it('llegada del AWB: su primer escaneo (WI-2 o WI-3) menos 2 h', () => {
    const a = awbArrivals(ps, 120);
    expect(a.get('AWB1')).toBe(parseTime('02/11/2026 10:00'));
    expect(a.get('AWB2')).toBe(parseTime('09/11/2026 12:00'));
  });
  it('programa de llegadas, salidas, grupos, cajas e indicadores reales', () => {
    const a = awbArrivals(ps, 120);
    const prog = inboundProgram(ps, a, from, 2);
    expect(prog).toEqual([{ name: 'Lun 1', day: 0, arrival: 11 * 60, packages: 3, volumeVarPct: 0, timeVarMin: 85 }]); // 10:00 y 12:00
    const deps = departures(ps, gOf, 2);
    expect(deps.get('A')!.length).toBe(2);
    expect(departureSlots(deps.get('A')!, from, 2)).toEqual([{ days: [true, false, false, false, false, false, false], time: 18 * 60 }]);
    const g = groupData(ps, gOf, 1)[0];
    expect(g.sharePct).toBe(100);
    expect(g.services).toEqual([{ name: 'Ruta 1', weight: 66.7 }, { name: 'Ruta 2', weight: 33.3 }]); // % del grupo
    expect(g.profile!.weightKg).toBe(1.5);
    expect(boxMix(ps)).toEqual({ boxesPct: 83, pkgsPerBox: 3 }); // 5 de 6 en cajas, 2 cajas (C1 con 2, C2 con 3)
    const k = realKpis(ps, a, deps, gOf, 2, 240);
    expect(k.pkgsPerWeek).toBe(3);
    expect(k.rc0ByDay[0]).toBe(3); // 5 despachados en 2 lunes = 2,5 → 3
    expect(k.timeMean).toBe(7.2 * 60); // 3 paquetes de 10 a 18 h y 2 de 12 a 18 h
    expect(k.cptPct).toBe(1);
    expect(k.sortAfter18Pct).toBeCloseTo(1 / 6);
    const late = realKpis(ps, a, deps, gOf, 2, 240, p => p.rc0! + 60); // salida real 1 h después del RC-0 (retiro del cartero)
    expect(late.timeMean).toBeCloseTo(8.2 * 60);
    expect(late.cptPct).toBe(0);
  });
});

describe('arribos por camión (WI-3 de varias semanas)', () => {
  // dos lunes: a las 10:00 llegan 2 AWB juntos (el segundo se empieza a escanear 1 h después) y a las 20:00 otro; un escaneo suelto adelantado a las 08:00;
  // se escanean 2 paquetes por minuto
  const line = (id: string, d: number, hm: string, awb: string) => `${id};${d}/11/2026 ${hm};${awb}`, mm = (i: number) => String(Math.floor(i / 2)).padStart(2, '0');
  const rows: string[] = ['tracking_number;fecha_hora_wi3;awb'];
  for (const [d, wk] of [[2, 'a'], [9, 'b']] as const) {
    for (let i = 0; i < 30; i++) rows.push(line(`${wk}1-${i}`, d, `10:${mm(i)}`, `A1${wk}`), line(`${wk}2-${i}`, d, `11:${mm(i)}`, `A2${wk}`));
    if (wk === 'a') for (let i = 0; i < 40; i++) rows.push(line(`${wk}3-${i}`, d, `20:${mm(i)}`, `A3${wk}`));
  }
  rows.push(line('suelto', 2, '08:00', 'A1a'));
  const ps = packages(parseTracking(rows.join('\n')));
  it('lee la exportación con solo el WI-3 (paquete, fecha_hora_wi3, awb)', () => {
    expect(ps.length).toBe(161);
    expect(ps.every(p => p.row.ev === 'WI-3')).toBe(true);
  });
  it('agrupa los AWB que se escanean juntos y toma el arranque del escaneo (no el escaneo suelto) menos el margen', () => {
    const a = arribos(ps, { margenMin: 30, separacionMin: 180 });
    expect(a.map(x => [x.t, x.n, x.awbs.length])).toEqual([
      [parseTime('02/11/2026 09:30'), 61, 2], [parseTime('02/11/2026 19:30'), 40, 1], [parseTime('09/11/2026 09:30'), 60, 2]]);
  });
  it('programa semanal: hora típica, paquetes del día y en qué % de las semanas llega; los arribos chicos quedan fuera', () => {
    const prog = arriboProgram(arribos(ps, { margenMin: 30, separacionMin: 180 }), [2, 2, 2, 2, 2, 2, 2], 180, 50);
    expect(prog.map(p => [p.name, p.arrival, p.packages, p.freqPct])).toEqual([['Lun 1', 9 * 60 + 30, 61, 100]]); // el de 40 paquetes no llega al mínimo
    const all = arriboProgram(arribos(ps, { margenMin: 30, separacionMin: 180 }), [2, 2, 2, 2, 2, 2, 2], 180, 0);
    expect(all.map(p => [p.name, p.freqPct])).toEqual([['Lun 1', 100], ['Lun 2', 50]]); // el de las 20:00 llegó 1 de los 2 lunes
  });
});

describe('calibración por país', () => {
  const cfg = JSON.parse(readFileSync('tools/paises/jamaica.json', 'utf8'));
  const row = (provider: string, service: string) => ({ provider, service } as TrackRow);
  it('las reglas del archivo de Jamaica arman sus grupos como antes (gana la primera que coincide)', () => {
    const g = groupMatcher(cfg.grupos);
    expect(g(row("Jadeke's Rentals", 'ST. ANN - ROUTE 13'))).toBe('Ocho Rios Branch');
    expect(g(row("Jadeke's Rentals", 'Trelawny - Route 15'))).toBe('Montego Bay Branch');
    expect(g(row('Montego Bay - Jadeke´s Rental', 'Montego Bay Route 10'))).toBe('Montego Bay Branch');
    expect(g(row("Jadeke's Rentals", 'Kingston North East - Route 6'))).toBe('Kingston Branch');
    expect(g(row('E-Parcel Quick', 'St Catherine Generic - Route xx'))).toBe('Kingston Branch');
    expect(g(row('Isacar Deliveries', 'Manchester - Route 11'))).toBe('Mandeville Branch');
    expect(g(row('Agente Independiente 3', 'Distribution'))).toBe('Tara');
    expect(g(row('Tara', 'Distribution'))).toBe('Tara');
    expect(g(row('Otro proveedor', 'Otro servicio'))).toBeNull();
    expect(cfg.carteros.grupo).toBe('Kingston Branch');
    expect([...cfg.calibracion, ...cfg.validacion].every((d: string) => Number.isFinite(parseTime(d + ' 00:00')))).toBe(true);
  });
  it('Argentina: cada corte de la grilla de CPT cae en un grupo, y las salidas de Pacheco son esos cortes (el camión llega 1 h antes)', () => {
    const ar = JSON.parse(readFileSync('tools/paises/argentina.json', 'utf8')), g = groupMatcher(ar.grupos);
    expect(ar.cpt.length).toBe(51);
    expect(ar.cpt.filter((c: { proveedor: string }) => !g(row(c.proveedor, '')))).toEqual([]);
    const pac = JSON.parse(readFileSync('src/model/pacheco.json', 'utf8')), caba = pac.groups.find((x: { name: string }) => x.name === 'Sucursal CABA');
    expect(caba.outbound).toEqual([{ days: [true, true, true, true, true, true, false], arrival: '03:00' }, { days: [false, false, true, true, false, false, false], arrival: '11:00' }]);
  });
  it('un país nuevo se arma solo con sus datos: nombre, sorting, estaciones y turno', () => {
    const d = structuredClone(jamaica) as CountryData;
    d.pais = 'Argentina'; d.operacion.sorting = 'sorter'; d.operacion.estaciones.sort = 6;
    d.operacion.turno = { ...d.operacion.turno, inicio: '06:00', fin: '14:00', pausa: undefined, personas: { unload: 2, sort: 5 } };
    const w = countryFrom(d);
    expect([w.name, w.country, w.sorting.type, w.capacity.stations.sort]).toEqual(['Argentina', 'Argentina', 'sorter', 6]);
    expect([w.shifts[0].start, w.shifts[0].end, w.shifts[0].breaks.length, w.shifts[0].staff.sort, w.shifts[0].staff.unload]).toEqual(['06:00', '14:00', 0, 5, 2]);
  });
  it('el camión de salida cierra a la ventana de carga de la calibración: su corte es el de la grilla', () => {
    const d = structuredClone(jamaica) as CountryData;
    expect(countryFrom(d).outboundLoadWindowMin).toBe(60);
    d.ventanaDeCargaMin = 45; // llega 45 min antes del corte: MAT lo cierra 45 min después de que llega
    expect(countryFrom(d).outboundLoadWindowMin).toBe(45);
    for (const p of ['jamaica', 'argentina']) { // el archivo de datos tiene la misma ventana que el del país
      const cfg = JSON.parse(readFileSync(`tools/paises/${p}.json`, 'utf8')), data = JSON.parse(readFileSync(cfg.salida, 'utf8'));
      expect(data.ventanaDeCargaMin).toBe(cfg.ventanaDeCargaMin);
    }
  });
});
