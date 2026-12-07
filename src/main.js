import './polyfill.js'
import { zoneName } from './shared/zone-name.js'
// ============================================================
// Pentacles — ESM layer entry (bundled by Vite)
// ============================================================
// The legacy game runs as CLASSIC global scripts from public/
// (star-catalog.js, constellations.js, sky.js, client.js, app.js).
// This module is the seam where the new, npm-backed systems attach:
//   • toasts + accessibility helpers     (cross-cutting)
//   • the live SpacetimeDB connection     (Phase 1)
//   • the Dynamic wallet + ESMS HUD       (Phase 2)
//   • the on-chain Constellation DEX       (Phase 3)
// Each subsystem bridges onto `window` / `window.Pentacles` so the existing
// inline `onclick="fn()"` handlers and classic scripts can call it.

import './ui/ui.css'
import { openCardInspector } from './ui/card-inspector.js'
import { bindCardInspection } from './ui/card-inspection-gesture.js'
import { toast, confirmToast } from './ui/toast.js'
import { initA11y } from './ui/a11y.js'
import spacetime from './net/spacetime.js'
import { initNetBadge } from './net/status-badge.js'
import { initAuth } from './net/auth.js'
import { initAuthButton } from './net/auth-button.js'
import duels from './net/duels.js'
import register from './net/register.js'
import { prepareNatal } from './onboarding/natal.js'
import { createQuickStart } from './onboarding/quick-start.js'
import { createDemoNavigation, validatePausedDemo } from './onboarding/demo-navigation.js'
import './onboarding/demo-navigation.css'
import { createZoneGuide } from './onboarding/zone-guide-view.js'
import './onboarding/zone-guide.css'
import { getDemoSession } from './alchm-chart/demo-session.js'
import { readPracticeHand } from './alchm-chart/practice-hand.js'
import { practiceCardsForSetup, consentAwarePlayerStorage } from './onboarding/player-setup.js'
import { createPlayerGuide } from './lib/agents/player-guide.ts'
import deploy from './net/deploy.js'
import { installDashboards } from './net/dashboards.js'
import wallet from './web3/wallet.js'
import { initEsmsHud } from './web3/hud.js'
import { ESMS_DECIMALS } from './web3/esms.js'
import AlchmChart from './alchm-chart/index.js'
import FactionWar from './alchm-chart/faction-war.js'
import MyPentacles, { MyCodex } from './alchm-chart/my-pentacles.js'
import { openVesselDrawer, closeVesselDrawer } from './ui/vessel-drawer.js'
import AdminTelemetry from './alchm-chart/admin-telemetry.js'
import { initSingularityShaderCanvas, cleanupSingularityShaderCanvas } from './alchm-chart/singularity-shader.js'
import { isAdmin, verifyOwnerIdentity, ensureAdmin, sameIdentity } from './net/admin-gate.js'
import {
  openFaucetModal,
  closeFaucetModal,
  checkAndNotifyDailyLoginReward,
  notifyDailySignInReward,
} from './faucet/index.js'
import historicalAgents from './alchm-chart/historical-agents.js'
import * as ratedAgents from './lib/agents/index.ts'
import './alchm-chart/alchm-chart.css'

const Pentacles = (window.Pentacles = window.Pentacles || {})
Pentacles.zoneName = zoneName
Pentacles.version = '0.2.0'
let boardCardInspector=null
window.openCardDetails=(cardId,trigger)=>{
  const raw=window.state?.collection?.find(card=>String(card.card_id??card.cardId)===String(cardId))
  if(!raw)return
  window.cancelCardTouchDrag?.()
  boardCardInspector?.destroy()
  boardCardInspector=openCardInspector(raw,{trigger,onClose:()=>{boardCardInspector=null},actions:[
    {label:'Manage card in My Pentacles',run:()=>window.openMyPentacles?.()},
  ]})
}
Pentacles.openCardDetails=window.openCardDetails
const stopBoardCardInspection=bindCardInspection(document,{
  selector:'.web-card[data-card-id]',
  onInspect:(_event,node)=>window.openCardDetails(node.getAttribute('data-card-id'),node),
  onActivate:(_event,node)=>window.openCardDetails(node.getAttribute('data-card-id'),node),
})
Pentacles.historicalAgents = historicalAgents
window.AlchmHistoricalAgents = historicalAgents
Pentacles.ratedAgents = ratedAgents
window.PentaclesRatedAgents = ratedAgents
Pentacles.mountPentacleVesselDemo = ratedAgents.mountPentacleVesselDemo
window.mountPentacleVesselDemo = ratedAgents.mountPentacleVesselDemo
let agentCourt = null
let agentCourtOpening = false
window.openAgentCourt = async ({ zoneId = window.state?.selectedZone, onClose } = {}) => {
  if (agentCourt || agentCourtOpening) return
  agentCourtOpening = true
  try {
    const { openPentacleCourt } = await import('./lib/agents/court-view.ts')
    agentCourt = openPentacleCourt({
      client: spacetime,
      faction: warMyFaction(),
      zoneId,
      onClose: reason => { agentCourt = null; if(reason!=='navigate')onClose?.() },
    })
  } catch (error) {
    console.error('[Pentacles] Agent court failed to open', error)
    toast('The agent court could not open. Please try again.', { type: 'error' })
  } finally {
    agentCourtOpening = false
  }
}
Pentacles.openAgentCourt = window.openAgentCourt
Pentacles.initSingularityShaderCanvas = initSingularityShaderCanvas
Pentacles.cleanupSingularityShaderCanvas = cleanupSingularityShaderCanvas
window.initSingularityShaderCanvas = initSingularityShaderCanvas
window.cleanupSingularityShaderCanvas = cleanupSingularityShaderCanvas

// Small shared utilities
Pentacles.util = {
  isSolanaAddress(addr) {
    if (typeof addr !== 'string') return false
    const trimmed = addr.trim()
    return trimmed.length >= 32 && trimmed.length <= 44 && !trimmed.startsWith('0x')
  },
}

