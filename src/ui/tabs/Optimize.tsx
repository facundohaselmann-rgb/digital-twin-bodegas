/* Optimizar dotación y barrido de volumen (pestaña Escenarios). El estado vive en App (useOptimizer) para que una
   búsqueda de varios minutos siga corriendo y conserve su resultado aunque se cambie de pestaña o se edite la bodega. */
import { useState, type Dispatch, type StateUpdater } from 'preact/hooks';
import { cancelBatch, CANCELLED, runBatch } from '../../engine/runner';
import { applyPlan, GOAL, meanKpi, optimize, sweep, type Eval, type Evaluate, type OptResult, type Step, type SweepRow } from '../../engine/optimize';
import type { Kpis } from '../../engine/kpis';
import { normalize } from '../../model/normalize';
import { STAFFED, type Project, type Warehouse } from '../../model/types';
import { nf, t } from '../../i18n';

interface Job<T> { running: boolean; progress: number; step: Step | null; res: T | null; at: string; w: Warehouse | null; name: string; error: string }
const IDLE: Job<never> = { running: false, progress: 0, step: null, res: null, at: '', w: null, name: '', error: '' };

export function useOptimizer() {
  const [opt, setOpt] = useState<Job<OptResult>>(IDLE);
  const [sw, setSw] = useState<Job<SweepRow[]>>(IDLE);
  function start<T>(set: Dispatch<StateUpdater<Job<T>>>, channel: string, p: Project, fn: (w: Warehouse, ev: Evaluate) => Promise<T>): void {
    const w = structuredClone(p.warehouse);
    normalize(w);
    set({ ...IDLE, running: true, at: p.updatedAt, w, name: p.scenarios.find(s => s.id === p.activeScenario)?.name ?? '' });
    const ev: Evaluate = (ws, n) => runBatch(ws, n, x => set(s => ({ ...s, progress: x })), channel);
    fn(w, ev).then(res => set(s => ({ ...s, running: false, res })), (e: Error) => set(s => ({ ...s, running: false, error: e.message === CANCELLED ? '' : String(e) })));
  }
  return {
    opt, sw,
    runOpt: (p: Project) => start(setOpt, 'opt', p, (w, ev) => optimize(w, ev, { onStep: step => setOpt(s => ({ ...s, step, progress: 0 })) })),
    runSweep: (p: Project) => start(setSw, 'sweep', p, (w, ev) => sweep(w, ev, w.replicas)),
    cancelOpt: () => cancelBatch('opt'),
    cancelSweep: () => cancelBatch('sweep'),
  };
}
export type Optimizer = ReturnType<typeof useOptimizer>;

const m = (e: Eval | SweepRow, k: keyof Kpis) => meanKpi(e.runs, k);
const hrs = (min: number) => (Number.isFinite(min) ? nf(min / 60, 1) + ' h' : '—');
const pc = (v: number) => (Number.isFinite(v) ? nf(v * 100, 1) + ' %' : '—');
const Bar = ({ p }: { p: number }) => <div class="pbar"><i style={{ width: `${p * 100}%` }} /></div>;

