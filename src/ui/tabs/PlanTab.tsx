import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { SimResult, Sample } from '../../engine/simulate';
import { PROCESSES, type PlanBackground, type Project, type Warehouse } from '../../model/types';
import { LayoutEditor } from './LayoutEditor';
import { ChutePanel, ZonePanel } from './ZonePanel';
import type { Kpis } from '../../engine/kpis';
import { GOAL } from '../../engine/optimize';
import type { KpiSummaries } from './ScenariosTab';
import type { Section } from './ConfigTab';
import { DAY, fmtHM, hm } from '../../model/time';
import { buildPlan, FxLayer, Player, renderPlan, type Geo, type PlayState } from '../../plan/plan';
import { View3D, webglOk, type Cam, type Flags } from '../../plan/plan3d';
import { nf, t } from '../../i18n';

const SPEEDS = [5, 15, 60, 180];

function nearestSample(s: Sample[], tt: number): Sample | null {
  if (!s.length || tt < s[0].t) return null;
  let lo = 0, hi = s.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (s[m].t <= tt) lo = m; else hi = m - 1; }
  return s[lo];
}

/** Interruptor que se recuerda entre sesiones (indicadores abiertos, panel de avance). */
function useFlag(key: string): [boolean, () => void] {
  const [on, setOn] = useState(() => { try { return localStorage.getItem(key) === '1'; } catch { return false; } });
  return [on, () => { setOn(!on); try { localStorage.setItem(key, on ? '0' : '1'); } catch { /* ignorar */ } }];
}

function activeShifts(w: Warehouse, tt: number): string[] {
  const out: string[] = [];
  w.shifts.forEach(s => {
    const st = hm(s.start)!, en = hm(s.end)!, len = en > st ? en - st : en + DAY - st;
    for (let d = Math.floor(tt / DAY) - 1; d <= Math.floor(tt / DAY); d++) {
      if (d < 0 || !s.days[d % 7]) continue;
      const a = d * DAY + st;
      if (tt >= a && tt < a + len) { out.push(s.name); return; }
    }
  });
  return out;
}

interface Props {
  w: Warehouse; r: SimResult; k: Kpis; prevK: Kpis | null; rep: KpiSummaries | null; plan: PlanBackground | null;
  onProject: (fn: (p: Project) => void) => void; say: (m: string) => void; edit: boolean; setEdit: (v: boolean) => void; onGoConfig: (s: Section) => void;
}

export function PlanTab(props: Props) {
  return props.edit ? <LayoutEditor plan={props.plan} onProject={props.onProject} say={props.say} onClose={() => props.setEdit(false)} /> : <PlanView {...props} />;
}

/** Barra única del plano: indicadores como fichas (CPT y P90 en verde o naranja según la meta) y, a la derecha, la reproducción.
    Al tocar las fichas se abre el detalle con el cambio frente a la corrida anterior (el impacto del último ajuste). */
