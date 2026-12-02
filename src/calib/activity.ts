/* Actividad de usuarios de Tracking (CSV): quién escaneó qué y cuándo, al segundo.
   Columnas: Nombre de usuario; Módulo (Package <tracking> o Container <código>); Acción; Fecha (aaaa-mm-dd hh:mm:ss); Propiedades (JSON).
   De acá salen el tiempo real del escaneo WI-3 por paquete y los paquetes por contenedor. */
import type { Tri } from '../model/types';

export interface ActRow { user: string; act: 'WI-3' | 'WI-4' | 'RC-0' | ''; code: string; s: number; container: string }

const ACTS: Record<string, ActRow['act']> = { 'escaneo de paquete en contenedor': 'WI-3', 'cierre de contenedor': 'WI-4', 'manifiesto de contenedor': 'RC-0' };

/** Fecha "aaaa-mm-dd hh:mm:ss" → segundos desde 1970 (sin zona, como en el CSV de eventos); NaN si no se entiende. */
const parseSec = (x: string): number => {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(x.trim());
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000 : NaN;
};

export function parseActivity(text: string): ActRow[] {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
  if (!/^nombre de usuario;/i.test(lines[0] ?? '')) throw new Error('no es la exportación de actividad de usuarios de Tracking');
  const out: ActRow[] = [];
  for (const line of lines.slice(1)) {
    // las propiedades son la última columna y traen JSON: se corta solo en los primeros 4 separadores
    const c: string[] = [];
    let rest = line;
    for (let k = 0; k < 4; k++) { const i = rest.indexOf(';'); if (i < 0) break; c.push(rest.slice(0, i)); rest = rest.slice(i + 1); }
    if (c.length < 4) continue;
    const s = parseSec(c[3]);
    if (!Number.isFinite(s)) continue;
    out.push({ user: c[0].trim(), act: ACTS[c[2].trim().toLowerCase()] ?? '', code: c[1].trim().split(' ').pop() ?? '', s,
      container: /container_code[\\"]*:[\\"]*([\w-]+)/.exec(rest)?.[1] ?? '' });
  }
  return out;
}

const pct = (xs: number[], p: number): number => xs[Math.min(xs.length - 1, Math.floor(xs.length * p))];

/** Segundos por paquete del WI-3: huecos entre escaneos seguidos de un mismo usuario (hasta `maxGapSec`; más es una pausa).
    mín = P10, típico = mediana, máx = P90, de todos los usuarios juntos. */
export function scanTimes(rows: ActRow[], maxGapSec = 60): Tri & { n: number } {
  const by = new Map<string, number[]>();
  rows.forEach(r => { if (r.act === 'WI-3') (by.get(r.user) ?? by.set(r.user, []).get(r.user)!).push(r.s); });
  const gaps: number[] = [];
  by.forEach(ts => { ts.sort((a, b) => a - b); for (let i = 1; i < ts.length; i++) { const g = ts[i] - ts[i - 1]; if (g <= maxGapSec) gaps.push(g); } });
  gaps.sort((a, b) => a - b);
  if (!gaps.length) throw new Error('sin escaneos WI-3 seguidos en la actividad');
  return { min: pct(gaps, 0.1), mode: pct(gaps, 0.5), max: pct(gaps, 0.9), n: gaps.length };
}

/** Mediana de paquetes por contenedor (los WI-3 de cada código de contenedor). */
export function containerSize(rows: ActRow[]): number {
  const n = new Map<string, number>();
  rows.forEach(r => { if (r.act === 'WI-3' && r.container) n.set(r.container, (n.get(r.container) ?? 0) + 1); });
  const xs = [...n.values()].sort((a, b) => a - b);
  return xs.length ? pct(xs, 0.5) : NaN;
}
