import * as THREE from 'three';
import { createVesselAvatarMesh, disposeVesselAvatar, refreshVesselFromPayload, updateVesselAvatarAnimation } from './vessel-avatar-3d';
import { avatarPixelRatio, type AvatarRenderQuality } from './court-resolution';
import { BoardParticipantFeed, boardSeatDirections, boardViewport, boardZoneName, boardNameplateIds, boardTravelPoint, type BoardParticipant, type BoardSource, type BoardTables } from './board-participants';
import { latestBoardReplay, boardReplayByTable, boardReplayFrame, type BoardReplay } from './board-replay';
import { boardLiveRounds, type BoardLiveRound } from './board-live-rounds';
import { MatchReviewFeed, MatchReviewError, matchTrickReviews, type MatchSummary, type MatchRecording } from './match-review';
import { createPlayerGuide, type PlayerGuide } from './player-guide';
import { CourtRenderBudget } from './court-render-budget';
import { FACTION_HEX_COLORS } from './avatar-foot-ring';
import { presentVessel, updateVesselPortrait, formatVesselBalance } from './vessel-presentation';
import { presentVesselInspector } from './vessel-inspector-presentation';
import { SACRED_STAT_KEYS } from './rating-contract';
import { VesselModelPreview } from './vessel-model-preview';
import { createVesselStudioEnvironment, createVesselStudioLights } from './vessel-studio-lighting';
import { boardReaction, type BoardElement } from './board-melee';
import { PLANET_NAMES } from '../../alchm-chart/historical-agents.js';
import './board-avatar-layer.css';

export interface BoardAvatarFrame {
  time: number;
  project: (alt: number, az: number) => { x: number; y: number };
  scale: number;
  enabled: boolean;
  deploying: boolean;
}
type Marker = { participant: BoardParticipant; signature: string; avatar?: THREE.Group;
  button: HTMLButtonElement; portrait: HTMLImageElement;
  travel?: {from:{alt:number;az:number};to:{alt:number;az:number};start:number};
  reaction?: { state: 'victory' | 'contest-attack'; element?: BoardElement; start: number; until: number } };

/** Keep the authored likeness legible at map scale; the base ring carries team color. */
function styleBoardLikeness(avatar: THREE.Group, faction: number): void {
  const { appearance, footRing, astralHalo } = avatar.userData;
  footRing.visible = false;
  astralHalo.visible = false;
  const torso = avatar.getObjectByName('TorsoMesh') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  torso.material.color.set(appearance.paletteOverrides.primaryGarmentHex);
  torso.material.emissiveIntensity = .04;
  torso.material.roughness = .75;
  torso.material.metalness = .15;
  const head = avatar.getObjectByName('HeadMesh') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  head.material.emissiveIntensity = .03;
  head.material.roughness = .65;
  head.material.metalness = .15;
  avatar.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const rim = material.userData.fresnelRim;
      if (!rim) continue;
      rim.color.set(FACTION_HEX_COLORS[faction]);
      rim.intensity = .18;
      const uniforms = material.userData.fresnelShaderUniforms;
      if (uniforms) uniforms.uFresnelIntensity.value = rim.intensity;
    }
  });
}