function KpiBar({ k, prevK, rep, children }: { k: Kpis; prevK: Kpis | null; rep: KpiSummaries | null; children: ComponentChildren }) {
  const [open, toggle] = useFlag('dtw-kpis');
  const meets = (ok: boolean, v: number) => (Number.isFinite(v) ? (ok ? 'good' : 'bad') : '');
  const items: { key: keyof Kpis; label: string; val: string; sub: string; scale: number; unit: string; dec: number; better: -1 | 0 | 1; chip: string; chipVal?: string; tone?: string }[] = [
    { key: 'costPerPkg', label: t('k.costPerPkg'), chip: t('chip.cost'), val: nf(k.costPerPkg, 3) + ' USD', sub: rep ? t('kpi.ci', { ci: nf(rep.costPerPkg.ci, 3) }) : t('kpi.oneRun'), scale: 1, unit: ' USD', dec: 3, better: -1 },
    { key: 'cptPct', label: t('k.cptPct'), chip: t('k.cptPct'), tone: meets(k.cptPct >= GOAL.cptMin, k.cptPct), val: nf(k.cptPct * 100, 1) + ' %', sub: t('kpi.cptSub'), scale: 100, unit: ' pp', dec: 1, better: 1 },
    { key: 'timeMean', label: t('kpi.time'), chip: 'P90', chipVal: nf(k.timeP90 / 60, 1) + ' h', tone: meets(k.timeP90 <= GOAL.p90MaxMin, k.timeP90), val: nf(k.timeMean / 60, 1) + ' h', sub: 'P90 ' + nf(k.timeP90 / 60, 1) + ' h', scale: 1 / 60, unit: ' h', dec: 1, better: -1 },
    { key: 'util', label: t('k.util'), chip: t('k.util'), val: nf(k.util * 100, 1) + ' %', sub: t('kpi.utilSub'), scale: 100, unit: ' pp', dec: 1, better: 0 },
    { key: 'otH', label: t('k.otH'), chip: t('k.otH'), val: nf(k.otH, 1) + ' h', sub: t('kpi.otSub'), scale: 1, unit: ' h', dec: 1, better: -1 },
  ];
  const delta = (it: typeof items[number]) => {
    if (!prevK || !Number.isFinite(prevK[it.key]) || !Number.isFinite(k[it.key])) return null;
    const d = (k[it.key] - prevK[it.key]) * it.scale;
    if (Math.abs(d) < 0.5 * Math.pow(10, -it.dec)) return { txt: t('kpi.same'), cls: '' };
    const cls = it.better === 0 ? '' : Math.sign(d) === it.better ? 'up' : 'down';
    return { txt: (d > 0 ? '▲ +' : '▼ −') + nf(Math.abs(d), it.dec) + it.unit, cls };
  };
  return (
    <div class="planbar">
      <div class="pb-row">
        <button class={'chips' + (open ? ' open' : '')} aria-expanded={open} aria-controls="kpigrid" title={t('kpi.more')} onClick={toggle}>
          {items.map(it => <span class={'chip ' + (it.tone ?? '')}>{it.chip} <b>{it.chipVal ?? it.val}</b>{it.tone && <span class="sr">{t(it.tone === 'good' ? 'chip.ok' : 'chip.ko')}</span>}</span>)}
          <span class="chev" aria-hidden="true">▾</span>
        </button>
        {children}
      </div>
      {open && <div class="kpigrid" id="kpigrid">
        {items.map(it => { const d = delta(it); return (
          <div class="stat"><div class="l">{it.label}</div><div class="v">{it.val}</div><div class="d">{it.sub}</div>
            {d && <div class={'delta ' + d.cls}>{d.txt} <span class="hint">{t('kpi.vsPrev')}</span></div>}</div>); })}
      </div>}
    </div>
  );
}

/** Desde este volumen (paquetes por semana) los paquetes que se mueven del 3D arrancan apagados; se prenden a mano. */
const BIG_PKGS = 50000;

