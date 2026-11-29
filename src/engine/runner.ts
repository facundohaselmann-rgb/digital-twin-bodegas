/* Ejecuta simulaciones en un Web Worker (no bloquea la pantalla). Si el
   navegador no permite crear el worker, corre en el hilo principal. */
import SimWorker from './worker?worker&inline';
import { simulate, type SimOptions, type SimResult } from './simulate';
import { kpis, type Kpis } from './kpis';
import type { Warehouse } from '../model/types';

type Pending = { resolve: (v: { r: SimResult; ms: number }) => void; reject: (e: Error) => void };
let worker: Worker | null = null;
let workerFailed = false;
let seq = 0;
const pending = new Map<number, Pending>();

function getWorker(): Worker | null {
  if (workerFailed) return null;
  if (worker) return worker;
  try {
    worker = new SimWorker();
    worker.onmessage = (e: MessageEvent<{ id: number; r?: SimResult; ms?: number; error?: string }>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.error || !e.data.r) p.reject(new Error(e.data.error ?? 'error'));
      else p.resolve({ r: e.data.r, ms: e.data.ms ?? 0 });
    };
    worker.onerror = () => { workerFailed = true; worker = null; pending.forEach(p => p.reject(new Error('worker'))); pending.clear(); };
    return worker;
  } catch {
    workerFailed = true;
    return null;
  }
}

export function runSimulation(w: Warehouse, opt: SimOptions = {}): Promise<{ r: SimResult; ms: number; inWorker: boolean }> {
  const wk = getWorker();
  const direct = () => { const t0 = performance.now(); const r = simulate(w, opt); return { r, ms: performance.now() - t0, inWorker: false }; };
  if (!wk) return Promise.resolve().then(direct);
  const id = ++seq;
  return new Promise<{ r: SimResult; ms: number }>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    wk.postMessage({ id, w, opt });
  }).then(x => ({ ...x, inWorker: true }), () => direct());
}

/* Corridas múltiples repartidas entre varios workers (uno por núcleo, menos uno para la pantalla).
   Cada canal se cancela por separado: una llamada nueva en el mismo canal cancela la anterior (el usuario
   cambió algo); la optimización usa su propio canal para que editar la bodega no la corte. */
export const CANCELLED = 'cancelled';
const cancels = new Map<string, () => void>();
export const cancelBatch = (channel: string): void => cancels.get(channel)?.();
export function runBatch(ws: Warehouse[], n: number, onProgress?: (p: number) => void, channel = 'main'): Promise<Kpis[][]> {
  cancelBatch(channel);
  const direct = () => ws.map(w => Array.from({ length: n }, (_, k) => kpis(simulate(w, { seed: w.seed + k, log: false }), w)));
  if (workerFailed) return Promise.resolve().then(direct);
  const jobs = ws.flatMap((_, i) => Array.from({ length: n }, (_, k) => [i, k] as [number, number]));
  if (!jobs.length) return Promise.resolve(ws.map(() => []));
  const nw = Math.max(1, Math.min(jobs.length, (navigator.hardwareConcurrency || 2) - 1));
  return new Promise<Kpis[][]>((resolve, reject) => {
    const out = ws.map(() => new Array<Kpis>(n)), wks: Worker[] = [];
    let done = 0, alive = true;
    const stop = (): void => { alive = false; wks.forEach(x => x.terminate()); if (cancels.get(channel) === cancel) cancels.delete(channel); };
    const cancel = (): void => { stop(); reject(new Error(CANCELLED)); };
    cancels.set(channel, cancel);
    try { for (let i = 0; i < nw; i++) wks.push(new SimWorker()); } catch { stop(); resolve(direct()); return; }
    wks.forEach((wk, wi) => {
      wk.onmessage = (e: MessageEvent<{ i?: number; k?: number; kp?: Kpis; error?: string }>) => {
        if (!alive) return;
        if (e.data.error || !e.data.kp) { stop(); reject(new Error(e.data.error ?? 'error')); return; }
        out[e.data.i!][e.data.k!] = e.data.kp;
        onProgress?.(++done / jobs.length);
        if (done === jobs.length) { stop(); resolve(out); }
      };
      wk.onerror = () => { if (alive) { stop(); reject(new Error('worker')); } };
      wk.postMessage({ kind: 'jobs', ws, jobs: jobs.filter((_, j) => j % nw === wi) });
    });
  });
}
