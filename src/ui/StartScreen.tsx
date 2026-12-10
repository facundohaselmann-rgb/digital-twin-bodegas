/* Pantalla de inicio: elegir una bodega real de un país, un modelo de referencia o una bodega en blanco.
   Siempre crea un proyecto nuevo: las bodegas predefinidas no se modifican. */
import { useMemo, useState } from 'preact/hooks';
import { blankWarehouse, COUNTRIES, MODELS, type WhFactory } from '../model/defaults';
import type { PlanBackground, Warehouse } from '../model/types';
import { nf, t } from '../i18n';
import logoWhite from '../assets/mailamericas-logo-white.svg';
import ar from '../assets/flags/ar.svg';
import co from '../assets/flags/co.svg';
import cr from '../assets/flags/cr.svg';
import sv from '../assets/flags/sv.svg';
import jm from '../assets/flags/jm.svg';
import pe from '../assets/flags/pe.svg';
import dom from '../assets/flags/do.svg';

/** Banderas de flag-icons (MIT, ver assets/flags/LICENSE-flag-icons). */
const FLAGS: Record<string, string> = { AR: ar, CO: co, CR: cr, SV: sv, JM: jm, PE: pe, DO: dom };
/** Para buscar sin importar mayúsculas ni tildes: «peru» encuentra «Perú». */
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
type Step = 'home' | 'countries' | 'country' | 'models';

interface Props {
  /** Proyecto abierto que se puede retomar (null si no hay ninguno). */
  current: { name: string; dirty: boolean } | null;
  onPick: (w: Warehouse, plan?: PlanBackground) => void; onContinue: () => void; onOpen: () => void;
}