/** One transparent context, driven by the sky's own projection and 30 Hz clock. */
export class BoardAvatarLayer {
  private root = document.createElement('div');
  private controls = document.createElement('div');
  private status = document.createElement('span');
  private rosterButton = document.createElement('button');
  private rosterDialog = document.createElement('dialog');
  private rosterRows = new Map<string, HTMLButtonElement>();
  private directions = new Map<string, { alt: number; az: number; count: number }>();
  private qualityButton = document.createElement('button');
  private visibilityButton = document.createElement('button');
  private replayButton = document.createElement('button');
  private replayPanel = document.createElement('section');
  private reviewButton = document.createElement('button');
  private liveRoundsButton = document.createElement('button');
  private guideButton = document.createElement('button');
  private playerGuide?: PlayerGuide;
  private reviewDialog = document.createElement('dialog');
  private reviewFeed?: MatchReviewFeed;
  private reviewSource: 'loading' | 'ready' | 'offline' | 'unavailable' = 'loading';
  private reviewMatches: MatchSummary[] = [];
  private reviewError = '';
  private reviewSelection?: MatchSummary;
  private reviewTableId?: string;
  private reviewedRecording?: MatchRecording;
  private reviewedReplay?: BoardReplay;
  private reviewLoading = false;
  private reviewLoadCode?: string;
  private reviewLoadVersion = 0;
  private reviewIndexRetry?: string;
  private reviewExpectedAt?: string;
  private reviewMode: 'completed' | 'live' = 'completed';
  private liveRounds: BoardLiveRound[] = [];
  private liveRoundSource: BoardSource = 'offline';
  private selectedLiveRound?: BoardLiveRound;
  private reviewCloseForReplay = false;
  private latestReplay?: BoardReplay;
  private liveSnapshot: { participants: BoardParticipant[]; source: BoardSource } = { participants: [], source: 'offline' };
  private replay?: { round: BoardReplay; cursor: number; playing: boolean; lastStep: number; archived?: boolean };
  private markers = new Map<string, Marker>();
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-300, 300, 300, -300, 0.1, 2000);
  private renderer?: THREE.WebGLRenderer;
  private studio?: THREE.WebGLRenderTarget;
  private feed: BoardParticipantFeed;
  private observer: ResizeObserver;
  private visibilityObserver: IntersectionObserver;
  private budget = new CourtRenderBudget();
  private motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private quality: AvatarRenderQuality = 'sharp';
  private source: BoardSource = 'offline';
  private visible = true;
  private enabled = true;
  private intersecting = true;
  private lost = false;
  private destroyed = false;
  private dragging = false;
  private width = 0;
  private height = 0;
  private density = 0;
  private lastTime = 0;
  private lastProjection = '';
  private selected: string | null = null;
  private inspectorTime = 0;
  private dialog = document.createElement('dialog');
  private returnFocus?: HTMLElement;
  private modelPreview?: VesselModelPreview;
  private contextLost = (event: Event) => { event.preventDefault(); this.lost = true; this.updateAvailability(); };
  private contextRestored = () => { this.lost = false; this.setupStudio(); this.resize(); this.budget.invalidate(); this.updateAvailability(); };
  private dragStart = () => { this.dragging = true; this.root.classList.add('pk-board-deploying'); this.budget.invalidate(); };
  private dragEnd = () => { this.dragging = false; this.budget.invalidate(); };

  constructor(private host: HTMLElement, client?: any) {
    this.root.className = 'pk-board-avatars';
    this.root.setAttribute('aria-label', 'Historical agents playing on the map');
    this.controls.className = 'pk-board-avatar-controls';
    this.controls.setAttribute('role', 'group');
    this.controls.setAttribute('aria-label', 'Map avatars');
    this.status.setAttribute('role', 'status');
    this.qualityButton.type = this.visibilityButton.type = 'button';
    this.qualityButton.textContent = 'Sharp';
    this.qualityButton.setAttribute('aria-label', 'Sharper avatar rendering');
    this.qualityButton.setAttribute('aria-pressed', 'true');
    this.qualityButton.title = 'Sharper edges · up to 4 million pixels';
    this.visibilityButton.textContent = 'Avatars on';
    this.visibilityButton.setAttribute('aria-pressed', 'true');
    this.qualityButton.onclick = () => {
      this.quality = this.quality === 'sharp' ? 'balanced' : 'sharp';
      this.qualityButton.textContent = this.quality === 'sharp' ? 'Sharp' : 'Balanced';
      this.qualityButton.setAttribute('aria-pressed', String(this.quality === 'sharp'));
      this.resize(); this.budget.invalidate();
    };
    this.visibilityButton.onclick = () => {
      this.visible = !this.visible;
      this.visibilityButton.textContent = this.visible ? 'Avatars on' : 'Avatars off';
      this.visibilityButton.setAttribute('aria-pressed', String(this.visible));
      this.root.hidden = !this.visible || !this.enabled;
      this.budget.invalidate();
    };
    this.rosterButton.type = 'button'; this.rosterButton.textContent = 'Agents (0)';
    this.rosterButton.onclick = () => this.rosterDialog.showModal();
    this.rosterDialog.className = 'pk-board-agent-dialog pk-board-roster-dialog';
    this.rosterDialog.setAttribute('aria-labelledby', 'pk-board-roster-title');
    this.rosterDialog.innerHTML = `<button type="button" class="pk-board-agent-close" autofocus>Back to map</button><h2 id="pk-board-roster-title">Agents on the Pentacle</h2><p>Active seats and last observed completed rounds are labeled separately. Agents can deploy to another zone between deals.</p><div class="pk-board-team-key" aria-label="Faction colors"></div><p class="pk-board-roster-empty"></p><div class="pk-board-roster-list"></div>`;
    this.rosterDialog.querySelector('button')!.onclick = () => this.rosterDialog.close();
    this.rosterDialog.addEventListener('close', () => this.rosterButton.focus());
    document.body.append(this.rosterDialog);
    this.replayButton.type = 'button'; this.replayButton.textContent = 'Replay last round';
    this.replayButton.onclick = () => {
      if (!this.latestReplay) return;
      this.startReplay(this.latestReplay);
    };
    this.replayPanel.className = 'pk-board-replay'; this.replayPanel.hidden = true;
    this.replayPanel.setAttribute('aria-label', 'Recorded round playback');
    this.replayPanel.innerHTML = `<strong class="pk-board-replay-title"></strong><p class="pk-board-replay-event" role="status"></p>
      <input type="range" min="0" step="1" value="0" aria-label="Replay position" />
      <div class="pk-board-replay-actions"><button type="button" data-replay="play">Play replay</button><button type="button" data-replay="previous">Previous event</button><button type="button" data-replay="next">Next event</button><button type="button" data-replay="previous-trick">Previous trick</button><button type="button" data-replay="next-trick">Next trick</button><button type="button" data-replay="results">Match results</button><button type="button" data-replay="live">Return to live</button></div>
      <details class="pk-board-replay-log"><summary>Recorded cards & trick winners</summary><ol aria-label="Replay observations"></ol></details>
      <small>Recorded plays · current map and profile ratings · no game changes</small>`;
    this.replayPanel.querySelector<HTMLInputElement>('input')!.oninput = event => {
      if (!this.replay) return;
      this.replay.playing = false;
      this.seekReplay(Number((event.target as HTMLInputElement).value), false);
    };
    this.replayPanel.querySelector<HTMLButtonElement>('[data-replay="play"]')!.onclick = () => {
      if (!this.replay) return;
      if (this.replay.cursor === this.replay.round.events.length) this.seekReplay(0, false);
      this.replay.playing = !this.replay.playing; this.replay.lastStep = 0; this.updateReplayControls();
    };
    this.replayPanel.querySelector<HTMLButtonElement>('[data-replay="next"]')!.onclick = () => {
      if (!this.replay) return;
      this.replay.playing = false; this.seekReplay(this.replay.cursor + 1, true);
    };
    this.replayPanel.querySelector<HTMLButtonElement>('[data-replay="previous"]')!.onclick = () => this.stepReplay(-1);
    this.replayPanel.querySelector<HTMLButtonElement>('[data-replay="previous-trick"]')!.onclick = () => this.stepReplayTrick(-1);
    this.replayPanel.querySelector<HTMLButtonElement>('[data-replay="next-trick"]')!.onclick = () => this.stepReplayTrick(1);
    this.replayPanel.querySelector<HTMLButtonElement>('[data-replay="results"]')!.onclick = () => {
      if (!this.replay) return;
      const tableId = this.replay.round.tableId;
      this.openMatchReview();
      if (this.reviewTableId !== tableId || !this.reviewedRecording) void this.loadReviewedMatch(tableId);
    };
    this.replayPanel.querySelector<HTMLButtonElement>('[data-replay="live"]')!.onclick = () => this.returnToLive();
    this.reviewButton.type = 'button'; this.reviewButton.textContent = 'Recent matches';
    this.reviewButton.onclick = () => this.openMatchReview();
    this.liveRoundsButton.type = 'button'; this.liveRoundsButton.textContent = 'Live rounds';
    this.liveRoundsButton.onclick = () => this.openMatchReview('live');
    this.guideButton.type = 'button'; this.guideButton.textContent = 'Learn to play';
    this.guideButton.onclick = () => {
      if (this.replay) { this.replay.playing = false; this.updateReplayControls(); }
      this.playerGuide?.open(this.guideButton);
    };
    this.controls.append(this.status, this.rosterButton, this.qualityButton, this.visibilityButton, this.guideButton, this.liveRoundsButton, this.reviewButton, this.replayButton, this.replayPanel);
    host.append(this.root, this.controls);
    document.addEventListener('dragstart', this.dragStart);
    document.addEventListener('dragend', this.dragEnd);
    document.addEventListener('drop', this.dragEnd);
    // Inspection never starts a map drag, card deployment, or zone selection.
    for (const node of [this.root, this.controls]) for (const event of ['mousedown', 'touchstart', 'click']) node.addEventListener(event, e => e.stopPropagation());
    this.camera.position.z = 1000;
    this.scene.add(createVesselStudioLights());
    try {
      this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.1;
      const canvas = this.renderer.domElement;
      canvas.setAttribute('aria-hidden', 'true');
      canvas.addEventListener('webglcontextlost', this.contextLost);
      canvas.addEventListener('webglcontextrestored', this.contextRestored);
      this.root.prepend(canvas);
      this.setupStudio();
    } catch { /* Keep accessible portrait markers when WebGL is unavailable. */ }
    this.dialog.className = 'pk-board-agent-dialog pk-board-inspector';
    this.dialog.setAttribute('aria-labelledby', 'pk-board-agent-name');
    this.dialog.innerHTML = `<header class="pk-board-inspector-header"><img class="pk-board-profile-portrait" width="64" height="64" /><div><p class="pk-board-agent-territory"></p>
      <h2 id="pk-board-agent-name"></h2><p class="pk-board-agent-faction"></p></div>
      <button type="button" class="pk-board-agent-close" aria-label="Close agent details" autofocus>Close ✕</button></header>
      <div class="pk-board-inspector-body"><section class="pk-board-model-panel" aria-label="Agent likeness">
      <div class="pk-board-model-preview"></div><img class="pk-board-agent-portrait" width="88" height="88" />
      <div class="pk-board-model-tools" role="group" aria-label="Model view" hidden>
      <button type="button" data-view="figure" aria-pressed="true">Full figure</button>
      <button type="button" data-view="detail" aria-pressed="false">Face & attire</button>
      <button type="button" data-view="reset">Reset view</button></div>
      <p class="pk-board-model-hint" hidden>Drag or use ← → to turn · Home to reset</p>
      <p class="pk-board-model-status" role="status" hidden></p></section>
      <section class="pk-board-agent-readings" aria-label="Agent metrics"><p class="pk-board-agent-role">Historical agent participating at this zone’s game table.</p>
      <section class="pk-board-round" aria-label="Current melee round"><strong class="pk-board-round-title"></strong>
      <p class="pk-board-round-activity"></p><progress max="12" value="0" aria-label="Confirmed tricks completed"></progress>
      <p class="pk-board-round-detail"></p></section>
      <div class="pk-board-round-actions" role="group" aria-label="Pentacles round actions">
        <button type="button" class="pk-board-round-btn pk-board-round-watch" data-round-action="watch">View live table</button>
        <button type="button" class="pk-board-round-btn pk-board-round-play" data-round-action="play">Play a practice round</button>
      </div>
      <p class="pk-board-agent-source"></p><p class="pk-board-agent-baseline-note"></p><dl class="pk-board-agent-metrics"></dl></section></div>`;
    this.dialog.querySelector('button')!.addEventListener('click', () => this.dialog.close());
    this.dialog.querySelectorAll<HTMLButtonElement>('[data-round-action]').forEach(btn => {
      btn.onclick = () => {
        const marker = this.selected === null ? undefined : this.markers.get(this.selected);
        if (!marker) return;
        const zoneId = marker.participant.zoneId;
        const action = btn.dataset.roundAction;
        this.dialog.close();
        this.rosterDialog.close();
        if (action === 'play') {
          (window as any).openPracticeRound?.(zoneId);
        } else {
          (window as any).openLiveRound?.(zoneId, { mode: 'watch', tableId: marker.participant.tableId });
        }
      };
    });
    this.dialog.addEventListener('close', () => {
      this.modelPreview?.destroy(); this.modelPreview = undefined;
      this.selected = null; this.returnFocus?.focus(); this.budget.invalidate();
    });
    document.body.append(this.dialog);
    this.dialog.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(button => {
      button.onclick = () => {
        if (button.dataset.view === 'reset') this.modelPreview?.resetView();
        else {
          this.modelPreview?.setView(button.dataset.view as 'figure' | 'detail');
          this.dialog.querySelectorAll('[aria-pressed]').forEach(other => other.setAttribute('aria-pressed', String(other === button)));
        }
      };
    });
    this.feed = new BoardParticipantFeed(client, (participants, source, animate, history) => this.receive(participants, source, animate, history),{includeRecent:true});
    this.observer = new ResizeObserver(() => this.resize()); this.observer.observe(host);
    this.visibilityObserver = new IntersectionObserver(entries => {
      this.intersecting = entries[0]?.isIntersecting ?? false;
      if (this.intersecting) this.budget.invalidate();
    });
    this.visibilityObserver.observe(host);
    this.resize(); this.updateAvailability();
    this.setupMatchReview(client);
    this.playerGuide = createPlayerGuide({
      getZoneId: () => this.selected ? this.markers.get(this.selected)?.participant.zoneId : 0,
      onReview: () => this.openMatchReview(),
    });
  }

  private setupMatchReview(client: any): void {
    this.reviewDialog.className = 'pk-board-agent-dialog pk-board-match-dialog';
    this.reviewDialog.setAttribute('aria-labelledby', 'pk-board-match-title');
    this.reviewDialog.innerHTML = `<header class="pk-board-match-header"><div><h2 id="pk-board-match-title">Match review</h2><p>Live public trick logs · newest 30 completed matches per zone · shared recordings retained for seven days</p></div><button type="button" class="pk-board-agent-close" data-review="close" autofocus>Back to map</button></header>
      <div class="pk-board-match-tools"><div role="group" aria-label="Match view"><button type="button" data-review-mode="live" aria-pressed="false">Live rounds</button><button type="button" data-review-mode="completed" aria-pressed="true">Completed matches</button></div><label>Zone <select aria-label="Filter matches by zone"><option value="all">All zones</option></select></label><button type="button" data-review="refresh">Refresh matches</button></div>
      <p class="pk-board-match-status" role="status"></p>
      <div class="pk-board-match-layout"><nav class="pk-board-match-list" aria-label="Completed matches"></nav>
      <section class="pk-board-match-details" aria-label="Selected match details"><h3>Select a completed match</h3><p>Review the final score, territory result, and recorded card plays.</p></section></div>`;
    const filter = this.reviewDialog.querySelector<HTMLSelectElement>('select')!;
    for (let zoneId = 0; zoneId <= 10; zoneId++) {
      const option = document.createElement('option'); option.value = String(zoneId); option.textContent = boardZoneName(zoneId); filter.append(option);
    }
    filter.onchange = () => this.renderMatchList();
    this.reviewDialog.querySelectorAll<HTMLButtonElement>('[data-review-mode]').forEach(button => {
      button.onclick = () => { this.reviewMode = button.dataset.reviewMode as 'live' | 'completed'; this.renderMatchList();
        if (this.reviewMode === 'live') this.renderLiveRoundDetails(); else this.renderMatchDetails(); };
    });
    this.reviewDialog.querySelector<HTMLButtonElement>('[data-review="close"]')!.onclick = () => this.reviewDialog.close();
    this.reviewDialog.querySelector<HTMLButtonElement>('[data-review="refresh"]')!.onclick = () => { void this.reviewFeed?.refresh(); };
    this.reviewDialog.addEventListener('close', () => {
      if (!this.destroyed && !this.reviewCloseForReplay) (this.reviewMode === 'live' ? this.liveRoundsButton : this.reviewButton).focus();
      this.reviewCloseForReplay = false;
    });
    document.body.append(this.reviewDialog);
    this.reviewFeed = new MatchReviewFeed(client, state => {
      if (this.destroyed) return;
      this.reviewSource = state.source; this.reviewMatches = state.matches;
      this.renderMatchList();
      if (this.reviewMode === 'live') this.renderLiveRoundDetails();
      this.retryIndexedMatch();
    });
    const params = new URL(window.location.href).searchParams;
    const tableId = params.get('reviewMatch'), resolvedAt = params.get('reviewAt');
    if (tableId && /^\d+$/.test(tableId) && (!resolvedAt || /^\d+$/.test(resolvedAt))) {
      this.openMatchReview();
      void this.loadReviewedMatch(tableId, resolvedAt ?? undefined);
    }
  }

  showMatchReview(mode: 'completed' | 'live' = 'completed',zoneId?:number): void {
    if(zoneId!=null&&Number.isInteger(zoneId)&&zoneId>=0&&zoneId<=10)this.reviewDialog.querySelector<HTMLSelectElement>('select')!.value=String(zoneId);
    this.openMatchReview(mode);
  }
  async showRecordedMatch(tableId:string):Promise<void>{this.openMatchReview('completed');await this.loadReviewedMatch(tableId);}

  private openMatchReview(mode: 'completed' | 'live' = 'completed'): void {
    if (this.destroyed) return;
    this.reviewMode = mode;
    if (!this.reviewDialog.open) this.reviewDialog.showModal();
    if (this.replay) { this.replay.playing = false; this.updateReplayControls(); }
    this.renderMatchList();
    if (mode === 'live') this.renderLiveRoundDetails(); else this.renderMatchDetails();
    void this.reviewFeed?.refresh();
  }

  private matchCompletedAt(micros: string): string {
    try {
      const date = new Date(Number(BigInt(micros) / 1000n));
      return Number.isFinite(date.getTime()) ? date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Time unavailable';
    } catch { return 'Time unavailable'; }
  }

  private renderMatchList(): void {
    const list = this.reviewDialog.querySelector<HTMLElement>('.pk-board-match-list');
    if (!list) return;
    this.reviewDialog.querySelectorAll<HTMLButtonElement>('[data-review-mode]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.reviewMode === this.reviewMode)));
    list.setAttribute('aria-label', this.reviewMode === 'live' ? 'Ongoing rounds' : 'Completed matches');
    if (this.reviewMode === 'live') { this.renderLiveRoundList(list); return; }
    const status = this.reviewDialog.querySelector<HTMLElement>('.pk-board-match-status')!;
    this.reviewDialog.dataset.source = this.reviewSource;
    const refresh = this.reviewDialog.querySelector<HTMLButtonElement>('[data-review="refresh"]')!;
    refresh.disabled = this.reviewSource === 'loading';
    const zone = this.reviewDialog.querySelector<HTMLSelectElement>('select')!.value;
    const matches = this.reviewMatches.filter(match => zone === 'all' || String(match.zoneId) === zone)
      .sort((a, b) => BigInt(a.resolvedAtMicros) > BigInt(b.resolvedAtMicros) ? -1 : BigInt(a.resolvedAtMicros) < BigInt(b.resolvedAtMicros) ? 1 : BigInt(a.tableId) > BigInt(b.tableId) ? -1 : 1);
    status.textContent = this.reviewSource === 'loading' ? 'Loading shared match history…'
      : this.reviewSource === 'offline' ? 'Offline · Shared match history cannot be refreshed.'
        : this.reviewSource === 'unavailable' ? 'Shared match history is unavailable on this server. Replay last round remains available when a complete live recording is present.'
          : matches.length ? `${matches.length} completed ${matches.length === 1 ? 'match' : 'matches'} · newest first`
            : 'No completed matches recorded for this zone in the shared seven-day archive.';
    const focused = list.contains(document.activeElement) ? (document.activeElement as HTMLElement)?.dataset.tableId : undefined;
    list.replaceChildren(...matches.map(match => {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'pk-board-match-row';
      button.dataset.tableId = match.tableId; button.setAttribute('aria-pressed', String(this.reviewTableId === match.tableId));
      const title = document.createElement('strong'); title.textContent = `${boardZoneName(match.zoneId)} · Match ${match.tableId}`;
      const when = document.createElement('span'); when.textContent = `${this.matchCompletedAt(match.resolvedAtMicros)} · Round ${match.roundIndex}`;
      const winner = document.createElement('span'); winner.textContent = match.isVoid ? 'Void match' : `${match.winnerHandle ?? 'Winner unavailable'}${match.winningScore == null ? '' : ` · Pentacle score ${match.winningScore}`}`;
      const participants = document.createElement('small'); participants.textContent = match.seats.map(seat => `${seat.handle} ${seat.score ?? '—'}`).join(' · ');
      button.append(title, when, winner, participants);
      button.onclick = () => { void this.loadReviewedMatch(match.tableId, match.resolvedAtMicros); };
      return button;
    }));
    if (focused) list.querySelector<HTMLButtonElement>(`[data-table-id="${focused}"]`)?.focus({ preventScroll: true });
  }

  private renderLiveRoundList(list: HTMLElement): void {
    const zone = this.reviewDialog.querySelector<HTMLSelectElement>('select')!.value;
    const rounds = this.liveRounds.filter(round => (zone === 'all' || String(round.zoneId) === zone)
      && (round.phase !== 'complete' || round.tableId === this.selectedLiveRound?.tableId));
    this.reviewDialog.dataset.source = this.liveRoundSource;
    this.reviewDialog.querySelector<HTMLButtonElement>('[data-review="refresh"]')!.disabled = this.reviewSource === 'loading';
    this.reviewDialog.querySelector<HTMLElement>('.pk-board-match-status')!.textContent = this.liveRoundSource === 'offline'
      ? 'Offline · Live round observations are unavailable.' : this.liveRoundSource === 'syncing' ? 'Syncing public round observations…'
        : rounds.length ? 'Live public observations · choose a round to watch each trick'
          : 'No ongoing rounds observed for this zone. Historical-agent rounds can complete between updates; find their records in Completed matches.';
    const focused = list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.tableId : undefined;
    list.replaceChildren(...rounds.map(round => {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'pk-board-match-row';
      button.dataset.tableId = round.tableId; button.setAttribute('aria-pressed', String(this.selectedLiveRound?.tableId === round.tableId));
      const title = document.createElement('strong'); title.textContent = `${boardZoneName(round.zoneId)} · Match ${round.tableId}`;
      const progress = document.createElement('span'); progress.textContent = `Round ${round.roundIndex ?? '—'} · ${round.phase === 'mustering' ? 'Gathering seats' : round.phase === 'complete' ? 'Completed' : 'Playing'} · ${round.completedTricks}/12 confirmed tricks`;
      const names = document.createElement('small'); names.textContent = round.seats.map(seat => `${seat.handle}${seat.isHuman ? ' (player)' : ''}`).join(' · ') || 'No seated participants observed';
      button.append(title, progress, names); button.onclick = () => { this.selectedLiveRound = round; this.renderMatchList(); this.renderLiveRoundDetails(); };
      return button;
    }));
    if (focused) list.querySelector<HTMLButtonElement>(`[data-table-id="${focused}"]`)?.focus({ preventScroll:true });
  }

  private renderLiveRoundDetails(): void {
    const details = this.reviewDialog.querySelector<HTMLElement>('.pk-board-match-details');
    if (!details || this.reviewMode !== 'live') return;
    const focused = details.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.liveAction : undefined;
    const round = this.selectedLiveRound;
    const title = document.createElement('h3'); title.textContent = round ? `${boardZoneName(round.zoneId)} · Match ${round.tableId}` : 'Select an ongoing round';
    const description = document.createElement('p'); description.className = 'pk-board-match-note';
    details.replaceChildren(title, description);
    if (!round) { description.textContent = 'Watch public cards as they are played, then review the same match after settlement. Private hands stay hidden.'; return; }
    const current = this.liveRounds.find(row => row.tableId === round.tableId);
    const completed = this.reviewMatches.find(match => match.tableId === round.tableId);
    const active = this.liveRoundSource === 'live' && current && current.phase !== 'complete';
    description.textContent = active ? `Round ${round.roundIndex ?? '—'} · ${round.completedTricks}/12 confirmed tricks · ${round.observedPlays} observed ${round.observedPlays === 1 ? 'card' : 'cards'}. Open the table for the ordered trick log.`
      : this.liveRoundSource !== 'live' ? 'The live feed is unavailable. Reconnect to confirm this round’s progress; completed records can be opened when available.'
        : 'This round is no longer active. Its exact completed record will appear after settlement is archived.';
    const names = document.createElement('p'); names.className = 'pk-board-match-note'; names.textContent = round.seats.map(seat => `${seat.handle}${seat.isHuman ? ' (player)' : ''}`).join(' · '); details.append(names);
    const actions = document.createElement('div'); actions.className = 'pk-board-match-detail-actions';
    const watch = document.createElement('button'); watch.type = 'button'; watch.textContent = 'Watch table'; watch.dataset.liveAction = 'watch';
    watch.disabled = !active || typeof (window as any).openLiveRound !== 'function';
    watch.onclick = () => { this.reviewCloseForReplay = true; this.reviewDialog.close(); (window as any).openLiveRound?.(round.zoneId, { mode:'watch',tableId:round.tableId }); };
    const review = document.createElement('button'); review.type = 'button'; review.textContent = completed ? 'Review completed record' : 'Waiting for completed record'; review.dataset.liveAction = 'review'; review.disabled = !completed;
    review.onclick = () => {
      if (!completed) return;
      void this.loadReviewedMatch(completed.tableId, completed.resolvedAtMicros).then(() => {
        if (!this.destroyed && this.reviewDialog.open && this.reviewMode === 'completed'
          && this.reviewTableId === completed.tableId) this.reviewDialog.querySelector<HTMLElement>('.pk-board-match-details h3')?.focus();
      });
    };
    actions.append(watch, review); details.append(actions);
    if (focused) details.querySelector<HTMLButtonElement>(`[data-live-action="${focused}"]:not(:disabled)`)?.focus({ preventScroll:true });
  }

  private retryIndexedMatch(): void {
    if (this.reviewLoading || this.reviewedRecording || this.reviewLoadCode !== 'not-found' || !this.reviewTableId) return;
    const match = this.reviewMatches.find(match => match.tableId === this.reviewTableId
      && (!this.reviewExpectedAt || match.resolvedAtMicros === this.reviewExpectedAt));
    if (!match) return;
    const key = `${match.tableId}:${match.resolvedAtMicros}`;
    if (key === this.reviewIndexRetry) return;
    this.reviewIndexRetry = key;
    void this.loadReviewedMatch(match.tableId, match.resolvedAtMicros, true);
  }

  private async loadReviewedMatch(tableId: string, resolvedAtMicros?: string, automatic = false): Promise<void> {
    if (!this.reviewFeed || this.destroyed) return;
    if (!automatic) { this.reviewIndexRetry = undefined; this.reviewExpectedAt = resolvedAtMicros; this.reviewMode = 'completed'; }
    const version = ++this.reviewLoadVersion;
    this.reviewTableId = tableId;
    const summary = this.reviewMatches.find(match => match.tableId === tableId && (!resolvedAtMicros || match.resolvedAtMicros === resolvedAtMicros));
    this.reviewSelection = summary ? structuredClone(summary) : undefined;
    this.reviewedRecording = undefined; this.reviewedReplay = undefined; this.reviewLoading = true; this.reviewError = ''; this.reviewLoadCode = undefined;
    this.renderMatchList(); this.renderMatchDetails();
    try {
      const recording = await this.reviewFeed.loadMatch(tableId, resolvedAtMicros);
      if (this.destroyed || version !== this.reviewLoadVersion) return;
      this.reviewedRecording = recording;
      this.reviewSelection = structuredClone(recording.result);
      this.reviewedReplay = recording.rows ? boardReplayByTable(recording.rows, recording.result.tableId) : undefined;
    } catch (error) {
      if (this.destroyed || version !== this.reviewLoadVersion) return;
      this.reviewError = error instanceof MatchReviewError ? error.message : 'The selected recording could not be loaded. Try refreshing match history.';
      this.reviewLoadCode = error instanceof MatchReviewError ? error.code : 'unavailable';
    } finally {
      if (!this.destroyed && version === this.reviewLoadVersion) {
        this.reviewLoading = false; this.renderMatchDetails();
        this.retryIndexedMatch();
      }
    }
  }

  private renderMatchDetails(): void {
    if (this.reviewMode !== 'completed') return;
    const details = this.reviewDialog.querySelector<HTMLElement>('.pk-board-match-details')!;
    details.dataset.state = this.reviewLoading ? 'loading' : this.reviewLoadCode ?? 'ready';
    const result = this.reviewSelection;
    const title = document.createElement('h3'); title.textContent = result ? `${boardZoneName(result.zoneId)} · Match ${result.tableId}` : this.reviewTableId ? `Match ${this.reviewTableId}` : 'Select a completed match';
    title.tabIndex = -1;
    const state = document.createElement('p'); state.className = 'pk-board-match-load-state'; state.setAttribute('role', 'status');
    state.textContent = this.reviewLoading ? 'Loading selected match…' : this.reviewError;
    details.replaceChildren(title, state);
    if (result) {
      const summary = document.createElement('p'); summary.className = 'pk-board-match-result';
      summary.textContent = `${result.isVoid ? 'Void match' : `${result.winnerHandle ?? 'Winner unavailable'}${result.winningScore == null ? '' : ` won with a Pentacle score of ${result.winningScore}`}`} · ${this.matchCompletedAt(result.resolvedAtMicros)} · Round ${result.roundIndex} · Trump: ${result.trumpSuit}`;
      const territory = document.createElement('p'); territory.className = 'pk-board-match-territory';
      const owner = (faction: number | null) => faction == null ? 'Neutral' : PLANET_NAMES[faction] ?? 'Unknown faction';
      territory.textContent = `${result.captured ? 'Territory captured' : 'Territory result'}: ${owner(result.zoneOwnerBefore)} → ${owner(result.zoneOwnerAfter)} · control ${result.zoneControlBefore} → ${result.zoneControlAfter} · ${result.tricksPlayed} tricks played · allocated reward ${new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 }).format(result.winnerEsms)} ESMS`;
      const table = document.createElement('table'); table.className = 'pk-board-match-scoreboard';
      table.innerHTML = '<caption>Final scoreboard</caption><thead><tr><th scope="col">Participant</th><th scope="col">Pentacle score</th><th scope="col">Tricks</th><th scope="col">Captured Pentacles</th><th scope="col">Meld Pentacles</th><th scope="col">Control</th></tr></thead>';
      const body = document.createElement('tbody');
      for (const seat of [...result.seats].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))) {
        const row = document.createElement('tr');
        for (const [i, value] of [`${seat.handle}${seat.isHuman ? ' (player)' : ''}`, seat.score ?? '—', seat.tricksWon, seat.counters, seat.melds, `${seat.controlDelta > 0 ? '+' : ''}${seat.controlDelta}`].entries()) {
          const cell = document.createElement(i === 0 ? 'th' : 'td'); if (i === 0) cell.setAttribute('scope', 'row'); cell.textContent = String(value); row.append(cell);
        }
        body.append(row);
      }
      table.append(body);
      const scroll = document.createElement('div'); scroll.className = 'pk-board-match-score-scroll'; scroll.append(table);
      details.append(summary, territory, scroll);
      const reward = document.createElement('p'); reward.className = 'pk-board-match-note';
      reward.textContent = !result.reward ? 'Per-resource credit is unavailable for this older recording.'
        : result.reward.status === 'no-chart' ? 'No ESMS credit: the winning seat has no registered natal chart.'
          : result.reward.status === 'void' ? 'Void match: no ESMS credit.'
            : `Credited to the winner’s game pools: E · Essence ${result.reward.credited.essence.toFixed(4)} · S · Spirit ${result.reward.credited.spirit.toFixed(4)} · M · Matter ${result.reward.credited.matter.toFixed(4)} · S · Substance ${result.reward.credited.substance.toFixed(4)}. Total ${result.reward.creditedTotal.toFixed(4)} ESMS after pool rounding and limits.`;
      details.append(reward);
      const scoring = document.createElement('p'); scoring.className = 'pk-board-match-note';
      scoring.textContent = 'Pentacle score = captured Pentacles + meld Pentacles. Any earned final-trick bonus of 10 Pentacles is included in captured Pentacles once. These scoring totals do not add directly to an entry or prize wallet. Meld totals are recorded; individual declarations are not available in this recording.';
      details.append(scoring);
      const actions = document.createElement('div'); actions.className = 'pk-board-match-detail-actions';
      const replay = document.createElement('button'); replay.type = 'button'; replay.textContent = 'Replay selected match'; replay.dataset.review = 'replay';
      replay.disabled = !this.reviewedReplay || this.reviewLoading;
      replay.onclick = () => {
        if (!this.reviewedReplay) return;
        this.reviewCloseForReplay = true; this.reviewDialog.close(); this.startReplay(this.reviewedReplay, true);
      };
      const share = document.createElement('button'); share.type = 'button'; share.textContent = 'Copy match link'; share.onclick = () => { void this.shareReviewedMatch(); };
      actions.append(replay, share); details.append(actions);
      const shareStatus = document.createElement('p'); shareStatus.className = 'pk-board-match-share-status'; shareStatus.setAttribute('role', 'status'); details.append(shareStatus);
      if (!this.reviewLoading && this.reviewedRecording && !this.reviewedReplay) {
        const note = document.createElement('p'); note.className = 'pk-board-match-note';
        note.textContent = this.reviewedRecording.observations ? 'Partial recording: review the observed cards and confirmed results below. Missing cards and outcomes are unavailable.'
          : !this.reviewedRecording.rows ? 'Result only: no public trick recording is available for this match.' : result.seats.some(seat => seat.isHuman)
          ? 'Review this match in the recorded play log below. Map avatar playback is available for all-historical-agent recordings.'
          : 'The available recording is incomplete for map playback. Recorded observations remain below.';
        details.append(note);
      }
    }
    if (this.reviewedRecording) this.renderTrickReviews(details, this.reviewedRecording);
  }

  private renderTrickReviews(host: HTMLElement, recording: MatchRecording): void {
    const tricks = matchTrickReviews(recording);
    if (!tricks.length) return;
    const section = document.createElement('section'); section.className = 'pk-board-match-tricks';
    section.setAttribute('aria-label', 'Round details by trick');
    const heading = document.createElement('h4'); heading.textContent = `Round ${recording.result.roundIndex} · ${recording.rows ? 'all 12 tricks' : `${tricks.length} observed ${tricks.length === 1 ? 'trick' : 'tricks'}`}`;
    const hint = document.createElement('p'); hint.className = 'pk-board-match-note';
    hint.textContent = 'Cards appear in recorded play order. Confirmed captures include the final-trick bonus; retained Excuse Pentacles score separately. Older records may have unknown inversion and card Pentacle values.';
    section.append(heading, hint);
    for (const trick of tricks) {
      const detail = document.createElement('details'); detail.className = 'pk-board-match-trick'; detail.open = trick.number === 1;
      const summary = document.createElement('summary');
      summary.textContent = trick.status === 'complete' ? `Trick ${trick.number} · ${trick.winner} won · ${trick.counters} captured Pentacles` : `Trick ${trick.number} · unfinished · ${trick.plays.length} observed ${trick.plays.length === 1 ? 'card' : 'cards'}`;
      const context = document.createElement('p'); context.className = 'pk-board-match-note';
      context.textContent = `First play: ${trick.leader} · ${trick.ledSuit ? `Led suit: ${trick.ledSuit}` : 'No recorded minor led suit'} · Trump: ${recording.result.trumpSuit}`;
      const plays = document.createElement('ol'); plays.setAttribute('aria-label', `Cards played in trick ${trick.number}`);
      for (const play of trick.plays) {
        const item = document.createElement('li');
        item.textContent = `${play.handle} — ${play.card}${play.major ? ' · Major' : play.trump ? ' · trump' : ''}${play.inverted === null ? ' · inversion unknown' : play.inverted ? ' · inverted' : ' · upright'}${play.counters === null ? ' · Pentacle value unknown' : ` · ${play.counters} Pentacles`}${play.winner ? ' · winning card' : ''}`;
        if (play.winner) item.className = 'pk-board-match-winning-card';
        plays.append(item);
      }
      detail.append(summary, context, plays);
      if (trick.excuse) {
        const excuse = document.createElement('p'); excuse.className = 'pk-board-match-note';
        excuse.textContent = `${trick.excuse} retained the Excuse${trick.excuseCounters === null ? ' (Pentacle value unknown)' : ` · ${trick.excuseCounters} Pentacles`}. These add to captured Pentacles separately from the trick capture.`; detail.append(excuse);
      }
      if (trick.finalTrickBonus) { const bonus = document.createElement('p'); bonus.className = 'pk-board-match-note'; bonus.textContent = `Final-trick bonus: ${trick.finalTrickBonus} Pentacles, already included in the capture.`; detail.append(bonus); }
      if (this.reviewedReplay && trick.replayPosition !== null) {
        const replay = this.reviewedReplay;
        const jump = document.createElement('button'); jump.type = 'button'; jump.textContent = `Review trick ${trick.number} on map`;
        jump.onclick = () => {
          this.reviewCloseForReplay = true; this.reviewDialog.close(); this.startReplay(replay, true);
          this.seekReplay(trick.replayPosition!, false);
        };
        detail.append(jump);
      }
      section.append(detail);
    }
    host.append(section);
  }

  private async shareReviewedMatch(): Promise<void> {
    const result = this.reviewSelection;
    if (!result) return;
    const url = new URL(window.location.href); url.searchParams.set('reviewMatch', result.tableId); url.searchParams.set('reviewAt', result.resolvedAtMicros);
    const status = this.reviewDialog.querySelector<HTMLElement>('.pk-board-match-share-status');
    try {
      await navigator.clipboard.writeText(url.toString());
      if (!this.destroyed && status?.isConnected) status.textContent = 'Match link copied. Shared recordings are retained for seven days.';
    } catch {
      if (this.destroyed || !status?.isConnected) return;
      status.textContent = 'Copy this match link:';
      const input = document.createElement('input'); input.readOnly = true; input.value = url.toString(); input.setAttribute('aria-label', 'Shared match link'); status.append(input); input.focus(); input.select();
    }
  }

  private startReplay(round: BoardReplay, archived = false): void {
    this.replay = { round, cursor: 0, playing: false, lastStep: 0, archived };
    const log = this.replayPanel.querySelector<HTMLOListElement>('.pk-board-replay-log ol')!;
    log.replaceChildren(...round.events.map((_, index) => {
      const item = document.createElement('li'); item.textContent = boardReplayFrame(round, index + 1).description; return item;
    }));
    this.seekReplay(0, false);
    this.replayPanel.querySelector<HTMLButtonElement>('[data-replay="play"]')!.focus();
  }

  private stepReplay(direction: -1 | 1): void {
    if (!this.replay) return;
    this.replay.playing = false; this.seekReplay(this.replay.cursor + direction, false);
  }

  private stepReplayTrick(direction: -1 | 1): void {
    const replay = this.replay;
    if (!replay) return;
    const boundaries = [0, ...replay.round.events.flatMap((event, index) => event.kind === 'trick' ? [index + 1] : [])];
    const cursor = direction === 1 ? boundaries.find(value => value > replay.cursor) ?? replay.round.events.length
      : boundaries.filter(value => value < replay.cursor).at(-1) ?? 0;
    replay.playing = false; this.seekReplay(cursor, false);
  }

  private setupStudio(): void {
    this.studio?.dispose();
    this.studio = this.renderer ? createVesselStudioEnvironment(this.renderer) : undefined;
    this.scene.environment = this.studio?.texture ?? null;
    this.scene.environmentIntensity = .6;
  }

  private resize(): void {
    this.width = this.host.clientWidth; this.height = this.host.clientHeight;
    this.density = window.devicePixelRatio;
    const { size, left, top } = boardViewport(this.width, this.height);
    this.root.classList.toggle('pk-board-compact', size < 440);
    this.host.classList.toggle('pk-board-small-host', size < 440);
    if (size <= 0 || !this.renderer || this.lost) return;
    const ratio = avatarPixelRatio(size, size, this.density, this.quality, this.renderer.capabilities.maxTextureSize);
    this.renderer.setDrawingBufferSize(size, size, ratio);
    Object.assign(this.renderer.domElement.style, { width: `${size}px`, height: `${size}px`, left: `${left}px`, top: `${top}px` });
    this.budget.invalidate();
  }

  private updateAvailability(): void {
    const fallback = !this.renderer || this.lost;
    this.root.classList.toggle('pk-board-portraits-only', fallback);
    this.qualityButton.disabled = fallback;
    if (this.renderer) this.renderer.domElement.hidden = fallback;
    const active=[...this.markers.values()].filter(marker=>marker.participant.observation!=='last-seen').length;
    const source = this.replay ? `Replay · Table ${this.replay.round.tableId}`
      : { live: this.markers.size ? `${active} active · ${this.markers.size-active} last observed` : 'No observed agents', offline: 'Offline · No confirmed positions', syncing: 'Syncing participants…' }[this.source];
    this.status.textContent = `${source}${fallback ? ' · Portraits' : ''}`;
    this.replayButton.hidden = !!this.replay;
    this.replayButton.disabled = !this.latestReplay;
    this.replayButton.title = this.latestReplay ? 'Watch the latest complete historical round, without changing the game' : 'Waiting for a complete recorded historical round';
    this.replayPanel.hidden = !this.replay;
    this.host.classList.toggle('pk-board-replaying', !!this.replay);
    this.root.dataset.mode = this.replay ? 'replay' : 'live';
    this.root.setAttribute('aria-label', this.replay ? 'Historical agents in a recorded round replay' : 'Historical agents playing on the map');
    this.updateReplayControls();
  }

  private receive(participants: BoardParticipant[], source: BoardSource, animate: boolean, history?: BoardTables): void {
    this.liveSnapshot = { participants, source };
    this.liveRoundSource = source === 'live' && !history ? 'syncing' : source;
    this.liveRounds = history && source === 'live' ? boardLiveRounds(history) : [];
    if (this.selectedLiveRound) this.selectedLiveRound = this.liveRounds.find(round => round.tableId === this.selectedLiveRound!.tableId) ?? this.selectedLiveRound;
    if (this.reviewMode === 'live') { this.renderMatchList(); this.renderLiveRoundDetails(); }
    this.latestReplay = history ? latestBoardReplay(history) : undefined;
    if (this.replay && !this.replay.archived && source !== 'live') { this.returnToLive(); return; }
    if (!this.replay) this.reconcile(participants, source, animate);
    else this.updateAvailability(); // The selected recording is frozen, even if newer rounds arrive.
  }

  private updateReplayControls(): void {
    const replay = this.replay;
    if (!replay) return;
    this.replayPanel.querySelector('.pk-board-replay-title')!.textContent = `Replay · ${boardZoneName(replay.round.zoneId)} · Round ${replay.round.roundIndex ?? '—'} · ${replay.round.recordedAt}`;
    const input = this.replayPanel.querySelector<HTMLInputElement>('input')!;
    input.max = String(replay.round.events.length); input.value = String(replay.cursor);
    input.setAttribute('aria-valuetext', `Event ${replay.cursor} of ${replay.round.events.length}`);
    this.replayPanel.querySelector('[data-replay="play"]')!.textContent = replay.playing ? 'Pause replay' : replay.cursor === replay.round.events.length ? 'Replay again' : 'Play replay';
    this.replayPanel.querySelector<HTMLButtonElement>('[data-replay="next"]')!.disabled = replay.cursor === replay.round.events.length;
    this.replayPanel.querySelector<HTMLButtonElement>('[data-replay="previous"]')!.disabled = replay.cursor === 0;
    this.replayPanel.querySelector<HTMLButtonElement>('[data-replay="previous-trick"]')!.disabled = replay.cursor === 0;
    this.replayPanel.querySelector<HTMLButtonElement>('[data-replay="next-trick"]')!.disabled = replay.cursor === replay.round.events.length;
    this.replayPanel.querySelector<HTMLButtonElement>('[data-replay="results"]')!.hidden = !replay.archived;
    this.replayPanel.querySelectorAll<HTMLElement>('.pk-board-replay-log li').forEach((item, index) => {
      if (index + 1 === replay.cursor) item.setAttribute('aria-current', 'step'); else item.removeAttribute('aria-current');
    });
    this.replayPanel.querySelector('[data-replay="live"]')!.textContent = `Return to live (${this.liveSnapshot.participants.length})`;
  }

  private seekReplay(cursor: number, animate: boolean): void {
    if (!this.replay) return;
    const next = boardReplayFrame(this.replay.round, cursor);
    // A jump/backward seek is a new static observation, not a burst of past reactions.
    const adjacent = next.cursor === this.replay.cursor + 1;
    if (!animate || !adjacent) for (const marker of this.markers.values()) marker.reaction = undefined;
    this.replay.cursor = next.cursor; this.replay.lastStep = 0;
    if (next.cursor === this.replay.round.events.length) this.replay.playing = false;
    this.replayPanel.querySelector('.pk-board-replay-event')!.textContent = next.description;
    this.reconcile(next.participants, 'live', animate && adjacent);
  }

  private returnToLive(): void {
    const restoreFocus = this.replayPanel.contains(document.activeElement);
    this.replay = undefined;
    this.reconcile(this.liveSnapshot.participants, this.liveSnapshot.source, false);
    if (restoreFocus) (this.replayButton.disabled ? this.rosterButton : this.replayButton).focus();
  }

  private reconcile(participants: BoardParticipant[], source: BoardSource, animate: boolean): void {
    this.source = source;
    const moved=new Set<string>();
    const desired = new Set(participants.map(p => p.id));
    for (const [id, marker] of this.markers) if (!desired.has(id)) this.removeMarker(id, marker);
    for (const participant of participants) {
      const { id, zoneId, payload } = participant;
      let marker = this.markers.get(id);
      if(marker&&marker.participant.zoneId!==zoneId)moved.add(id);
      if (marker && marker.participant.payload.key !== payload.key) { this.removeMarker(id, marker); marker = undefined; }
      const signature = JSON.stringify(payload);
      const reaction = boardReaction(marker?.participant.round, participant.round, animate);
      if (!marker) {
        const button = document.createElement('button');
        button.className = 'pk-board-agent'; button.type = 'button'; button.dataset.participantId = id;
        const portrait = document.createElement('img'); portrait.width = portrait.height = 40; portrait.className = 'pk-board-agent-fallback';
        const name = document.createElement('span'); name.className = 'pk-board-agent-name';
        const title = document.createElement('span'); title.className = 'pk-board-agent-handle'; title.textContent = payload.handle;
        const metrics = document.createElement('small'); metrics.className = 'pk-board-agent-summary';
        name.append(title, metrics);
        button.append(portrait, name);
        button.onclick = () => this.inspect(id, button);
        marker = { participant, button, portrait, signature };
        this.markers.set(id, marker); this.root.append(button);
      }
      if (this.renderer && !marker.avatar) {
        const avatar = createVesselAvatarMesh(payload, { zoneId, footRingRadius: 1.15, loadPortraitFace: true });
        avatar.rotation.x = 0.42;
        // Team identity stays visible even when no ESMS or surge is measured.
        const teamRing = new THREE.Mesh(new THREE.RingGeometry(1.2, 1.34, 40),
          new THREE.MeshBasicMaterial({ color: FACTION_HEX_COLORS[payload.faction], side: THREE.DoubleSide,
            transparent: true, opacity: .9, depthWrite: false, toneMapped: false }));
        teamRing.name = 'BoardFactionRing'; teamRing.rotation.x = -Math.PI / 2; teamRing.position.y = .04;
        avatar.add(teamRing); this.scene.add(avatar);
        styleBoardLikeness(avatar, payload.faction);
        marker.avatar = avatar;
        avatar.userData.portraitHead?.ready.then(() => this.budget.invalidate());
      } else if (marker.signature !== signature && marker.avatar) {
        refreshVesselFromPayload(marker.avatar, payload);
        styleBoardLikeness(marker.avatar, payload.faction);
      }
      marker.participant = participant; marker.signature = signature;
      if (reaction && !document.hidden && this.intersecting) {
        const start = performance.now(); marker.reaction = { ...reaction, start, until: start + 1600 };
      }
      marker.button.dataset.zoneId = String(zoneId);
      marker.button.style.setProperty('--faction', FACTION_HEX_COLORS[payload.faction]);
      const teamRing = marker.avatar?.getObjectByName('BoardFactionRing') as THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial> | undefined;
      teamRing?.material.color.set(FACTION_HEX_COLORS[payload.faction]);
      marker.button.setAttribute('aria-label', `Inspect ${payload.handle}, ${payload.factionName}, ${this.replay ? 'replay at' : participant.observation==='last-seen'?'last observed at':'playing at'} ${boardZoneName(zoneId)}`);
      const view = presentVesselInspector(payload);
      const summary = `${participant.observation==='last-seen'?'Last round · ':''}${view.ovr} ${view.catalogRatings ? 'CAT' : 'OVR'} · Pentacle score ${participant.score ?? '—'}`;
      marker.button.querySelector('.pk-board-agent-summary')!.textContent = summary;
      marker.button.title = `${payload.handle} · ${payload.factionName} · ${boardZoneName(zoneId)} · ${view.sourceLabel} · ${summary} · ${participant.round.activity}`;
      marker.button.dataset.activity = participant.round.activity;
      if (marker.avatar) marker.avatar.userData.zoneId = zoneId;
      updateVesselPortrait(marker.portrait, view);
    }
    const previousDirections=new Map(this.directions);this.directions.clear();
    for (let zoneId = 0; zoneId < 11; zoneId++) {
      const seated = participants.filter(p => p.zoneId === zoneId);
      const positions = boardSeatDirections(zoneId, seated.length);
      seated.forEach((p, index) => {
        const target={...positions[index],count:seated.length},marker=this.markers.get(p.id),previous=previousDirections.get(p.id);
        this.directions.set(p.id,target);
        if(marker&&previous&&moved.has(p.id)&&animate&&!this.motion.matches&&!document.hidden&&this.intersecting)
          marker.travel={from:marker.travel?boardTravelPoint(marker.travel.from,marker.travel.to,(performance.now()-marker.travel.start)/1200):previous,to:target,start:performance.now()};
        else if(marker&&(moved.has(p.id)||!animate))marker.travel=undefined;
      });
    }
    this.rosterButton.textContent = `Agents (${participants.length})`;
    this.updateAvailability(); this.refreshRoster(); this.refreshInspector(); this.budget.invalidate();
  }

  private inspect(id: string, trigger: HTMLElement): void {
    this.returnFocus = trigger; this.selected = id; this.refreshInspector(); this.dialog.showModal();
    this.modelPreview?.destroy(); this.modelPreview = undefined;
    try { this.modelPreview = new VesselModelPreview(this.dialog.querySelector('.pk-board-model-preview')!, this.markers.get(id)!.participant.payload,
      available => this.setPreviewAvailability(available)); }
    catch { /* The portrait and all measurements remain usable without WebGL. */ }
    this.setPreviewAvailability(!!this.modelPreview);
    this.dialog.querySelectorAll<HTMLElement>('[data-view]')!.forEach(button => {
      if (button.dataset.view !== 'reset') button.setAttribute('aria-pressed', String(button.dataset.view === 'figure'));
    });
    this.dialog.scrollTop = 0;
  }

  private setPreviewAvailability(available: boolean): void {
    const preview = this.dialog.querySelector<HTMLElement>('.pk-board-model-preview')!;
    const controls = this.dialog.querySelector<HTMLElement>('.pk-board-model-tools')!;
    const needsFocus = !available && (preview.contains(document.activeElement) || controls.contains(document.activeElement));
    this.dialog.querySelector<HTMLImageElement>('.pk-board-agent-portrait')!.hidden = available;
    preview.hidden = !available;
    this.dialog.querySelector<HTMLElement>('.pk-board-model-hint')!.hidden = !available;
    controls.hidden = !available;
    const status = this.dialog.querySelector<HTMLElement>('.pk-board-model-status')!;
    status.hidden = available;
    status.textContent = available ? '' : '3D preview unavailable. Portrait and live measurements remain available.';
    if (needsFocus) this.dialog.querySelector<HTMLButtonElement>('.pk-board-agent-close')!.focus();
  }

  private refreshRoster(): void {
    this.rosterDialog.querySelector('h2')!.textContent = this.replay ? 'Agents in this replay' : 'Agents playing now';
    const desired = new Set(this.markers.keys());
    for (const [id, button] of this.rosterRows) if (!desired.has(id)) {
      if (button === document.activeElement) this.rosterDialog.querySelector<HTMLButtonElement>('.pk-board-agent-close')!.focus();
      button.remove(); this.rosterRows.delete(id);
    }
    for (const [id, marker] of this.markers) {
      let button = this.rosterRows.get(id);
      if (!button) {
        button = document.createElement('button'); button.type = 'button'; button.className = 'pk-board-roster-row';
        const portrait = document.createElement('img'); portrait.width = portrait.height = 40;
        button.append(portrait, document.createElement('span'));
        button.onclick = () => this.inspect(id, button!);
        this.rosterRows.set(id, button); this.rosterDialog.querySelector('.pk-board-roster-list')!.append(button);
      }
      const { payload, zoneId, score, round } = marker.participant;
      const view = presentVesselInspector(payload);
      button.style.setProperty('--faction', FACTION_HEX_COLORS[payload.faction]);
      button.querySelector('span')!.textContent = `${payload.handle} · ${payload.factionName} · ${boardZoneName(zoneId)}\n${view.ovr} ${view.catalogRatings ? 'Catalog' : 'OVR'} · Pentacle score ${score ?? '—'} · ${round.activity}`;
      updateVesselPortrait(button.querySelector('img')!, presentVessel(payload));
    }
    const teams = new Map<number, string>();
    for (const marker of this.markers.values()) teams.set(marker.participant.payload.faction, marker.participant.payload.factionName);
    this.rosterDialog.querySelector('.pk-board-team-key')!.replaceChildren(...[...teams].sort(([a],[b]) => a - b).map(([faction, name]) => {
      const item = document.createElement('span'); item.textContent = name;
      item.style.setProperty('--faction', FACTION_HEX_COLORS[faction]); return item;
    }));
    this.rosterDialog.querySelector('.pk-board-roster-empty')!.textContent = this.markers.size ? ''
      : this.source === 'live' ? 'No historical agents are currently seated at active tables.' : 'Waiting for live game seats.';
  }

  private removeMarker(id: string, marker: Marker): void {
    if (this.selected === id) {
      this.returnFocus = this.rosterDialog.open ? this.rosterDialog.querySelector<HTMLButtonElement>('.pk-board-agent-close')! : this.visibilityButton;
      this.selected = null; this.dialog.close();
    }
    if (marker.avatar) { this.scene.remove(marker.avatar); disposeVesselAvatar(marker.avatar); }
    const wasFocused = document.activeElement === marker.button;
    marker.button.remove(); this.markers.delete(id);
    if (wasFocused) this.visibilityButton.focus();

  }

  private refreshInspector(): void {
    const marker = this.selected === null ? undefined : this.markers.get(this.selected);
    if (!marker) return;
    const { payload, zoneId, tableId, seatId, score, round } = marker.participant;
    const view = presentVesselInspector(payload);
    this.modelPreview?.update(payload);
    this.dialog.style.setProperty('--faction', FACTION_HEX_COLORS[payload.faction]);
    this.dialog.querySelector('h2')!.textContent = payload.handle;
    this.dialog.querySelector('.pk-board-agent-territory')!.textContent = `${boardZoneName(zoneId)} · Table ${tableId} · Seat ${seatId}`;
    this.dialog.querySelector('.pk-board-agent-faction')!.textContent = `${payload.factionName} faction`;
    this.dialog.querySelector('.pk-board-agent-source')!.textContent = `${this.replay ? 'Replay participant · current profile ratings' : marker.participant.observation==='last-seen'?'Last observed participant · completed round':'Live participant'} · ${view.sourceLabel} · ${view.snapshotLabel}`;
    this.dialog.querySelector('.pk-board-agent-role')!.textContent = this.replay ? 'Recorded historical participant. Playback does not change the live game. Final scores appear at the end.' : marker.participant.observation==='last-seen'?'Last recorded at this zone; this is not an active seat.':'Historical agent participating at this zone’s game table.';
    this.dialog.querySelector('.pk-board-round-watch')!.textContent = this.replay||marker.participant.observation==='last-seen' ? 'View round results' : 'Watch table';
    this.dialog.querySelector('.pk-board-round-play')!.textContent = 'Play practice here';
    this.dialog.querySelector('.pk-board-round-title')!.textContent = `${this.replay ? 'Replay · ' : ''}Round ${round.index ?? '—'} · ${round.phase === 'mustering' ? 'Mustering' : round.phase === 'complete' ? 'Complete' : `Trick ${round.currentTrick ?? '—'} / 12`}`;
    this.dialog.querySelector('.pk-board-round-activity')!.textContent = round.activity;
    const progress = this.dialog.querySelector<HTMLProgressElement>('.pk-board-round progress')!;
    if (round.completed === null) progress.removeAttribute('value'); else progress.value = round.completed;
    progress.setAttribute('aria-valuetext', round.completed === null ? 'Syncing round' : `${round.completed} of 12 tricks confirmed`);
    this.dialog.querySelector('.pk-board-round-detail')!.textContent = `Trump: ${round.trump} · ${round.completed ?? '—'} ${round.completed === 1 ? 'trick' : 'tricks'} confirmed`;
    const note = this.dialog.querySelector<HTMLElement>('.pk-board-agent-baseline-note')!;
    note.textContent = view.baselineNote; note.hidden = !view.baselineNote;
    this.dialog.querySelectorAll<HTMLImageElement>('.pk-board-profile-portrait, .pk-board-agent-portrait')
      .forEach(portrait => updateVesselPortrait(portrait, view));
    const metrics = this.dialog.querySelector('dl')!;
    const ratingTag = view.catalogRatings ? 'Catalog' : '';
    const elementTag = view.catalogElements ? 'Catalog' : '';
    const values: Array<[string, string, string?, string?]> = [
      ['Pentacle score', score === null ? '—' : String(score)], ['Overall', view.ovr, ratingTag], ['Archetype', view.archetype, ratingTag],
      ['Tricks won', String(round.tricksWon ?? '—')], ['Captured Pentacles', String(round.counters ?? '—')], ['Meld Pentacles', String(round.melds ?? '—')],
      ['Last card', round.lastPlay ? `${round.lastPlay.card} · trick ${round.lastPlay.trick}` : 'No observed play'],
      ...SACRED_STAT_KEYS.map(key => [key, view.ratings ? String(view.ratings[key]) : '—', ratingTag] as [string, string, string]),
      ['Surge', view.surge ? `${view.surge.meter}%` : 'Awaiting live sky'],
      ['Seals', view.seals ? `${view.seals.length} ${view.catalogElements ? 'baseline' : 'earned'}` : 'Awaiting live ledger', elementTag,
        view.seals?.map(seal => `${seal.name} · ${seal.tier}`).join('\n')],
      ...Object.keys(payload.esms).map(key => [key, view.esms ? formatVesselBalance(view.esms[key as keyof typeof view.esms]) : 'Awaiting live ledger', elementTag] as [string, string, string])];
    metrics.replaceChildren(...values.map(([label, value, source, detail]) => {
      const pair = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = label; dd.textContent = value;
      if (source) { const tag = document.createElement('span'); tag.className = 'pk-board-metric-source'; tag.textContent = source; dt.append(tag); }
      if (detail) { const description = document.createElement('small'); description.className = 'pk-board-seal-names'; description.textContent = detail; dd.append(description); }
      if (label === 'Seals' && detail) pair.className = 'pk-board-seals-metric';
      pair.append(dt, dd); return pair;
    }));
  }

  /** Called after the SVG projection, so there is no second camera or animation clock. */
  renderFrame(frame: BoardAvatarFrame): void {
    if (this.destroyed) return;
    const welcome = document.getElementById('onboarding-overlay');
    const covered = !!document.querySelector('dialog[open]') || document.body.classList.contains('alchm-open')
      || !!(welcome && welcome.style.display !== 'none');
    if (this.replay?.playing) {
      const canAdvance = frame.enabled && this.visible && this.intersecting && !document.hidden && !covered;
      if (!canAdvance) this.replay.lastStep = 0;
      else if (!this.replay.lastStep) this.replay.lastStep = frame.time;
      else if (frame.time - this.replay.lastStep >= 1100) this.seekReplay(this.replay.cursor + 1, true);
    }
    this.enabled = frame.enabled;
    this.root.hidden = !this.visible || !frame.enabled;
    this.controls.hidden = !frame.enabled;
    const deploying = frame.deploying || this.dragging;
    this.root.classList.toggle('pk-board-deploying', deploying);
    if (!frame.enabled) { this.dialog.close(); this.rosterDialog.close(); }
    if (window.devicePixelRatio !== this.density) this.resize();
    if (this.dialog.open && frame.time - this.inspectorTime > 1000) { this.inspectorTime = frame.time; this.refreshInspector(); }
    const selectedMarker = this.selected ? this.markers.get(this.selected) : undefined;
    if (this.dialog.open) {
      const reaction = selectedMarker?.reaction;
      this.modelPreview?.render(frame.time, this.motion.matches, reaction && frame.time < reaction.until ? reaction : undefined);
    }
    const drawable = this.visible && frame.enabled && this.intersecting && !document.hidden && !covered && this.width > 0 && this.height > 0;
    const anchors = [...this.directions].map(([id, p]) => {
      const marker=this.markers.get(id),travel=marker?.travel;
      const progress=travel?(frame.time-travel.start)/1200:1;
      const point=travel&&!this.motion.matches?boardTravelPoint(travel.from,travel.to,progress):p;
      if(marker&&travel&&(progress>=1||this.motion.matches))marker.travel=undefined;
      return{id,count:p.count,...frame.project(point.alt,point.az)};
    });
    const projection = `${frame.scale}:${anchors.map(p => `${p.id}:${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(';')}`;
    if (projection !== this.lastProjection) { this.budget.invalidate(); this.lastProjection = projection; }
    const dt = this.lastTime ? Math.min(0.1, (frame.time - this.lastTime) / 1000) : 0;
    this.lastTime = frame.time;
    if (!this.budget.shouldRender(frame.time, !this.motion.matches, drawable)) return;
    const { left, top, unit } = boardViewport(this.width, this.height);
    const nameAnchors: Parameters<typeof boardNameplateIds>[0] = [];
    for (const anchor of anchors) {
      const marker = this.markers.get(anchor.id);
      if (!marker) continue;
      const onMap = [anchor.x, anchor.y].every(Number.isFinite) && anchor.x > 10 && anchor.x < 590 && anchor.y > 60 && anchor.y < 555;
      const crowded = anchor.count > 1;
      marker.button.classList.toggle('pk-board-agent-crowded', crowded);
      const avatarScale = (anchor.count > 3 ? 19 : anchor.count > 1 ? 22 : 27) * Math.min(2.2, Math.max(0.85, frame.scale));
      marker.button.hidden = !onMap;
      marker.button.disabled = deploying;
      const reaction = marker.reaction && frame.time < marker.reaction.until ? marker.reaction : undefined;
      if (!reaction) marker.reaction = undefined;
      marker.button.dataset.reaction = reaction?.state ?? '';
      marker.button.style.left = `${left + anchor.x * unit}px`;
      marker.button.style.top = `${top + anchor.y * unit}px`;
      marker.button.style.width = `${Math.max(28, avatarScale * 1.8 * unit)}px`;
      marker.button.style.height = `${Math.max(44, avatarScale * 3.1 * unit)}px`;
      const nameWidth = crowded ? Math.min(90, Math.max(60, 68 * frame.scale * unit)) : 118;
      marker.button.style.setProperty('--name-width', `${nameWidth}px`);
      if (onMap) nameAnchors.push({ id: anchor.id, x: left + anchor.x * unit, y: top + anchor.y * unit,
        width: nameWidth + 8, priority: !!reaction || marker.button === document.activeElement || marker.button.matches(':hover') });
      if (marker.avatar) {
        marker.avatar.visible = onMap;
        marker.avatar.position.set(anchor.x - 300, 300 - anchor.y, 0);
        marker.avatar.scale.setScalar(avatarScale);
        marker.avatar.userData.attackElementOverride = reaction?.element;
        // Reduced motion gets the current static pose without repetitive animation.
        updateVesselAvatarAnimation(marker.avatar, this.motion.matches ? 1 : dt,
          this.motion.matches ? 0 : reaction ? (frame.time - reaction.start) / 1000 : frame.time / 1000,
          this.motion.matches ? 'idle' : marker.travel?'travel':reaction?.state ?? 'idle');
      }
    }
    const visibleNames = boardNameplateIds(nameAnchors);
    for (const [id, marker] of this.markers) marker.button.classList.toggle('pk-board-name-suppressed', !visibleNames.has(id));
    if (this.renderer && !this.lost) this.renderer.render(this.scene, this.camera);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true; this.feed.destroy(); this.reviewFeed?.destroy(); this.playerGuide?.destroy(); this.reviewLoadVersion++; this.observer.disconnect(); this.visibilityObserver.disconnect();
    document.removeEventListener('dragstart', this.dragStart);
    document.removeEventListener('dragend', this.dragEnd);
    document.removeEventListener('drop', this.dragEnd);
    this.dialog.close();
    this.modelPreview?.destroy(); this.modelPreview = undefined;
    for (const [id, marker] of this.markers) this.removeMarker(id, marker);
    this.renderer?.domElement.removeEventListener('webglcontextlost', this.contextLost);
    this.renderer?.domElement.removeEventListener('webglcontextrestored', this.contextRestored);
    this.scene.environment = null; this.studio?.dispose();
    this.renderer?.dispose(); this.renderer?.forceContextLoss();
    this.rosterDialog.close(); this.rosterDialog.remove(); this.rosterRows.clear();
    this.reviewDialog.close(); this.reviewDialog.remove();
    this.reviewSelection = undefined; this.reviewedRecording = undefined; this.reviewedReplay = undefined;
    this.replay = undefined; this.latestReplay = undefined;
    this.host.classList.remove('pk-board-small-host', 'pk-board-replaying');
    this.root.remove(); this.controls.remove(); this.dialog.remove();
  }
}
