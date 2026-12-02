import { describe, expect, it } from 'vitest';
import { containerSize, parseActivity, scanTimes } from '../src/calib/activity';

// formato real de la exportación: propiedades con JSON entre comillas dobles escapadas
const P = (cont: string) => `"""{\\""provider_name\\"":\\""Tara\\"",\\""container_code\\"":\\""${cont}\\"",\\""container_type\\"":\\""Caja\\""}"""`;
const scan = (u: string, pk: string, t: string, cont: string) => `${u};Package ${pk};Escaneo de paquete en contenedor;2026-11-02 ${t};${P(cont)}`;
const CSV = ['﻿Nombre de usuario;Módulo;Acción;Fecha;Propiedades',
  scan('pda one', 'P1', '14:00:00', 'C1'), scan('pda one', 'P2', '14:00:05', 'C1'), scan('pda one', 'P3', '14:00:15', 'C2'),
  scan('pda one', 'P4', '14:10:00', 'C2'), // 9 min 45 s después: pausa, no cuenta
  scan('pda two', 'P5', '14:00:01', 'C1'), scan('pda two', 'P6', '14:00:08', 'C1'),
  'Fulfillment Manager;Container C1;Cierre de Contenedor;2026-11-02 17:00:00;""',
].join('\n');

describe('actividad de usuarios de Tracking', () => {
  const rows = parseActivity(CSV);
  it('lee usuario, acción, segundos y contenedor', () => {
    expect(rows.length).toBe(7);
    expect(rows.map(r => r.act).join()).toBe('WI-3,WI-3,WI-3,WI-3,WI-3,WI-3,WI-4');
    expect(rows[1].s - rows[0].s).toBe(5);
    expect(rows[2]).toMatchObject({ user: 'pda one', code: 'P3', container: 'C2' });
    expect(rows[6]).toMatchObject({ code: 'C1', container: '' });
    expect(() => parseActivity('tracking_number;evento\nx;y')).toThrow();
  });
  it('segundos por paquete entre escaneos seguidos de cada usuario (sin pausas) y paquetes por contenedor', () => {
    expect(scanTimes(rows)).toEqual({ min: 5, mode: 7, max: 10, n: 3 }); // 5 y 10 s (pda one), 7 s (pda two)
    expect(containerSize(rows)).toBe(4); // C1 con 4, C2 con 2
  });
});