export function StartScreen({ current, onPick, onContinue, onOpen }: Props) {
  const [step, setStep] = useState<Step>('home');
  const [code, setCode] = useState('');
  const [q, setQ] = useState('');
  const found = COUNTRIES.filter(c => plain(c.name).includes(plain(q.trim())));
  const country = COUNTRIES.find(c => c.code === code);
  const at = step === 'home' ? 1 : step === 'country' ? 3 : 2;
  const back = (to: Step, label: string) => <button class="st-back" onClick={() => setStep(to)}>← {label}</button>;

  return (
    <div class="start" role="dialog" aria-modal="true" aria-label={t('st.title')}>
      <header class="st-head">
        <div class="st-brand">
          <svg aria-hidden="true" viewBox="0 0 120 120"><rect x="34" y="6" width="80" height="80" rx="10" fill="none" stroke="#76bd1d" stroke-width="12" /><rect x="6" y="34" width="80" height="80" rx="10" fill="#ffffff" /></svg>
          <b>MAT</b><small>{t('app.sub')}</small>
        </div>
        <img src={logoWhite} alt="MailAmericas" />
      </header>
      <main class="st-main">
        <ol class="st-steps" aria-label={t('st.steps')}>
          {[t('st.step1'), step === 'models' ? t('st.step2m') : t('st.step2'), t('st.step3')].map((l, i) =>
            <li class={i + 1 < at ? 'done' : i + 1 === at ? 'on' : ''} aria-current={i + 1 === at ? 'step' : undefined}><span>{i + 1}</span>{l}</li>)}
        </ol>

        {step === 'home' && <>
          <h1>{t('st.title')}</h1>
          <p class="st-lead">{t('st.lead')}</p>
          <div class="st-cards">
            <button class="st-card" onClick={() => setStep('countries')}>
              <span class="st-flags">{COUNTRIES.map(c => <img src={FLAGS[c.code]} alt="" />)}</span>
              <b>{t('st.country')}</b><span>{t('st.countryTxt')}</span><em>{t('st.countryGo')} →</em>
            </button>
            <button class="st-card" onClick={() => setStep('models')}>
              <svg class="st-ico" viewBox="0 0 62 62" fill="none" stroke="#272726" stroke-width="3" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="54" height="42" rx="6" /><line x1="4" y1="24" x2="58" y2="24" /><line x1="24" y1="24" x2="24" y2="52" /><rect x="32" y="32" width="18" height="12" rx="2" stroke="#76bd1d" /></svg>
              <b>{t('st.model')}</b><span>{t('st.modelTxt')}</span><em>{t('st.modelGo')} →</em>
            </button>
            <button class="st-card" onClick={() => onPick(blankWarehouse())}>
              <svg class="st-ico" viewBox="0 0 62 62" fill="none" stroke="#272726" stroke-width="3" stroke-linecap="round" aria-hidden="true"><rect x="4" y="4" width="54" height="54" rx="8" stroke-dasharray="6 5" /><line x1="31" y1="19" x2="31" y2="43" /><line x1="19" y1="31" x2="43" y2="31" /></svg>
              <b>{t('st.blank')}</b><span>{t('st.blankTxt')}</span><em>{t('st.blankGo')} →</em>
            </button>
          </div>
          {current
            ? <div class="st-resume">
                <div><b>{t('st.resume', { name: current.name })}</b><small>{current.dirty ? t('file.unsaved') : t('file.saved')}</small></div>
                <div class="frow"><button class="btn" onClick={onContinue}>{t('st.continue')}</button><button class="st-link" onClick={onOpen}>{t('st.open')}</button></div>
              </div>
            : <button class="st-link" style={{ alignSelf: 'flex-start' }} onClick={onOpen}>{t('st.open')}</button>}
        </>}

        {step === 'countries' && <>
          {back('home', t('st.back'))}
          <div class="st-titlebar">
            <div><h1>{t('st.pickCountry')}</h1><p class="st-lead">{t('st.pickCountryTxt')}</p></div>
            <label class="fld st-search"><span>{t('st.search')}</span><input type="search" value={q} onInput={e => setQ(e.currentTarget.value)} /></label>
          </div>
          <div class="st-countries">
            {found.map(c => c.warehouses.length
              ? <button class="st-country" onClick={() => { setCode(c.code); setStep('country'); }}>
                  <img src={FLAGS[c.code]} alt="" /><span><b>{c.name}</b><small>{t(c.warehouses.length === 1 ? 'st.oneWh' : 'st.nWh', { n: c.warehouses.length })}</small></span>
                </button>
              : <button class="st-country soon" disabled>
                  <img src={FLAGS[c.code]} alt="" /><span><b>{c.name}</b><small>{t('st.soon')}</small></span>
                </button>)}
            {!found.length && <p class="hint">{t('st.noMatch')}</p>}
          </div>
        </>}

        {step === 'country' && country && <>
          {back('countries', t('st.countries'))}
          <h1 class="st-h-flag"><img src={FLAGS[country.code]} alt="" />{t('st.whOf', { name: country.name })}</h1>
          <p class="st-lead">{t('st.whTxt')}</p>
          <div class="st-cards">{country.warehouses.map(f => <WhCard make={f} action={t('st.openWh')} onPick={onPick} />)}</div>
        </>}

        {step === 'models' && <>
          {back('home', t('st.back'))}
          <h1>{t('st.pickModel')}</h1>
          <p class="st-lead">{t('st.pickModelTxt')}</p>
          <div class="st-cards">{MODELS.map(f => <WhCard make={f} action={t('st.useModel')} onPick={onPick} />)}</div>
        </>}
      </main>
    </div>
  );
}

/** Tarjeta de una bodega predefinida con su resumen; al elegirla se crea una copia nueva. */
function WhCard({ make, action, onPick }: { make: WhFactory; action: string; onPick: (w: Warehouse, plan?: PlanBackground) => void }) {
  const w = useMemo(make, [make]);
  const pkgs = w.inbound.reduce((a, i) => a + i.packages * i.days.filter(Boolean).length, 0) * w.volumePct / 100;
  const sorting = t(w.sorting.type === 'manual' ? 'cfg.stManual' : w.sorting.type === 'ptl' ? 'cfg.stPtl' : 'cfg.stSorter');
  return (
    <div class="st-wh">
      <b>{w.name}</b>
      {w.notes && <span>{w.notes}</span>}
      <div class="st-chips">
        <span>{sorting}</span><span>{t('st.pkgs', { n: nf(pkgs) })}</span>
        <span>{t('st.groups', { n: w.groups.length })}</span><span>{t(w.shifts.length === 1 ? 'st.oneShift' : 'st.shifts', { n: w.shifts.length })}</span>
      </div>
      <button class="btn pri" onClick={() => onPick(make(), make.plan?.())}>{action}</button>
    </div>
  );
}
