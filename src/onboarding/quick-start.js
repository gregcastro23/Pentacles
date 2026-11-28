import { createPlayerSetup, updatePlayerSetup, loadPlayerSetup, savePlayerSetup } from './player-setup.js';
import { normalizePlayerAvatar } from './player-avatar-model.js';
import { demoGrantForChart, quoteDemoEntry } from '../alchm-chart/demo-economy.js';

const avatarFields = { bodyStyle:'ob-avatar-body', hairStyle:'ob-avatar-hair', garmentColor:'ob-avatar-garment',
  trimColor:'ob-avatar-trim', skinColor:'ob-avatar-skin', hairColor:'ob-avatar-hair-color', height:'ob-avatar-height',
  build:'ob-avatar-build', faceStyle:'ob-avatar-face', faceAccent:'ob-avatar-face-accent', headwear:'ob-avatar-headwear',
  relic:'ob-avatar-relic', eyeColor:'ob-avatar-eyes' };
const birthFields = { date:'ob-date', time:'ob-time', timezone:'ob-timezone', utcOffset:'ob-offset', lat:'ob-lat', lon:'ob-lon' };
const copy = value => JSON.parse(JSON.stringify(value));

/** The welcome screen owns a practice player; live registration stays explicit. */
export function createQuickStart({ doc = document, storage, now = () => Date.now(), observer = () => ({lat:0,lon:0}),
  savedPlayer, onPlay, onLearn, onExplore, onResume, getRound=()=>null, demoSession, isBusy = () => false,
  loadPreview = () => import('./player-avatar.ts').then(module => module.PlayerAvatarPreview) } = {}) {
  const root = doc.getElementById('onboarding-overlay'), play = doc.getElementById('ob-practice-btn');
  if (!root || !play || !doc.getElementById('ob-faction') || !root.querySelector('#ob-practice-btn')) return null;
  const el = id => doc.getElementById(id);
  const view=doc.defaultView ?? (doc===globalThis.document ? globalThis.window : null);
  const saved = loadPlayerSetup(storage);
  const savedFaction=Number.isInteger(savedPlayer?.faction) && savedPlayer.faction >= 0 && savedPlayer.faction <= 9 ? savedPlayer.faction : undefined;
  const defaults = { handle:saved?.handle ?? savedPlayer?.handle ?? 'Seeker', faction:saved?.faction ?? savedFaction,
    avatar:saved?.avatar, observer:observer(), now:now() };
  let moment;
  try { moment=createPlayerSetup(defaults); } catch { moment=createPlayerSetup({now:now()}); }
  let profile = saved?.chartSource === 'birth' && saved.birthInput ? saved : moment;
  let preview, destroyed = false, starting = false;
  const cleanups = [];
  const listen = (node, type, handler) => { if (!node) return; node.addEventListener(type,handler); cleanups.push(() => node.removeEventListener(type,handler)); };
  const chartSource = () => el('ob-chart-birth')?.checked ? 'birth' : 'moment';
  const metadata = () => ({ handle:el('ob-handle')?.value?.trim() || 'Seeker', faction:Number(el('ob-faction').value),
    avatar:normalizePlayerAvatar(Object.fromEntries(Object.entries(avatarFields).map(([key,id]) => [key,el(id)?.value]))) });
  const birthInput = () => ({ ...Object.fromEntries(Object.entries(birthFields).map(([key,id]) => [key,el(id)?.value ?? ''])),
    unknownTime:!!el('ob-unknown-time')?.checked });
  const error = message => { const status=el('ob-setup-status'); if (status) { status.textContent=message; if (message) { status.tabIndex=-1; status.focus(); } } };

  function refreshPreview() {
    preview?.update(metadata());
    renderEconomy();
  }
  function selection() {
    return chartSource() === 'birth'
      ? createPlayerSetup({...metadata(),chartSource:'birth',birth:birthInput(),now:now()})
      : updatePlayerSetup(moment,metadata());
  }
  function entryQuote() { return quoteDemoEntry(Number(el('ob-entry-stake')?.value || .25)); }
  function renderEconomy() {
    const allocation = el('ob-esms-allocation');
    if (!allocation) return;
    const session = demoSession?.snapshot(), recovery=!!session?.economy?.recoveryAvailable;
    const round=getRound(), resumable=round && round.state!=='Resolved' && !round.practiceSuspended;
    const available = (session?.economy?.collectionAvailable ?? true) && !recovery && !resumable;
    const quote = entryQuote(), compact = amount => Number(amount || 0).toFixed(2);
    if (el('ob-pentacles-balance')) el('ob-pentacles-balance').textContent=`${compact(session?.economy?.pentacles)} Pentacles`;
    if (el('ob-entry-summary')) el('ob-entry-summary').textContent=`Forge ${compact(quote.pentacles)} Pentacles · review your wager`;
    if (el('ob-entry-quote')) el('ob-entry-quote').textContent=`Spend ${compact(quote.pentacles)} of EACH E/S/M/S → ${compact(quote.pentacles)} Demo Pentacles. Six-seat prize pot: ${compact(quote.pentacles*6)} Pentacles.`;
    if (el('ob-play-label')) el('ob-play-label').textContent=resumable ? 'Resume your melee →' : recovery ? 'Recover the saved entry to play' : available ? 'Collect, forge & play →' : 'Forge & play melee →';
    if (el('ob-play-detail')) el('ob-play-detail').textContent=resumable ? `Trick ${round.currentTrick || 1} of 12 · original chart and entry kept · edits apply next round`
      : `${compact(quote.pentacles)} each E/S/M/S → ${compact(quote.pentacles)} Pentacles · 12 tricks`;
    const collect=el('ob-esms-collect');
    if (el('ob-demo-recovery')) el('ob-demo-recovery').hidden=!recovery;
    if (el('ob-demo-recover')) el('ob-demo-recover').disabled=!recovery || starting;
    play.disabled=starting || isBusy() || recovery;
    if (collect) { collect.disabled=!available; collect.textContent=available ? 'Collect chart ESMS' : 'Collected · finish a match to collect again'; }
    const labels={essence:'Essence',spirit:'Spirit',matter:'Matter',substance:'Substance'};
    if (el('ob-demo-wallet')) el('ob-demo-wallet').textContent=`Wallet: ${Object.entries(labels).map(([axis,label]) => `${label} ${Number(session?.balances?.[axis] || 0).toFixed(4)}`).join(' · ')}`;
    try {
      const grant=demoGrantForChart(selection().chart);
      allocation.textContent='';
      for (const [axis,label] of Object.entries(labels)) {
        const chip=doc.createElement('span');
        chip.className=`ob-esms-chip ob-esms-${axis}`;
        chip.textContent=`${label} ${compact(available ? grant.allocated[axis] : session?.balances?.[axis])}`;
        chip.title=`${label}: ${Number(grant.allocated[axis]).toFixed(4)} in the chart grant; natal share ${(grant.ratios[axis]*100).toFixed(1)}%`;
        allocation.appendChild(chip);
      }
      if (el('ob-esms-title')) el('ob-esms-title').textContent=available ? 'Your chart’s 24 demo ESMS' : 'Collected · your demo ESMS wallet';
      if (collect) collect.disabled=!available;
    } catch {
      allocation.textContent='Complete your birth details to see your four-resource allocation.';
      if (collect) collect.disabled=true;
    }
  }
  function refreshEconomy({reportErrors=false}={}) {
    try { demoSession?.refresh?.(); renderEconomy(); }
    catch (failure) { if (reportErrors) error(failure.message); }
  }
  function renderChart() {
    const source=chartSource(), birth=el('ob-birth-details');
    if (birth) { birth.hidden=source !== 'birth'; birth.open=source === 'birth'; }
    if (el('ob-refresh-moment')) el('ob-refresh-moment').hidden=source !== 'moment';
    const text=el('ob-chart-source-summary');
    if (text) text.textContent=source === 'moment'
      ? `Current moment · ${new Date(moment.chart.birth_unix*1000).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})}. Ten planetary placements shape your training deck. This is a game chart, not a birth date.`
      : 'Your birth chart shapes your training deck. Enter the details below; unknown time uses a local-noon estimate.';
    renderEconomy();
  }
  function fillForm(value) {
    el('ob-handle').value=value.handle;
    el('ob-faction').value=String(value.faction);
    for (const [key,id] of Object.entries(avatarFields)) if (el(id)) el(id).value=value.avatar[key];
    if (el('ob-chart-current')) el('ob-chart-current').checked=value.chartSource === 'moment';
    if (el('ob-chart-birth')) el('ob-chart-birth').checked=value.chartSource === 'birth';
    if (value.birthInput) {
      for (const [key,id] of Object.entries(birthFields)) if (el(id)) el(id).value=value.birthInput[key] ?? '';
      if (el('ob-unknown-time')) el('ob-unknown-time').checked=!!value.birthInput.unknownTime;
      if (el('ob-time')) el('ob-time').disabled=!!value.birthInput.unknownTime;
    }
    renderChart(); refreshPreview();
  }
  function prepare() {
    profile=selection();
    profile=savePlayerSetup(profile,storage);
    if (profile.chartSource === 'moment') moment=profile;
    error(''); refreshPreview();
    return copy(profile);
  }
  async function start() {
    if (destroyed || starting || isBusy()) return;
    starting=true; play.disabled=true; play.setAttribute('aria-busy','true');
    try {
      demoSession?.refresh?.();
      const round=getRound();
      if(round && round.state!=='Resolved' && !round.practiceSuspended && onResume) {
        try{prepare();}catch{/* Incomplete edits for the next round cannot block the frozen active deal. */}
        await onResume();return;
      }
      if (demoSession?.snapshot().economy?.recoveryAvailable)
        throw new Error('Recover the unfinished demo entry below, or continue playing it in the other tab.');
      const selected=prepare();
      const quote=entryQuote(), session=demoSession?.snapshot();
      if (session) {
        const grant=(session.economy?.collectionAvailable ?? true) ? demoGrantForChart(selected.chart) : null;
        const missing=Object.keys(quote.costFixed).filter(axis =>
          Math.round((session.balances[axis] || 0)*10000) + (grant?.fixed[axis] || 0) < quote.costFixed[axis]);
        if (missing.length) throw new Error(`Not enough ${missing.join(', ')} for this demo stake. Open “review your wager” and choose a smaller stake.`);
      }
      const opened=await onPlay?.(selected,quote.pentacles);
      if (opened === false || !onPlay) throw new Error('The round could not open. Please try again.');
    } catch (failure) { if (!destroyed) error(failure?.message || 'Your player could not be prepared. Please try again.'); }
    finally { if (!destroyed) { starting=false; play.disabled=false; play.removeAttribute('aria-busy'); renderEconomy(); } }
  }
  function open({focus=true} = {}) {
    if (destroyed) return;
    root.style.display='flex'; root.removeAttribute('inert');
    if (el('onboarding-step-1')) el('onboarding-step-1').style.display='flex';
    if (el('onboarding-step-2')) el('onboarding-step-2').style.display='none';
    refreshEconomy(); renderChart(); refreshPreview();
    if (focus) (play.disabled ? el('ob-demo-recover') : play)?.focus({preventScroll:true});
  }
  fillForm(profile);
  listen(play,'click',start);
  listen(el('ob-demo-recover'),'click',() => {
    try { demoSession?.recoverPendingEntries(); renderEconomy(); error('Entry returned. Choose your stake and play when ready.'); }
    catch (failure) { error(failure.message); refreshEconomy(); }
  });
  listen(el('ob-demo-refresh'),'click',() => refreshEconomy({reportErrors:true}));
  listen(view,'focus',() => { if (root.style.display!=='none') refreshEconomy(); });
  listen(view,'storage',event => {
    if (root.style.display!=='none' && (event.key==null || event.key===demoSession?.storageKey)) refreshEconomy();
  });
  listen(el('ob-esms-collect'),'click',() => {
    try { demoSession?.collect(prepare().chart); renderEconomy(); }
    catch (failure) { error(failure.message); }
  });
  listen(el('ob-entry-stake'),'change',renderEconomy);
  listen(el('ob-avatar-reset'),'click',() => {
    const defaults=normalizePlayerAvatar();
    for (const [key,id] of Object.entries(avatarFields)) if (el(id)) el(id).value=defaults[key];
    refreshPreview();
  });
  for (const id of ['ob-chart-current','ob-chart-birth']) listen(el(id),'change',() => { error(''); renderChart(); });
  for (const id of ['ob-handle','ob-faction',...Object.values(avatarFields)]) listen(el(id),'input',refreshPreview);
  for (const id of [...Object.values(birthFields),'ob-unknown-time']) listen(el(id),'input',renderEconomy);
  listen(el('ob-refresh-moment'),'click',() => {
    try { moment=createPlayerSetup({...metadata(),now:now(),observer:observer()}); profile=moment; renderChart(); error(''); }
    catch (failure) { error(failure.message); }
  });
  listen(el('ob-unknown-time'),'change',() => { if (el('ob-time')) el('ob-time').disabled=!!el('ob-unknown-time').checked; renderEconomy(); });
  listen(el('ob-learn-btn'),'click',() => onLearn?.(el('ob-learn-btn')));
  listen(el('ob-explore-btn'),'click',() => onExplore?.(el('ob-explore-btn')));
  listen(root,'keydown',event => {
    // Native guide dialogs above welcome own their own focus.
    if (event.key !== 'Tab' || root.style.display === 'none' || doc.querySelector('dialog[open]')) return;
    const focusable=[...root.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),summary,[tabindex="0"]')]
      .filter(node => node.getClientRects().length && !node.closest('[hidden]'));
    const first=focusable[0],last=focusable.at(-1);
    if (event.shiftKey && (doc.activeElement === first || !root.contains(doc.activeElement))) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && (doc.activeElement === last || !root.contains(doc.activeElement))) { event.preventDefault(); first?.focus(); }
  });
  const host=el('ob-avatar-preview');
  if (host) Promise.resolve().then(loadPreview).then(Preview => {
    if (destroyed) return;
    preview=new Preview(host,metadata());
    el('ob-avatar-fallback')?.remove();
    if (el('ob-avatar-status')) el('ob-avatar-status').textContent='Drag to turn your vessel. Your choices carry into the melee.';
  }).catch(() => {
    if (!destroyed && el('ob-avatar-status')) el('ob-avatar-status').textContent='Your vessel choices are saved. The 3D preview is unavailable on this device; you can still play.';
  });
  return { prepare, start, open, getProfile:() => copy(profile), destroy() { destroyed=true; cleanups.splice(0).forEach(stop => stop()); preview?.destroy(); } };
}
