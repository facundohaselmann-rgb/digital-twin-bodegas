/// <reference lib="webworker" />
import { simulate, type SimOptions } from './simulate';
import { kpis } from './kpis';
import type { Warehouse } from '../model/types';

type Msg = { id: number; kind?: 'run'; w: Warehouse; opt: SimOptions } | { id?: undefined; kind: 'jobs'; ws: Warehouse[]; jobs: [number, number][] };
const post = (m: unknown) => (self as unknown as Worker).postMessage(m);

self.onmessage = (e: MessageEvent<Msg>) => {
  const m = e.data;
  try {
    if (m.kind === 'jobs') {
      // corridas múltiples: [bodega, k] = bodega i con la semilla seed + k, sin registro de animación
      for (const [i, k] of m.jobs) { const w = m.ws[i]; post({ i, k, kp: kpis(simulate(w, { seed: w.seed + k, log: false }), w) }); }
      return;
    }
    const t0 = performance.now();
    const r = simulate(m.w, m.opt);
    post({ id: m.id, r, ms: performance.now() - t0 });
  } catch (err) {
    post({ id: m.id, error: String(err) });
  }
};