function PlanView({ w, r, k, prevK, rep, plan, setEdit, onGoConfig }: Props) {
  const onEdit = () => setEdit(true);
  const [zone, setZone] = useState<string | null>(null);
  const [side, setSide] = useState<'left' | 'right'>('right');
  const [live, toggleLive] = useFlag('dtw-live');
  const [leader, setLeader] = useState<{ d: string; x: number; y: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const floatRef = useRef<HTMLDivElement>(null);
  const ref = useRef<{ G: Geo; P: Player; fx: FxLayer; raf: number; last: number } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(15);
  const [view, setView] = useState<{ t: number; S: PlayState } | null>(null);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  /* vista 3D: se elige en cada visita (el plano abre en 2D) y usa el mismo reproductor */
  const [mode, setMode] = useState<'2d' | '3d'>('2d');
  const [cam, setCam] = useState<Cam>('general');
  const big = r.totals.pkgs > BIG_PKGS;
  const [flags, setFlags] = useState<Flags>({ walls: true, labels: true, people: true, packages: !big });
  const [every, setEvery] = useState(1); // paquetes que viajan en 3D: todos o 1 de cada N
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const hostRef = useRef<HTMLDivElement>(null);
  const v3 = useRef<View3D | null>(null);
  const gl = useRef<boolean | null>(null);
  if (gl.current == null) gl.current = webglOk();

  const start = Math.max(0, Math.min(...w.shifts.filter(s => s.days.some(Boolean)).map(s => hm(s.start) ?? 0), ...w.inbound.map(i => hm(i.arrival) ?? 0)) - 30);

  const draw = (now?: number) => {
    const c = ref.current;
    if (!c) return;
    const s = nearestSample(r.samples, c.P.t);
    if (modeRef.current === '3d' && v3.current) { v3.current.update(c.P.S, c.P.t, w, r, s, now); return; }
    renderPlan(c.G, c.P.S, c.P.t, w, r, s);
    if (now != null) c.fx.step(now);
  };
  const publish = () => { const c = ref.current; if (c) setView({ t: c.P.t, S: { ...c.P.S } }); };

  useEffect(() => {
    if (!svgRef.current) return;
    if (ref.current) { cancelAnimationFrame(ref.current.raf); ref.current.fx.clear(); }
    const G = buildPlan(svgRef.current, w, plan);
    const P = new Player(w, r);
    ref.current = { G, P, fx: new FxLayer(G), raf: 0, last: 0 };
    P.seek(start);
    setPlaying(false);
    draw();
    publish();
    return () => { if (ref.current) cancelAnimationFrame(ref.current.raf); };
  }, [r, plan]);
  /* el 3D se arma al elegirlo y se libera al volver al 2D o al cambiar la bodega */
  useEffect(() => {
    if (mode !== '3d' || !hostRef.current) { draw(); return; }
    const v = new View3D(hostRef.current, w, plan, z => { setSide('right'); setZone(z); });
    v3.current = v;
    (Object.keys(flags) as (keyof Flags)[]).forEach(k => v.set(k, flags[k]));
    v.setCamera(cam); v.select(zone); v.setEvery(every);
    draw();
    return () => { v.dispose(); v3.current = null; };
  }, [mode, r, plan]);
  useEffect(() => { v3.current?.select(zone); }, [zone]);
  // otra bodega: vuelve al valor por defecto según su volumen (los cambios de la misma bodega respetan lo elegido)
  useEffect(() => { setFlags(f => ({ ...f, packages: !big })); v3.current?.set('packages', !big); }, [w.id]);
  /* zona elegida: se resalta en el plano y se abre su panel */
  useEffect(() => {
    svgRef.current?.querySelectorAll('.zhit.sel').forEach(e => e.classList.remove('sel'));
    if (zone) svgRef.current?.querySelector(`.zhit[data-zone="${CSS.escape(zone)}"]`)?.classList.add('sel');
  }, [zone, r, plan]);
  /* línea guía del panel a la zona, en escalones; se rehace si cambia el tamaño */
  useEffect(() => {
    const st = stageRef.current;
    if (!zone || !st || mode === '3d') { setLeader(null); return; }
    const calc = () => {
      const z = svgRef.current?.querySelector(`.zhit[data-zone="${CSS.escape(zone)}"]`), p = floatRef.current;
      if (!z || !p) return setLeader(null);
      const S = st.getBoundingClientRect(), Z = z.getBoundingClientRect(), P = p.getBoundingClientRect();
      const right = side === 'right', x1 = (right ? P.left : P.right) - S.left, x2 = (right ? Z.right : Z.left) - S.left;
      // recta si la mitad de la zona cae a la altura del panel; si no, baja pegada al panel
      const y2 = Z.top + Z.height / 2 - S.top, y1 = Math.min(Math.max(y2, P.top - S.top + 26), P.bottom - S.top - 26);
      // si el panel tapa el borde de la zona no hay por dónde pasar la línea
      if (right ? x2 > x1 - 12 : x2 < x1 + 12) return setLeader(null);
      const mx = x1 + (right ? -12 : 12);
      setLeader({ d: `M${x1} ${y1}H${mx}V${y2}H${x2}`, x: x2, y: y2 });
    };
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(st);
    return () => ro.disconnect();
  }, [zone, side, r, plan, mode]);
  /* el panel se abre del lado contrario a la zona para no taparla */
  const pick = (e: MouseEvent) => {
    const z = (e.target as Element).closest('[data-zone]'), st = stageRef.current;
    if (z && st) { const Z = z.getBoundingClientRect(), S = st.getBoundingClientRect(); setSide(Z.left + Z.width / 2 > S.left + S.width / 2 ? 'left' : 'right'); }
    setZone(z ? z.getAttribute('data-zone') : null);
  };

  const pause = () => { const c = ref.current; if (c) cancelAnimationFrame(c.raf); setPlaying(false); publish(); };
  const play = () => {
    const c = ref.current;
    if (!c) return;
    if (c.P.t >= c.P.end) { c.P.seek(start); c.fx.clear(); v3.current?.clearFx(); }
    setPlaying(true);
    c.last = performance.now();
    let lastPub = 0;
    const loop = (now: number) => {
      const dt = Math.min(100, now - c.last);
      c.last = now;
      let tt = c.P.t + (dt / 1000) * speedRef.current;
      if (tt >= c.P.end) { tt = c.P.end; c.P.advance(tt); draw(now); pause(); return; }
      c.P.advance(tt, modeRef.current === '3d' && v3.current ? v3.current.fx : c.fx.handler);
      draw(now);
      if (now - lastPub > 150) { publish(); lastPub = now; }
      c.raf = requestAnimationFrame(loop);
    };
    c.raf = requestAnimationFrame(loop);
  };
  const seek = (tt: number) => { const c = ref.current; if (!c) return; cancelAnimationFrame(c.raf); setPlaying(false); c.fx.clear(); v3.current?.clearFx(); c.P.seek(tt); draw(); publish(); };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,select,textarea')) return;
      if (e.code === 'Space') { e.preventDefault(); playing ? pause() : play(); }
      if (e.code === 'Escape') setZone(null);
    };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  });

  const tt = view?.t ?? start, S = view?.S;
  const shiftsNow = activeShifts(w, tt);
  const smp = nearestSample(r.samples, tt);
  const anyDuty = smp ? PROCESSES.some(p => smp.duty[p] > 0) : false;
  const phase = shiftsNow.length ? 'work' : anyDuty ? 'ot' : 'off';
  const end = ref.current?.P.end ?? 7 * DAY;
  const totU = r.totals.boxes + r.totals.ulds + r.totals.loose;
  const totRv = r.groups.filter(g => g.reverify).reduce((a, g) => a + g.pkgs, 0);
  const totBr = r.groups.filter(g => g.dest === 'branch').reduce((a, g) => a + g.pkgs, 0);
  const row = (l: string, a: number, b: number) => (
    <><div class="kv"><span>{l}</span><b>{nf(a)} / {nf(b)}</b></div><div class="pbar"><i style={{ width: `${b ? Math.min(100, (a / b) * 100) : 0}%` }} /></div></>
  );
  const dayLabel = (x: number) => `${t('d' + (Math.floor(x / DAY) % 7))}${x >= 7 * DAY ? ' (' + t('nextWeek') + ')' : ''} ${fmtHM(x)}`;

  return (
    <>
    <KpiBar k={k} prevK={prevK} rep={rep}>
      <div class="pb-play">
        <button class="btn pri" onClick={() => (playing ? pause() : play())}>{playing ? t('plan.pause') : t('plan.play')}</button>
        <button class="btn" title={t('plan.reset')} aria-label={t('plan.reset')} onClick={() => seek(start)}>⟲</button>
        <div class="pb-time">
          <span class="clock">{dayLabel(tt)}</span>
          <span class={'phase ' + (phase === 'work' ? 'work' : phase === 'ot' ? 'ot' : '')}>{phase === 'work' ? shiftsNow.join(' + ') : t('phase.' + phase)}</span>
        </div>
        <div class="track">
          <input type="range" class="slider" min={0} max={end} step={1} value={tt} aria-label={t('plan.time')} onInput={e => seek(+e.currentTarget.value)} />
          <div class="ticks">{[0, 1, 2, 3, 4, 5, 6].map(d =>
            <button class={Math.floor(tt / DAY) === d ? 'on' : ''} style={{ left: `${(d * DAY / end) * 100}%`, width: `${(DAY / end) * 100}%` }} onClick={() => seek(d * DAY + start % DAY)}>{t('d' + d)}</button>)}</div>
        </div>
        <select value={speed} aria-label={t('plan.speedL')} onChange={e => setSpeed(+e.currentTarget.value)}>{SPEEDS.map(s => <option value={s}>{t('plan.speed', { n: s })}</option>)}</select>
        <button class="btn" onClick={() => seek(end)}>{t('plan.end')}</button>
        <button class="btn" onClick={() => { pause(); onEdit(); }}>{t('ed.open')}</button>
      </div>
    </KpiBar>
    <div class="stage" ref={stageRef}>
      <div class="viewbar">
        <div class="seg" role="group" aria-label={t('plan.viewL')}>
          <button class={mode === '2d' ? 'on' : ''} aria-pressed={mode === '2d'} onClick={() => setMode('2d')}>{t('plan.v2d')}</button>
          <button class={mode === '3d' ? 'on' : ''} aria-pressed={mode === '3d'} disabled={!gl.current} title={gl.current ? undefined : t('plan.no3d')} onClick={() => setMode('3d')}>{t('plan.v3d')}</button>
        </div>
        {mode === '3d' && <>
          <span class="sep" aria-hidden="true" /><span class="lbl">{t('plan.cam')}</span>
          {(['general', 'sort', 'stage', 'branch'] as Cam[]).map(c => (
            <button class={'btn sm' + (cam === c ? ' on' : '')} aria-pressed={cam === c} onClick={() => { setCam(c); v3.current?.setCamera(c); }}>{t('plan.cam' + c[0].toUpperCase() + c.slice(1))}</button>))}
          <span class="sep" aria-hidden="true" />
          {(['walls', 'labels', 'people', 'packages'] as (keyof Flags)[]).map(k => (
            <label class="tog" title={k === 'packages' && big ? t('plan.movingBig', { n: nf(BIG_PKGS) }) : undefined}><input type="checkbox" checked={flags[k]} onChange={e => { const on = e.currentTarget.checked; setFlags({ ...flags, [k]: on }); v3.current?.set(k, on); }} />{t(k === 'packages' ? 'plan.moving' : 'plan.' + k)}</label>))}
          <select class="every" value={every} disabled={!flags.packages} aria-label={t('plan.moving')} onChange={e => { const n = +e.currentTarget.value; setEvery(n); v3.current?.setEvery(n); }}>
            {[1, 2, 3, 4].map(n => <option value={n}>{n === 1 ? t('plan.everyAll') : t('plan.everyN', { n })}</option>)}
          </select>
          <button class="btn sm" onClick={() => { const v = v3.current; if (!v) return; const a = document.createElement('a'); a.href = v.png(); a.download = `${w.name} 3D ${dayLabel(tt).replace(':', '.')}.png`; a.click(); }}>{t('plan.png')}</button>
        </>}
      </div>
      <div class="planwrap" style={mode === '3d' ? { display: 'none' } : undefined}><svg ref={svgRef} id="plan" xmlns="http://www.w3.org/2000/svg" onClick={pick} /></div>
      {mode === '3d' && <div class="plan3d" ref={hostRef} />}
      {zone && <>
        <div class={'float ' + side} ref={floatRef}>{zone.startsWith('chute:') ? <ChutePanel n={+zone.slice(6)} w={w} r={r} onClose={() => setZone(null)} onGoConfig={onGoConfig} /> : <ZonePanel zone={zone} w={w} r={r} onClose={() => setZone(null)} onGoConfig={onGoConfig} />}</div>
        {leader && <svg class="leader" aria-hidden="true"><path d={leader.d} /><circle cx={leader.x} cy={leader.y} r="4" /></svg>}
      </>}
      {!zone && <button class={'btn sm livebtn' + (live ? ' on' : '')} aria-expanded={live} onClick={toggleLive}>{t('live.toggle')}</button>}
      {!zone && live && <div class="float right live">
        <div class="card">
          <h2>{t('live.title')}</h2>
          {S && <>
            {row(t('live.trucks'), S.trucks, r.inbound.length)}
            {row(t('live.unloaded'), S.unl, totU)}
            {row(t('live.sorted'), S.sorted, r.totals.pkgs)}
            {totRv > 0 && row(t('live.rv'), S.rv, totRv)}
            {totBr > 0 && row(t('live.br'), S.br, totBr)}
            {row(t('live.rc0'), S.rc0, r.totals.pkgs)}
            {totBr > 0 && row(t('live.picked'), S.picked, totBr)}
            {r.hospital.in > 0 && row(t('live.hospital'), S.hosR + S.hosD, r.hospital.in)}
          </>}
        </div>
        <div class="card">
          <h2>{t('live.workers')}</h2>
          <div class="sub">{t('live.workersSub')}</div>
          {smp && (() => { const on = PROCESSES.reduce((a, p) => a + smp.duty[p], 0), busy = PROCESSES.reduce((a, p) => a + smp.busy[p], 0);
            return <div class="idle"><span>{t('live.idle')}</span><span><b>{on - busy}</b> {t('live.idleOf', { n: on })}</span></div>; })()}
          {S && PROCESSES.map(p => (
            <div class="role"><div class="top"><span>{t('p.' + p)}</span><b>{smp?.busy[p] ?? 0} / {smp?.duty[p] ?? 0}</b></div>
              <div class="pbar"><i style={{ width: `${smp?.duty[p] ? (smp.busy[p] / smp.duty[p]) * 100 : 0}%` }} /></div></div>
          ))}
        </div>
      </div>}
    </div>
    <div class="legend">
      <div class="row">
        <span class="lh">{t('plan.legendPkg')}</span>
        <span><i style={{ background: 'var(--orange)' }} />{t('plan.legendRv')}</span>
        <span><i style={{ background: 'var(--green)' }} />{t('plan.legendDir')}</span>
        <span><i style={{ background: '#c9a26b' }} />{t('plan.legendBox')}</span>
        <span><i style={{ background: '#7b8086' }} />{t('plan.ulds')}</span>
        <span><i style={{ border: '1.5px dashed var(--muted)' }} />{t('plan.legendClosed')}</span>
      </div>
      <div class="row">
        <span class="lh">{t('plan.legendStaff')}</span>
        <span><svg width="36" height="15" viewBox="0 0 36 15" aria-hidden="true"><rect width="36" height="15" rx="7.5" fill="var(--shady)" /><circle cx="8.2" cy="5" r="2.3" fill="#fff" /><path d="M4.5 12.6v-1a3.7 3.7 0 0 1 7.4 0v1z" fill="#fff" /><text x="14.6" y="11" font-size="9.5" font-weight="700" fill="#fff">3/4</text></svg>{t('plan.legendBadge')}</span>
        <span class="hint">{mode === '3d' ? t('plan.hint3d') : t('plan.clickZone')}</span>
      </div>
    </div>
    </>
  );
}