// Bridge the toast API onto the global scope so the classic scripts can call it
// exactly where alert()/confirm() used to live.
window.toast = toast
window.confirmToast = confirmToast
Pentacles.toast = toast
Pentacles.confirmToast = confirmToast

// Live SpacetimeDB connection (dual-mode). Exposed for later phases to read
// tables / call reducers; falls back silently to local simulation when offline.
Pentacles.net = spacetime

// Live Word Duels (cast_word → word_duel); app.js falls back to the offline solver.
Pentacles.duels = duels

// Live player registration (create_player) wired into onboarding by app.js.
Pentacles.register = register
Pentacles.onboarding = { prepareNatal }
Pentacles.restoreProfile = async (options) => (await import('./net/restore.js')).restoreProfileFromSpacetimeDB(spacetime, window.state, options)

// Live card deploy (deploy_card) — drag an Active card onto a zone to push your
// faction's control + garrison it. app.js routes zone-drops here when live.
Pentacles.deploy = deploy

// Wallet façade (injected now; Dynamic island layers on top in dynamic.js).
Pentacles.wallet = wallet

// ── ✦ Alchm Chart: the embeddable SMES landscape, mounted into a full-screen overlay ──
let _dex = null
// Keep navigation available before lazy DEX loading; module namespaces are read-only.
const dexBridge = {
  openSwap: constId => openAlchmChart(constId, { intent: 'swap' }),
  openSeed: constId => openAlchmChart(constId, { intent: 'seed' }),
  closeDrawer: closeAlchmChart,
}
Pentacles.getDex = async () => {
  if (!_dex) {
    _dex = await import('./web3/dex.js')
    Object.assign(dexBridge, _dex)
  }
  return _dex
}
Object.defineProperty(Pentacles, 'dex', {
  get() {
    if (!_dex) Pentacles.getDex().catch(() => {})
    return dexBridge
  },
  configurable: true,
})