export function OptimizeCard({ o, project, onAdd }: { o: Optimizer; project: Project; onAdd: (w: Warehouse, name: string) => void }) {
  const { opt } = o, res = opt.res, w = opt.w, stale = !!res && opt.at !== project.updatedAt;
  const active = project.scenarios.find(s => s.id === project.activeScenario)?.name ?? '';
  // si la bodega no cumplía, la optimización suma gente y el "ahorro" es un costo extra
  const save = res ? m(res.base, 'laborCost') - m(res.best, 'laborCost') : 0;
  return (
    <div class="card mb">
      <h2>{t('opt.title')}</h2>
      <div class="sub">{t('opt.sub')}</div>
      <div class="frow">
        {opt.running
          ? <><span>{opt.step?.phase === 'confirm' ? t('opt.confirming') : t('opt.running', { n: opt.step?.step ?? 0, usd: nf(opt.step?.laborCost ?? 0) })}</span>
            <button class="btn" onClick={o.cancelOpt}>{t('opt.cancel')}</button></>
          : <button class="btn pri" disabled={o.sw.running} onClick={() => o.runOpt(project)}>{t('opt.run', { name: active })}</button>}
      </div>
      {opt.running && <Bar p={opt.progress} />}
      {opt.error && <div class="warn">⚠ {opt.error}</div>}
      {res && w && <>
        {stale && <div class="warn mb">⚠ {t('opt.stale')}</div>}
        {res.feasible
          ? <p><span class="badge ok">✓ {t('opt.meets', { m: res.meets, n: res.of })}</span></p>
          : <div class="warn mb">⚠ {t('opt.infeasible')}</div>}
        {res.relaxed.map(r => <div class="warn mb">⚠ {r === 'cpt' ? t('opt.relaxedCpt', { v: pc(res.goal.cptMin) }) : t('opt.relaxedP90', { v: hrs(res.goal.p90MaxMin) })}</div>)}
        <div class="kpigrid">
          <div class="stat"><div class="l">{t('k.laborCost')}</div><div class="v">{nf(m(res.best, 'laborCost'))} USD</div><div class="d">{t('opt.before', { v: nf(m(res.base, 'laborCost')) + ' USD' })}</div></div>
          <div class="stat"><div class="l">{t(save >= 0 ? 'opt.saving' : 'opt.extra')}</div><div class="v">{nf(Math.abs(save))} USD</div><div class="d">{t('opt.perMonth', { v: nf(Math.abs(save) * 52 / 12) })}</div></div>
          <div class="stat"><div class="l">{t('k.cptPct')}</div><div class="v">{pc(m(res.best, 'cptPct'))}</div><div class="d">{t('opt.before', { v: pc(m(res.base, 'cptPct')) })}</div></div>
          <div class="stat"><div class="l">P90</div><div class="v">{hrs(m(res.best, 'timeP90'))}</div><div class="d">{t('opt.before', { v: hrs(m(res.base, 'timeP90')) })}</div></div>
          <div class="stat"><div class="l">{t('k.util')}</div><div class="v">{pc(m(res.best, 'util'))}</div><div class="d">{t('opt.otH', { v: nf(m(res.best, 'otH'), 1) })}</div></div>
        </div>
        <div class="tblwrap"><table>
          <thead><tr><th>{t('opt.proc')}</th>{w.shifts.map(s => <th class="n">{s.name}</th>)}</tr></thead>
          <tbody>
            {STAFFED.map((p, j) => <tr><td>{t('p.' + p)}</td>{w.shifts.map((_, i) => <Cell a={res.base.plan.staff[i][j]} b={res.best.plan.staff[i][j]} />)}</tr>)}
            <tr class="tot"><td><b>{t('opt.people')}</b></td>{w.shifts.map((_, i) => <Cell a={res.base.plan.staff[i].reduce((x, y) => x + y, 0)} b={res.best.plan.staff[i].reduce((x, y) => x + y, 0)} />)}</tr>
            <tr><td>{t('opt.hours')}</td>{w.shifts.map((_, i) => res.best.plan.staff[i].some(v => v > 0)
              ? <Cell a={res.base.plan.hours[i]} b={res.best.plan.hours[i]} unit=" h" />
              : <td class="n"><span class="badge">{t('opt.closed')}</span></td>)}</tr>
          </tbody>
        </table></div>
        <p class="hint">{t('opt.catalog')}</p>
        <button class="btn pri" disabled={stale} onClick={() => onAdd(applyPlan(w, res.best.plan), t('opt.name', { name: opt.name }))}>{t('opt.create')}</button>
      </>}
    </div>
  );
}

function Cell({ a, b, unit = '' }: { a: number; b: number; unit?: string }) {
  return <td class="n">{a === b ? nf(b) + unit : <><span class="hint">{nf(a)} →</span> <b>{nf(b)}{unit}</b></>}</td>;
}

export function SweepCard({ o, project }: { o: Optimizer; project: Project }) {
  const { sw } = o, rows = sw.res, stale = !!rows && sw.at !== project.updatedAt;
  // hasta dónde se cumple: el último volumen antes del primero que falla
  const fail = rows ? rows.findIndex(r => !r.ok) : -1, max = rows ? (fail < 0 ? rows[rows.length - 1] : rows[fail - 1]) : null;
  return (
    <div class="card mb">
      <h2>{t('sw.title')}</h2>
      <div class="sub">{t('sw.sub')}</div>
      <div class="frow">
        {sw.running
          ? <button class="btn" onClick={o.cancelSweep}>{t('opt.cancel')}</button>
          : <button class="btn pri" disabled={o.opt.running} onClick={() => o.runSweep(project)}>{t('sw.run')}</button>}
      </div>
      {sw.running && <Bar p={sw.progress} />}
      {sw.error && <div class="warn">⚠ {sw.error}</div>}
      {rows && <>
        {stale && <div class="warn mb">⚠ {t('opt.stale')}</div>}
        <p><b>{!max ? t('sw.none') : fail < 0 ? t('sw.all') : t('sw.max', { pct: max.pct })}</b></p>
        <div class="tblwrap"><table>
          <thead><tr><th>{t('sw.vol')}</th><th class="n">{t('k.costPerPkg')}</th><th class="n">{t('k.laborCost')}</th><th class="n">{t('k.cptPct')}</th><th class="n">P90</th><th class="n">{t('k.otH')}</th><th class="n">{t('sw.pending')}</th><th class="n">{t('sw.meets')}</th></tr></thead>
          <tbody>{rows.map(r => (
            <tr class={r === max ? 'active' : ''}><td>{r.pct} %</td><td class="n">{nf(m(r, 'costPerPkg'), 3)}</td><td class="n">{nf(m(r, 'laborCost'))}</td><td class="n">{pc(m(r, 'cptPct'))}</td>
              <td class={'n ' + (m(r, 'timeP90') > GOAL.p90MaxMin ? 'ko' : '')}>{hrs(m(r, 'timeP90'))}</td><td class="n">{nf(m(r, 'otH'), 1)}</td><td class={'n ' + (m(r, 'unfinished') > 0 ? 'ko' : '')}>{nf(m(r, 'unfinished'))}</td>
              <td class="n">{r.ok ? '✓' : '✗'} {r.meets}/{r.runs.length}</td></tr>))}</tbody>
        </table></div>
      </>}
    </div>
  );
}