let acEsc = null, acMountPromise = null, acOpenVersion = 0, acReturnFocus = null
function acObserver() {
  const o = window.state && window.state.observer
  return o && Number.isFinite(o.lat) ? { lat: o.lat, lon: o.lon } : { lat: 40.7128, lon: -74.006 }
}
function acNatalProfile() {
  const ch = window.state && window.state.player && window.state.player.chart
  if (!ch) return null
  return {
    ...ch,
    birth_unix: Number(ch.birth_unix) || 0,
    birth_lat: Number(ch.birth_lat ?? acObserver().lat),
    birth_lon: Number(ch.birth_lon ?? acObserver().lon),
  }
}
async function acProviders() {
  const sky = window.PentaclesSky || {}
  const { makeTradeProvider } = await import('./web3/chart-trade.js')
  const dexModule = await import('./web3/dex.js')
  return {
    sky,
    chart: {
      mundane: (lat, lon, date, opts) => window.AstroWeather && window.AstroWeather.chartOfMoment(lat, lon, date, opts),
      natal: (date) => (window.buildRealNatal ? window.buildRealNatal(acNatalProfile(), date) : null),
      lonAt: (body, date) => (sky.lonAt ? sky.lonAt(body, date) : 0),
    },
    amm: {
      sourceLabel: 'ASOL on-chain reserves · constellations with the same element pair share one pool',
      readAllPools: () => dexModule.readAllPools(),
      toNumber: (raw) => {
        try { return Number(raw ?? 0) / (10 ** ESMS_DECIMALS) } catch { return 0 }
      },
      onChange: (cb) => wallet.onChange(() => cb()),
    },
    wallet,
    trade: makeTradeProvider(),
    // City search for the chart's Observer Selector (free, keyless Open-Meteo).
    geocode: async (q) => {
      const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`
      const r = await fetch(url)
      if (!r.ok) throw new Error('geocode http ' + r.status)
      const j = await r.json()
      return (j.results || []).map((c) => ({
        name: c.name,
        label: [c.name, c.admin1, c.country_code].filter(Boolean).join(', '),
        lat: c.latitude, lon: c.longitude,
      }))
    },
  }
}

async function openAlchmChart(constId = null, { intent = 'inspect' } = {}) {
  const ov = document.getElementById('alchm-overlay')
  const host = document.getElementById('alchm-chart-host')
  if (!ov || !host) return
  if (warInst?._meleeView?.instance?.table?.isPractice) parkDemoRound()
  const version = ++acOpenVersion
  if (!ov.classList.contains('is-open')) acReturnFocus = document.activeElement
  try {
    if (!Pentacles.chart) {
      acMountPromise ??= (async () => {
        const providers = await acProviders()
        const chart = AlchmChart.create({
          el: host, providers,
          pools: (window.PentaclesSky || {}).CONSTELLATIONS,
          observer: acObserver(),
          onRequestNatal: () => { closeAlchmChart(); Pentacles.playerSetup?.open() },
        })
        try { chart.mount(); Pentacles.chart = chart }
        catch (error) { chart.destroy(); throw error }
      })().finally(() => { acMountPromise = null })
      await acMountPromise
    } else {
      Pentacles.chart.update({ date: new Date(), observer: acObserver() })
      Pentacles.chart.refreshPools()
    }
  } catch (e) {
    if (version !== acOpenVersion) return
    console.error('[Pentacles] Alchm Chart failed to mount', e)
    if (window.toast) window.toast('Alchm Chart failed to open — see console.', { type: 'error' })
    return
  }
  if (version !== acOpenVersion) return
  ov.classList.add('is-open')
  document.body.classList.add('alchm-open')
  ov.onclick = (e) => { if (e.target === ov) closeAlchmChart() }
  if (acEsc) document.removeEventListener('keydown', acEsc)
  acEsc = (e) => { if (!e.defaultPrevented && e.key === 'Escape') closeAlchmChart() }
  document.addEventListener('keydown', acEsc)
  if (constId !== null && constId !== undefined) {
    if (!ov.contains(document.activeElement)) ov.querySelector('button')?.focus()
    try { await Pentacles.chart.selectPool(constId, { intent }) }
    catch (error) { toast(error.message, { type: 'error' }) }
  } else ov.querySelector('button')?.focus()
}
function closeAlchmChart() {
  ++acOpenVersion
  Pentacles.chart?.clearSelection()
  const ov = document.getElementById('alchm-overlay')
  const wasOpen = ov?.classList.contains('is-open')
  if (ov) ov.classList.remove('is-open')
  document.body.classList.remove('alchm-open')
  if (acEsc) { document.removeEventListener('keydown', acEsc); acEsc = null }
  if (wasOpen && acReturnFocus?.isConnected) acReturnFocus.focus()
  acReturnFocus = null
}
window.openAlchmChart = openAlchmChart
window.closeAlchmChart = closeAlchmChart
Pentacles.openChart = openAlchmChart

// ── ✦ Faction War: the always-on planetary-agent war, in its own overlay ──
const WAR_PLANETS = ['Sun', 'Moon', 'Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune', 'Pluto']
let warInst = null, warEsc = null, warReturnFocus = null, warOnClose = null
let welcomeGuide = null, siteGuide = null
let demoNavigation = null, pausedDemo = null
let zoneGuide = null
window.MeldMapUI?.setPracticeSource({
  onOpen: () => { if (warInst?._meleeView?.instance?.table?.isPractice) parkDemoRound() },
  read: () => readPracticeHand(pausedDemo?.table),
})
/** The local player's faction idx (0–9), or null — read from the classic app state. */
function warMyFaction() {
  try {
    const f = window.state && window.state.player && window.state.player.faction
    if (f == null) return null
    if (typeof f === 'number') return f >= 0 && f < 10 ? f : null
    const i = WAR_PLANETS.findIndex((n) => n.toLowerCase() === String(f).toLowerCase())
    return i >= 0 ? i : null
  } catch { return null }
}
/** The local player's Active hand (full card objects) — the deployable cards. */
function warActiveCards() {
  try {
    const st = window.state
    if (!st) return []
    if (st.player && typeof st.ensureStarterDeck === 'function') {
      st.ensureStarterDeck()
    }
    if (!Array.isArray(st.deck) || !Array.isArray(st.collection)) return []
    const activeIds = new Set(
      st.deck
        .filter((d) => (d.loadout || '').toLowerCase() === 'active')
        .map((d) => Number(d.card_id))
    )
    return st.collection.filter((c) => activeIds.has(Number(c.card_id)))
  } catch { return [] }
}
/** Deploy a card onto a zone; keep local loadout state in sync (card → Defense). */
async function warDeploy(cardId, zoneId) {
  if (!Pentacles.deploy || !(spacetime && spacetime.isLive)) {
    if (window.toast) window.toast('Deploying a card needs a live connection — reconnect and try again.', { type: 'info', title: 'Faction War' })
    return { ok: false, reason: 'offline' }
  }
  await Pentacles.deploy.deployCardLive(cardId, zoneId)
  // Mirror the server: the deployed card leaves Active for the Defense garrison.
  try {
    const slot = window.state && window.state.deck && window.state.deck.find((d) => Number(d.card_id) === Number(cardId))
    if (slot) { slot.loadout = 'defense'; if (typeof window.state.save === 'function') window.state.save() }
  } catch {}
  return { ok: true }
}
function openFactionWar(targetZoneId = null, opts = {}) {
  if (!opts.practiceOnly && !opts.practiceTable && warInst?._meleeView?.instance?.table?.isPractice) parkDemoRound()
  if (warEsc) document.removeEventListener('keydown', warEsc)
  warReturnFocus = document.activeElement
  warOnClose = opts.onClose || null
  let ov = document.getElementById('aw-overlay')
  if (!ov) {
    ov = document.createElement('div')
    ov.id = 'aw-overlay'
    ov.setAttribute('role', 'dialog')
    ov.setAttribute('aria-modal', 'true')
    ov.setAttribute('aria-label', 'Pentacles rounds')
    const win = document.createElement('div'); win.className = 'aw-window'
    const close = document.createElement('button'); close.className = 'aw-window-close'; close.textContent = '✕'
    close.setAttribute('aria-label', 'Close'); close.onclick = closeFactionWar
    const host = document.createElement('div'); host.id = 'aw-host'
    win.appendChild(close); win.appendChild(host); ov.appendChild(win)
    document.body.appendChild(ov)
  }
  try {
    if (warInst) warInst.destroy()
    const myIdent = (window.state && window.state.identity) || (spacetime && spacetime.identity) || null
    const initialZones = (window.state && Array.isArray(window.state.map)) ? window.state.map : null
    const selectOpts = { autoOpenTable: opts.autoOpenTable !== false, ...opts }
    const practiceProfile = opts.practiceProfile ?? Pentacles.playerSetup?.getProfile()
    warInst = FactionWar.create({
      el: document.getElementById('aw-host'),
      spacetime,
      zones: initialZones,
      selectedZone: targetZoneId !== null ? Number(targetZoneId) : null,
      myFaction: warMyFaction(),
      myIdentity: myIdent,
      myCards: warActiveCards(),
      practiceOnly: !!opts.practiceOnly,
      practiceProfile,
      practicePacing: 'watch',
      practiceEntryUnits: opts.practiceEntryUnits ?? .25,
      practiceCards: practiceProfile ? practiceCardsForSetup(practiceProfile) : undefined,
      hooks: {
        onClose: closeFactionWar,
        onExploreDemo: () => openDemoGuide(),
        onZoneGuide: zoneId => openZoneGuide(zoneId),
        onBrowseCourt: zoneId => navigateDemo('court', { zoneId }),
        onTakePausedPractice:()=>{
          if(!pausedDemo || pausedDemo.table.state==='Resolved' || pausedDemo.table.practiceSuspended)return null
          const table=pausedDemo.table;validatePausedDemo(getDemoSession(),table);pausedDemo=null;return table
        },
        // Drag a card onto a zone → deploy_card (control push + Defense garrison).
        onDeploy: (cardId, zoneId) => warDeploy(cardId, zoneId),
        onJoinQueue: async (zoneId) => {
          if (spacetime && typeof spacetime.callReducer === 'function') {
            await spacetime.callReducer('join_melee_queue', [zoneId])
            if (window.toast) window.toast(`Queued for Zone ${zoneId} Melee table.`, { type: 'success', title: 'Faction War' })
          }
        },
        onLeaveQueue: async () => {
          if (spacetime && typeof spacetime.callReducer === 'function') {
            await spacetime.callReducer('leave_melee_queue', [])
            if (window.toast) window.toast('Left Melee table queue.', { type: 'info', title: 'Faction War' })
          }
        },
        // Faction is bound at registration (create_player); there is no live
        // switch reducer, so "join" routes a non-player to onboarding.
        onJoin: (idx, name) => {
          closeFactionWar()
          if (window.toast) window.toast(`Forge your chart to ride with ${name}.`, { type: 'info', title: 'Faction War' })
          const ob = document.getElementById('onboarding-overlay')
          if (ob) {
            ob.style.display = 'flex'
            const s1 = document.getElementById('onboarding-step-1'), s2 = document.getElementById('onboarding-step-2')
            if (s1) s1.style.display = 'flex'
            if (s2) s2.style.display = 'none'
          }
        },
      },
    })
    warInst.mount()
    if (opts.practiceTable) warInst.showMeleeTable(opts.practiceTable)
    else if (targetZoneId !== null) {
      warInst.selectZone(Number(targetZoneId), selectOpts);
    }
    // Belt-and-suspenders initial paint if a one-shot read is available.
    if (spacetime && spacetime.isLive && spacetime.fetchTable) {
      // No hands here: a player's own cards come only from the live
      // `my_melee_hand` subscription (melee_hand itself is private). A late HTTP
      // snapshot must never overwrite the cards the socket already delivered.
      const WAR_TABLES = ['zone', 'player', 'agent_chart', 'melee_table', 'melee_seat', 'melee_queue', 'melee_play', 'melee_trick']
      const openedWar = warInst
      Promise.all(WAR_TABLES.map((t) => spacetime.fetchTable(t).catch(() => [])))
        .then(([zones, players, agents, tables, seats, queue, plays, tricks]) => {
          if (warInst === openedWar) {
            warInst.setData({ zones, players, agents, tables, seats, queue, plays, tricks });
            if (targetZoneId !== null) {
              // Avoid replacing an in-progress practice table if the user already started playing
              const hasActivePractice = warInst._meleeView?.instance?.table?.isPractice &&
                (warInst._meleeView.instance.table.plays?.length > 0 || selectOpts.practiceOnly || selectOpts.playImmediately || selectOpts.mode === 'play');
              if (!hasActivePractice) {
                warInst.selectZone(Number(targetZoneId), selectOpts);
              }
            }
          }
        })
        .catch(() => {})
    }
  } catch (e) {
    warInst?.destroy()
    console.error('[Pentacles] Faction War failed to mount', e)
    if (opts.throwOnError) throw e
    if (window.toast) window.toast('Faction War failed to open — see console.', { type: 'error' })
    return false
  }
  ov.classList.add('is-open')
  document.body.classList.add('alchm-open')
  ov.onclick = (e) => { if (e.target === ov) closeFactionWar() }
  warEsc = (e) => {
    if (e.defaultPrevented || document.querySelector('dialog[open]')) return
    if (e.key === 'Escape') { e.preventDefault(); closeFactionWar(); return }
    if (e.key === 'Tab') {
      const focusScope = ov.querySelector('.aw-pop:not([hidden])') || ov
      const focusable = [...focusScope.querySelectorAll('button:not([disabled]), [href], input, select, [tabindex="0"]')]
        .filter(el => el.getClientRects().length && !el.closest('[inert]'))
      const first = focusable[0], last = focusable.at(-1)
      if (first && e.shiftKey && (document.activeElement === first || !focusScope.contains(document.activeElement))) { e.preventDefault(); last.focus() }
      else if (first && !e.shiftKey && (document.activeElement === last || !focusScope.contains(document.activeElement))) { e.preventDefault(); first.focus() }
    }
  }
  document.addEventListener('keydown', warEsc)
  ov.querySelector('.mt-hand-card.is-playable, .aw-window-close')?.focus()
  return true
}
function closeFactionWar({ returnToSetup = true } = {}) {
  const ov = document.getElementById('aw-overlay')
  if (ov) ov.classList.remove('is-open')
  document.body.classList.remove('alchm-open')
  if (warInst) { try { warInst.destroy() } catch {} warInst = null }
  if (warEsc) { document.removeEventListener('keydown', warEsc); warEsc = null }
  const onClose = warOnClose; warOnClose = null
  if (returnToSetup) onClose?.()
  if (warReturnFocus?.isConnected && warReturnFocus.getClientRects().length && !document.querySelector('dialog[open]')) warReturnFocus.focus?.()
  warReturnFocus = null
}
function resolveDefaultRoundZone(zoneId) {
  if (zoneId !== null && zoneId !== undefined && Number.isFinite(Number(zoneId))) {
    return Number(zoneId)
  }
  if (typeof window.Pentacles?.preferredRoundZone === 'function') {
    const pref = window.Pentacles.preferredRoundZone()
    if (pref !== null && pref !== undefined && Number.isFinite(Number(pref))) return Number(pref)
  }
  if (window.state && window.state.selectedZone != null) {
    return Number(window.state.selectedZone)
  }
  return 0
}
function openLiveRound(zoneId = null, opts = {}) {
  const zId = resolveDefaultRoundZone(zoneId)
  openFactionWar(zId, { autoOpenTable: opts.autoOpenTable !== false, mode: opts.mode || 'watch', ...opts })
}
function quickJoinZoneRound(zoneId = null, opts = {}) {
  const zId = resolveDefaultRoundZone(zoneId)
  openFactionWar(zId, {
    autoOpenTable: true,
    playImmediately: opts.playImmediately !== false,
    mode: opts.mode || 'play',
    queueForLive: opts.queueForLive === true,
    ...opts,
  })
}
function openPracticeRound(zoneId = null, { fromWelcome = false, profile, entryUnits = .25 } = {}) {
  if (pausedDemo && pausedDemo.table.state!=='Resolved' && !pausedDemo.table.practiceSuspended) return resumeDemoRound()
  if (pausedDemo?.table.practiceSuspended) getDemoSession().cancelRound(pausedDemo.table)
  pausedDemo = null
  const welcome = fromWelcome ? document.getElementById('onboarding-overlay') : null
  const opened = openFactionWar(resolveDefaultRoundZone(zoneId), {
    practiceOnly: true,
    practiceProfile: profile,
    practiceEntryUnits: entryUnits,
    throwOnError: fromWelcome,
    onClose: welcome ? () => Pentacles.playerSetup?.open() : null,
  })
  if (opened && welcome) welcome.style.display = 'none'
  return opened
}
window.openPracticeRound = openPracticeRound
function explorePentaclesMap() {
  parkDemoRound()
  const welcome = document.getElementById('onboarding-overlay')
  if (welcome) welcome.style.display = 'none'
  window.renderAll?.()
  window.switchMobileView?.('map')
  requestAnimationFrame(() => {
    const rounds = document.getElementById('live-rounds-access-bar')
    rounds?.setAttribute('tabindex', '-1')
    rounds?.focus()
  })
}
window.explorePentaclesMap = explorePentaclesMap

/** Release rendering/subscriptions while retaining the exact funded deal in memory. */
function parkDemoRound() {
  const view=warInst?._meleeView?.instance
  const table=warInst?.releasePracticeRound()
  if (table) pausedDemo={table,profile:warInst.opts.practiceProfile,pace:view?._agentPace,onClose:warOnClose}
  if (warInst) closeFactionWar({returnToSetup:false})
}
function resumeDemoRound() {
  if (!pausedDemo) return false
  const saved=pausedDemo
  if (saved.table.state!=='Resolved') validatePausedDemo(getDemoSession(),saved.table)
  closeDemoViews()
  const opened=openFactionWar(saved.table.zoneId,{practiceOnly:true,practiceTable:saved.table,practiceProfile:saved.profile,
    onClose:saved.onClose || (()=>Pentacles.playerSetup?.open()),throwOnError:true})
  if (opened) {
    pausedDemo=null
    warInst?._meleeView?.instance?.setPracticeAgentPace(saved.pace || 'watch')
    const welcome=document.getElementById('onboarding-overlay');if(welcome)welcome.style.display='none'
  }
  return opened
}
function closeDemoViews() {
  if(agentCourt)agentCourt.destroy('navigate')
  closeAlchmChart()
  closeMyPentacles({immediate:true})
  for(const [id,close] of [['star-dex-overlay',window.closeStarDex],['agent-page',window.closeAgentPage],
    ['faction-page-overlay',window.closeFactionPage],['meld-map-modal',window.MeldMapUI?.close],['pv-overlay',closeVesselDrawer]]) {
    const node=document.getElementById(id)
    if(node && node.style.display!=='none' && (node.classList.contains('is-open') || node.getClientRects().length))close?.()
  }
  for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close()
  const welcome=document.getElementById('onboarding-overlay');if(welcome)welcome.style.display='none'
}
function openDemoGuide(trigger) {
  // Capture edits made on setup before browsing; an incomplete birth form stays editable.
  if(document.getElementById('onboarding-overlay')?.style.display!=='none') {
    try{Pentacles.playerSetup?.prepare()}catch{}
  }
  demoNavigation?.open(trigger)
}
async function navigateDemo(destination,{zoneId}={}) {
  const selectedZone=zoneId ?? pausedDemo?.table.zoneId ?? resolveDefaultRoundZone()
  parkDemoRound();closeDemoViews()
  switch(destination) {
    case 'map': explorePentaclesMap();break
    case 'zones': openZoneGuide(selectedZone);break
    case 'player': Pentacles.playerSetup?.open();break
    case 'pentacles': openMyPentacles({demo:true});break
    case 'court': await window.openAgentCourt({zoneId:selectedZone,onClose:()=>openDemoGuide()});break
    case 'matches':
      explorePentaclesMap()
      if(!Pentacles.boardAvatars)throw new Error('Match history is still loading. Your demo is paused; try again in a moment.')
      Pentacles.boardAvatars.showMatchReview();break
    case 'chart': await openAlchmChart();break
    case 'stars': if(!window.openStarDex)throw new Error('Star-Dex is still loading. Please try again.');window.openStarDex();break
    case 'melds': if(!window.MeldMapUI)throw new Error('Meld Map is still loading. Please try again.');window.MeldMapUI.open();break
    case 'pools':
      window.renderAll?.();window.switchMobileView?.('hand');window.switchTab?.('tab-pools')
      document.getElementById('tabbtn-tab-pools')?.focus();break
    case 'live': openFactionWar(selectedZone,{autoOpenTable:true,mode:'watch'});break
    case 'tutorial':
      siteGuide ??= createPlayerGuide({onPractice:()=>pausedDemo?.table.state!=='Resolved' && pausedDemo ? resumeDemoRound() : Pentacles.playerSetup?.open(),
        onReview:()=>navigateDemo('matches'),onZones:zone=>openZoneGuide(zone)})
      siteGuide.open();break
    default: throw new Error('This demo destination is unavailable.')
  }
}
function openZoneGuide(zoneId=resolveDefaultRoundZone()) {
  parkDemoRound();closeDemoViews()
  zoneGuide ??= createZoneGuide({client:spacetime,getFaction:warMyFaction,getIdentity:()=>window.state?.identity||spacetime.identity,
    getPracticeRound:()=>pausedDemo?.table,onResume:resumeDemoRound,
    onPractice:zone=>openPracticeRound(zone,{profile:Pentacles.playerSetup?.getProfile()}),
    onWatch:(zone,tableId)=>openLiveRound(zone,{mode:'watch',tableId}),
    onJoin:async zone=>{
      if(!spacetime.isLive)throw new Error('Reconnect before joining a live deal.')
      await spacetime.callReducer('join_melee_queue',[zone])
      toast(`Queued for the next eligible deal in ${zoneName(zone)}. You can watch while you wait.`,{type:'success'})
      openFactionWar(zone,{autoOpenTable:true,mode:'watch'})
    },
    onReview:async(zone,tableId)=>{
      explorePentaclesMap()
      if(!Pentacles.boardAvatars)throw new Error('Match history is loading. Try again in a moment.')
      Pentacles.boardAvatars.showMatchReview('completed',zone)
      if(tableId)await Pentacles.boardAvatars.showRecordedMatch(tableId)
    },
    onCourt:zone=>navigateDemo('court',{zoneId:zone}),
    onSetup:()=>{Pentacles.playerSetup?.open();const live=document.querySelector('.ob-live-options');if(live)live.open=true;document.getElementById('ob-start-btn')?.focus()},
  })
  zoneGuide.open(zoneId)
}
window.openZoneGuide=openZoneGuide
Pentacles.openZoneGuide=openZoneGuide
function reviewDemoRecording(record) {
  parkDemoRound();closeDemoViews()
  const table=structuredClone(record.recording)
  table.practiceReadOnly=true;table.isolatedPractice=true;table.demoSession=getDemoSession().snapshot()
  return openFactionWar(table.zoneId,{practiceOnly:true,practiceTable:table,onClose:()=>openDemoGuide(),throwOnError:true})
}
window.openDemoGuide=openDemoGuide
Pentacles.openDemoGuide=openDemoGuide
window.openFactionWar = openFactionWar
window.closeFactionWar = closeFactionWar
window.openMeleeManifold = openFactionWar
window.closeMeleeManifold = closeFactionWar
window.openLiveRound = openLiveRound
window.quickJoinZoneRound = quickJoinZoneRound
Pentacles.openWar = openFactionWar
Pentacles.openMeleeManifold = openFactionWar
Pentacles.openLiveRound = openLiveRound
Pentacles.quickJoinZoneRound = quickJoinZoneRound

// ── ✦ Planetary Faction Dossier Pages ──
Pentacles.openFactionPage = (id) => (typeof window.openFactionPage === 'function' ? window.openFactionPage(id) : null)
Pentacles.closeFactionPage = () => (typeof window.closeFactionPage === 'function' ? window.closeFactionPage() : null)


// ── ✦ My Pentacles: the player's natal profile, celestial deck, and loadout manager ──
let myPentaclesInst = null, myPentaclesEsc = null, myPentaclesCloseTimer = null
function canTransitionDisplay() {
  return typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('transition-behavior: allow-discrete')
}
function openMyPentacles(options = {}) {
  let ov = document.getElementById('mp-overlay') || document.getElementById('mc-overlay')
  if (!ov) {
    ov = document.createElement('div')
    ov.id = 'mp-overlay'
    const win = document.createElement('div'); win.className = 'mc-window'
    const close = document.createElement('button'); close.className = 'mc-window-close'; close.textContent = '✕'
    close.setAttribute('aria-label', 'Close'); close.onclick = closeMyPentacles
    const host = document.createElement('div'); host.id = 'mp-host'
    win.appendChild(close); win.appendChild(host); ov.appendChild(win)
    document.body.appendChild(ov)
  }
  if (myPentaclesCloseTimer) {
    clearTimeout(myPentaclesCloseTimer)
    myPentaclesCloseTimer = null
  }
  ov.removeAttribute('data-closing')

  try {
    if (myPentaclesInst) myPentaclesInst.destroy()
    const hostEl = document.getElementById('mp-host') || document.getElementById('mc-host')
    myPentaclesInst = MyPentacles.create({
      el: hostEl,
      demoProfile: options.demo || !window.state?.player?.chart ? Pentacles.playerSetup?.getProfile() : undefined,
      demoSession: getDemoSession(),
      hooks: {
        // "Tip the Scales" → carry the player into the live war board (deploy lives there).
        onTip: () => { closeMyPentacles({ immediate: true }); openFactionWar() },
        // "Alchm Vessel" → the cross-app elemental treasury folio.
        onVessel: () => {
          const returnTo = document.getElementById('my-pentacles-btn')
          closeMyPentacles({ immediate: true })
          openVesselDrawer({ returnTo })
        },
        // No chart yet → route to onboarding to forge one.
        onForge: () => {
          closeMyPentacles({ immediate: true })
          Pentacles.playerSetup?.open()
        },
      },
    })
    myPentaclesInst.mount()
  } catch (e) {
    console.error('[Pentacles] My Pentacles failed to mount', e)
    if (window.toast) window.toast('My Pentacles failed to open — see console.', { type: 'error' })
    return
  }

  // Continuous spatial horizon zoom inward from Sky Map into Seeker Observatory
  const skyWrap = document.getElementById('sky-map-wrapper')
  if (skyWrap) skyWrap.classList.add('mp-horizon-zoom')

  ov.classList.add('is-open')
  document.body.classList.add('alchm-open')
  ov.onclick = (e) => { if (e.target === ov) closeMyPentacles() }
  myPentaclesEsc = (e) => { if (e.key === 'Escape') closeMyPentacles() }
  document.addEventListener('keydown', myPentaclesEsc)
}
function closeMyPentacles(opts = {}) {
  const ov = document.getElementById('mp-overlay') || document.getElementById('mc-overlay')
  const skyWrap = document.getElementById('sky-map-wrapper')
  if (skyWrap) skyWrap.classList.remove('mp-horizon-zoom')
  document.body.classList.remove('alchm-open')

  if (myPentaclesEsc) { document.removeEventListener('keydown', myPentaclesEsc); myPentaclesEsc = null }

  // Keep main shell Active Hand & Collection synced with any Observatory mutations
  try { window.renderActiveHand?.() } catch {}
  try { window.renderCollection?.() } catch {}

  const finalizeClose = () => {
    if (myPentaclesCloseTimer) {
      clearTimeout(myPentaclesCloseTimer)
      myPentaclesCloseTimer = null
    }
    if (ov) {
      ov.removeAttribute('data-closing')
      ov.classList.remove('is-open')
    }
    if (myPentaclesInst) {
      try { myPentaclesInst.destroy() } catch {}
      myPentaclesInst = null
    }
    if (!opts.immediate) {
      const triggerBtn = document.getElementById('my-pentacles-btn')
      triggerBtn?.focus?.({ preventScroll: true })
    }
  }

  if (!ov || opts.immediate || !canTransitionDisplay()) {
    finalizeClose()
    return
  }

  ov.setAttribute('data-closing', '')
  ov.addEventListener('transitionend', finalizeClose, { once: true })
  myPentaclesCloseTimer = setTimeout(finalizeClose, 320)
}

// Global bridges
window.openMyPentacles = openMyPentacles
window.closeMyPentacles = closeMyPentacles
Pentacles.openPentacles = openMyPentacles
Pentacles.openMyPentacles = openMyPentacles

// The Alchm Vessel — cross-app elemental treasury
window.openAlchmVessel = openVesselDrawer
window.closeAlchmVessel = closeVesselDrawer
Pentacles.openVessel = openVesselDrawer
Pentacles.closeVessel = closeVesselDrawer

// Backwards-compatibility aliases
window.openMyCodex = openMyPentacles
window.closeMyCodex = closeMyPentacles
Pentacles.openCodex = openMyPentacles

// ADR-014 Universal Astrological Faucet & Daily Login Notification
window.checkAndNotifyDailyLoginReward = checkAndNotifyDailyLoginReward
window.notifyDailySignInReward = notifyDailySignInReward
Pentacles.checkAndNotifyDailyLoginReward = checkAndNotifyDailyLoginReward
Pentacles.notifyDailySignInReward = notifyDailySignInReward
window.openFaucetModal = openFaucetModal
window.closeFaucetModal = closeFaucetModal
Pentacles.openFaucetModal = openFaucetModal
Pentacles.closeFaucetModal = closeFaucetModal

// Global hotkeys (when not in input/textarea)
document.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)) return
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if (e.key === 'p' || e.key === 'P') {
    const ov = document.getElementById('mp-overlay') || document.getElementById('mc-overlay')
    if (ov && ov.classList.contains('is-open')) closeMyPentacles()
    else openMyPentacles()
  }
})

// ── ✦ The Observatory: admin-only telemetry console ──
// Expose the live client so the telemetry model can default to it (console use).
window.__spacetime = spacetime

/** Show the gated nav button once we know this client is the admin. */
function revealAdminButton() {
  const btn = document.getElementById('observatory-btn')
  if (btn) btn.style.display = ''
}

Pentacles.isAdmin = () => isAdmin(spacetime?.identity)
Pentacles.verifyOwnerIdentity = () => verifyOwnerIdentity(spacetime, revealAdminButton)
Pentacles.ensureAdmin = () => ensureAdmin(spacetime, revealAdminButton)

let obsInst = null, obsEsc = null
function openAdminTelemetry() {
  if (!ensureAdmin()) return
  let ov = document.getElementById('obs-overlay')
  if (!ov) {
    ov = document.createElement('div')
    ov.id = 'obs-overlay'
    const win = document.createElement('div'); win.className = 'obs-window'
    const close = document.createElement('button'); close.className = 'obs-window-close'; close.textContent = '✕'
    close.setAttribute('aria-label', 'Close'); close.onclick = closeAdminTelemetry
    const host = document.createElement('div'); host.id = 'obs-host'
    win.appendChild(close); win.appendChild(host); ov.appendChild(win)
    document.body.appendChild(ov)
  }
  try {
    if (obsInst) obsInst.destroy()
    obsInst = AdminTelemetry.create({ el: document.getElementById('obs-host'), spacetime })
    obsInst.mount()
  } catch (e) {
    console.error('[Pentacles] The Observatory failed to mount', e)
    if (window.toast) window.toast('The Observatory failed to open — see console.', { type: 'error' })
    return
  }
  ov.classList.add('is-open')
  document.body.classList.add('alchm-open')
  ov.onclick = (e) => { if (e.target === ov) closeAdminTelemetry() }
  obsEsc = (e) => { if (e.key === 'Escape') closeAdminTelemetry() }
  document.addEventListener('keydown', obsEsc)
}
function closeAdminTelemetry() {
  const ov = document.getElementById('obs-overlay')
  if (ov) ov.classList.remove('is-open')
  document.body.classList.remove('alchm-open')
  if (obsInst) { try { obsInst.destroy() } catch {} obsInst = null }
  if (obsEsc) { document.removeEventListener('keydown', obsEsc); obsEsc = null }
}
window.openAdminTelemetry = openAdminTelemetry
window.closeAdminTelemetry = closeAdminTelemetry
Pentacles.openObservatory = openAdminTelemetry
// Hidden hotkey: ⌘/Ctrl + Shift + O opens the console from anywhere.
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'O' || e.key === 'o')) { e.preventDefault(); openAdminTelemetry() }
})

function boot() {
  initA11y()
  Pentacles.playerSetup?.destroy()
  let setupStorage
  try { setupStorage = consentAwarePlayerStorage(localStorage, () => window.getLocalStorageConsent?.() !== false) } catch { setupStorage = null }
  demoNavigation?.destroy()
  demoNavigation=createDemoNavigation({
    getProfile:()=>Pentacles.playerSetup?.getProfile(),getSession:()=>{
      try{return getDemoSession().refresh()}catch{return getDemoSession().snapshot()}
    },getRound:()=>pausedDemo?.table,
    onBeforeOpen:()=>{parkDemoRound();closeDemoViews()},onNavigate:navigateDemo,onPlay:()=>navigateDemo('player'),
    onResume:resumeDemoRound,onReview:reviewDemoRecording,
    onEnd:()=>{if(pausedDemo)getDemoSession().cancelRound(pausedDemo.table,'Ended from demo guide');pausedDemo=null},
  })
  Pentacles.playerSetup = createQuickStart({
    storage: setupStorage,
    observer: acObserver,
    savedPlayer: window.state?.player,
    isBusy: () => !!window.onboardingPending,
    demoSession: getDemoSession({storage:setupStorage}),
    onPlay: (profile, entryUnits) => openPracticeRound(0, { fromWelcome:true,profile,entryUnits }),
    getRound:()=>pausedDemo?.table,onResume:resumeDemoRound,onExplore:openDemoGuide,
    onLearn: trigger => {
      welcomeGuide ??= createPlayerGuide({ returnLabel:'Back to player setup',onPractice: () => Pentacles.playerSetup?.start(),onReview:()=>navigateDemo('matches'),onZones:zone=>openZoneGuide(zone) })
      welcomeGuide.open(trigger)
    },
  })
  if (new URL(window.location?.href ?? 'http://localhost/').searchParams.has('reviewMatch')) {
    const welcome = document.getElementById('onboarding-overlay')
    if (welcome) welcome.style.display = 'none'
  } else Pentacles.playerSetup?.open()
  initNetBadge()
  initAuthButton()
  // Reveal the admin console entry only for the unlocked admin client.
  if (isAdmin()) revealAdminButton()
  // Attempt the live connection in the background; the badge reflects the result
  // and the game keeps running on local simulation either way.
  spacetime.connect()
    .then(async (isLive) => {
      // If a shared Google session exists, adopt it and carry the anonymous
      // profile over (link/claim) BEFORE restore, then continue with whichever
      // identity we end up on. Best-effort: stays anonymous if anything fails.
      try {
        await initAuth()
        checkAndNotifyDailyLoginReward().catch(() => {})
      } catch (e) { console.warn('[Pentacles] Auth init failed', e) }
      const live = spacetime.isLive
      if (live && window.state) {
        import('./net/restore.js')
          .then((m) => m.restoreProfileFromSpacetimeDB(spacetime, window.state))
          .catch((e) => console.warn('[Pentacles] Profile restore failed', e))
      }
      // Authoritative admin unlock: are we the module owner identity?
      if (live) verifyOwnerIdentity().catch(() => {})
    })
    .catch(() => {})

  // ADR-014 Daily Login ESMS Notification System:
  // Automatically rewards and notifies players when they boot or sign in
  checkAndNotifyDailyLoginReward().catch((e) => console.debug('[Pentacles] Daily login reward check:', e))

  // ESMS balance HUD (live balanceOfBatch when a wallet is on Base Sepolia, else
  // labeled simulation). Silent reconnect if the user connected before.
  Pentacles.esmsHud = initEsmsHud()
  wallet.tryReconnect().catch(() => {})

  // Both the tab and demo-hub navigation use the classic switchTab boundary.
  // Keep account positions separate from the classic sky refresh renderer.
  let poolsModule;
  const loadPoolsUI = () => {
    import('./web3/asol-staking-ui.js').then(m => m.refreshAsolStakes())
      .catch(e => console.warn('[Pentacles] ASOL panel unavailable', e));
    poolsModule ||= import('./web3/pools-ui.js').catch(error => {
      poolsModule = null;
      throw error;
    });
    poolsModule.then(m => m.renderPoolsPanel())
      .catch(e => console.warn('[Pentacles] Pools UI failed to load', e));
  };
  window.addEventListener('pentacles:pools-open', loadPoolsUI);
  if (document.getElementById('tab-pools')?.classList.contains('active')) loadPoolsUI();

  // Faction Standings + Zones: live from subscribed tables when online, classic
  // local derivation otherwise.
  installDashboards()

  const boardHost = document.getElementById('sky-map-wrapper')
  if (boardHost) import('./lib/agents/board-avatar-layer.ts').then(({ BoardAvatarLayer }) => {
    Pentacles.boardAvatars?.destroy()
    Pentacles.boardAvatars = new BoardAvatarLayer(boardHost, spacetime)
  }).catch(error => console.warn('[Pentacles] Board avatars unavailable', error))

  // Optional Dynamic React island — only when VITE_DYNAMIC_ENV_ID is configured.
  if (import.meta.env.VITE_DYNAMIC_ENV_ID) {
    import('./web3/dynamic.js')
      .then((m) => m.mountDynamic())
      .catch((e) => console.warn('[Pentacles] Dynamic island failed to load', e))
  }

   
  console.info('[Pentacles] ESM layer ready (Vite) — v' + Pentacles.version)
}

// Deferred modules run during readyState "interactive", before DOMContentLoaded.
// Registering here makes initA11y run AFTER the classic app.js load handler
// (registered earlier), so dialog visibility + HologramCamera are settled.
if (document.readyState === 'complete') boot()
else document.addEventListener('DOMContentLoaded', boot)

if (import.meta.hot) import.meta.hot.dispose(() => {
  stopBoardCardInspection()
  boardCardInspector?.destroy()
  zoneGuide?.destroy()
  demoNavigation?.destroy()
  if(pausedDemo)getDemoSession().cancelRound(pausedDemo.table,'Development reload')
  pausedDemo=null
  Pentacles.playerSetup?.destroy()
  welcomeGuide?.destroy()
  siteGuide?.destroy()
  delete Pentacles.playerSetup
  Pentacles.boardAvatars?.destroy()
  delete Pentacles.boardAvatars
})
