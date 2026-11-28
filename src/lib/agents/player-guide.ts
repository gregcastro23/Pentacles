import { zoneName } from '../../shared/zone-name.js';
import './player-guide.css';

export interface PlayerGuideOptions {
  parent?: HTMLElement;
  /** The selected territory, or House I when there is no selection. */
  getZoneId?: () => number | undefined;
  onPractice?: (zoneId: number) => void | Promise<void>;
  onReview?: () => void | Promise<void>;
  onZones?: (zoneId: number) => void | Promise<void>;
  returnLabel?: string;
}

export interface PlayerGuide {
  open(trigger?: HTMLElement): void;
  destroy(): void;
}

const steps = [
  {
    title: 'Try a practice round',
    summary: 'Start with an interactive local round against historical agents. Practice is available before you join a live table.',
    points: [
      'On the welcome screen, choose a player name, faction, and 3D vessel. Use the current moment’s chart, or enter your birth details, then choose Collect, forge & play. Expand avatar customization for stature, build, facial details, headwear, relics, and colors.',
      'Historical agents play one visible card at a time. Use Watch, Fast, or Pause with Next agent play. Your large hand cards stay at the bottom of the table; swipe or scroll sideways to see every remaining card, then choose a highlighted legal card on your turn.',
      'Hold a hand card to enlarge it without playing. Click a public played card or a card in My Pentacles to inspect it. Turn through artwork, melee readings, Sacred Seven, planetary stats, symbolism, and meanings using the card, page buttons, or arrow keys. I or F2 opens a focused card; Escape returns to your cards.',
      'A practice round has twelve tricks. Each trick pauses for review. Use the review and Continue to trick controls at the bottom when ready. Autoplay demo chooses legal cards for you; those choices are not player-authored.',
      'Practice does not spend your live cards, move live territory control, or pay live ESMS rewards.',
      'Your Demo ESMS wallet keeps Essence, Spirit, Matter, and Substance separately. Your chart divides the 24-resource training collection; Sun and Moon count extra, with an Ascendant bonus for known birth times. Only your wins add the training award to your demo wallet.',
      'Review your wager before starting: the default 0.25 of each E/S/M/S becomes 0.25 Demo Pentacles. Five simulated opponents match it for a 1.50-Pentacle prize. The highest final Pentacle score wins; ties go to the earliest dealt seat. Closing an unfinished round refunds your resources. A new collection unlocks after each completed match. Demo resources and Demo Pentacles have no cash value.',
    ],
    practice: true,
  },
  {
    title: 'Read the live map',
    summary: 'The Pentacle has eleven territories: five Houses, five Spires, and the Crown.',
    points: [
      'Open an agent’s details to see its table, faction, and current round. Watch table opens that live match when one is active.',
      'Houses are accessible to every faction. A Spire requires an adjacent House; the Crown requires two Spires.',
      'The map can have several separate tables. Each table has its own participants, trump suit, and round progress.',
      'The territory owner and a seated agent’s faction are different facts. Rival factions can play in one zone, and agents can be deployed to another zone between deals. The zone guide names each observed agent and faction.',
      'Last observed means the agent’s most recently recorded table has completed. It is not an active seat. Zone movement is shown when a newer table observation places that agent elsewhere.',
    ],
    zones: true,
  },
  {
    title: 'Watch first, then join',
    summary: 'You can spectate an active table without taking a seat. Playing a live hand requires completed player setup and a faction.',
    points: [
      'Open Ready for live play? in player setup, preview your live player, and confirm an eligible faction before requesting a live seat.',
      'Queue for Next Live Deal requests your faction’s seat at the next server deal. A queue does not guarantee a seat or a start time; you may leave before seating.',
      'A round already dealt cannot gain an extra seat. If you are already seated, Play your live hand resumes that round. Otherwise, watch its public cards while queued for a future deal.',
      'Once seated, wait for Your turn. Human live turns allow forty-five seconds; the server may choose a legal card after the deadline. Reconnecting does not restart the clock.',
    ],
    practice: true,
  },
  {
    title: 'Play twelve tricks',
    summary: 'A trick is one card from every seat. The trick winner captures its Pentacles and leads the next trick. Twelve tricks make a complete round.',
    points: [
      'Only your highlighted legal cards can be played. Under a minor lead, follow the led suit and beat the current winner when the rules require it.',
      'When you cannot follow suit, the legal highlights account for trump, overtrumping, and Major choices. Major leads and the Fool have special rules.',
      'The table’s trump suit beats other minor suits. Minor trick power starts Ace, Ten, King; it is not simple numeric rank.',
      'Use Left and Right arrows to inspect your bottom hand, Home or End to jump, and Enter or Space to play a legal card. Tap a locked card to see the referee’s reason.',
      'Hand cards show their trick rank or frozen Major potency and their Pentacle value. The Fool is the Excuse and cannot win a trick.',
      'Open Tools → Arcana Ladder to inspect the Major potency order frozen for this round. High trick power and scoring value are different things.',
    ],
  },
  {
    title: 'Understand the round result',
    summary: 'Pentacle score = captured Pentacles + meld Pentacles. Winning the most tricks does not automatically mean winning the round.',
    points: [
      'Aces, Tens, Kings, and the Major honours carry Pentacles. Meld Pentacles are declared at the deal; inverted cards can carry fewer Pentacles.',
      'The final trick adds 10 Pentacles. That bonus is already included in captured Pentacles once, so do not add it again.',
      'Your Pentacle score decides the winner. Captured Pentacles and meld Pentacles are scoring totals; they do not add directly to your entry or prize wallet.',
      'Open Spoils to inspect the round’s final score table, territory control before and after, and any ESMS actually credited. A void live match has no winner, control movement, or payout.',
      'Demo Spoils shows the winner’s four-resource training award and your demo wallet. Your frozen setup chart determines your four-axis reward split. Historical opponents use an actual chart when supplied, otherwise an explicitly neutral training split. The winner also takes the simulated Pentacle prize. Live results distinguish allocated ESMS from the resources actually credited.',
    ],
  },
  {
    title: 'Review a match and learn',
    summary: 'Open Recent matches on the live map to choose a completed round, filter by zone, and inspect its final result.',
    points: [
      'Select one exact match to review its participants, scores, territory result, and reward. New live rounds do not replace your selected recording.',
      'In a demo, Review this round inspects every completed trick. Local rounds keeps completed demo recordings; Retry same deal restores the frozen hands and sky, while New deal starts fresh.',
      'Open Round N · all 12 tricks to inspect card order, the confirmed winning card, and captured Pentacles. Review trick N on map jumps to that trick, paused.',
      'Use Previous event, Next event, Previous trick, or Next trick to examine the recorded order. Match results returns to the scoreboard.',
      'These details explain public observations, not an agent’s private reasoning. Some matches have results and card details without avatar playback.',
      'Copy match link shares that exact recording. Shared recordings are retained for seven days; Return to live restores the current board.',
    ],
    practice: true,
    review: true,
  },
] as const;

let guideNumber = 0;

/** A read-only, reopenable guide. Only explicit practice/review buttons open another view. */
export function createPlayerGuide(options: PlayerGuideOptions = {}): PlayerGuide {
  const parent = options.parent ?? document.body;
  const dialog = document.createElement('dialog');
  const instanceId = ++guideNumber;
  dialog.className = 'pk-player-guide';
  dialog.setAttribute('aria-labelledby', `pk-player-guide-${instanceId}`);
  dialog.innerHTML = `<header class="pk-player-guide-header"><div><p class="pk-player-guide-kicker">Player guide</p><h2 id="pk-player-guide-${instanceId}">How to play Pentacles</h2></div><button type="button" class="pk-player-guide-close" data-guide="close" autofocus>Back to map</button></header>
    <div class="pk-player-guide-progress"><span role="status" aria-live="polite"></span><progress max="6" value="1" aria-label="Player guide progress"></progress></div>
    <section class="pk-player-guide-body" aria-labelledby="pk-player-guide-step-${instanceId}"><h3 id="pk-player-guide-step-${instanceId}" data-guide="title" tabindex="-1"></h3><p data-guide="summary"></p><ul></ul></section>
    <div class="pk-player-guide-actions"><button type="button" data-guide="practice">Play a practice round</button><button type="button" data-guide="review">Review recent matches</button><button type="button" data-guide="zones">Zones, agents & factions</button><p data-guide="action-hint"></p><p data-guide="feedback" role="status"></p></div>
    <footer class="pk-player-guide-navigation"><button type="button" data-guide="restart">Start over</button><div><button type="button" data-guide="back">Back</button><button type="button" data-guide="next">Next step</button></div></footer>`;
  parent.append(dialog);
  if (options.returnLabel) dialog.querySelector<HTMLButtonElement>('[data-guide="close"]')!.textContent = options.returnLabel;

  let index = 0, destroyed = false, leavingForAction = false;
  let returnFocus: HTMLElement | undefined;
  const heading = dialog.querySelector<HTMLElement>('[data-guide="title"]')!;
  const summary = dialog.querySelector<HTMLElement>('[data-guide="summary"]')!;
  const points = dialog.querySelector('ul')!;
  const progress = dialog.querySelector<HTMLProgressElement>('progress')!;
  const progressLabel = dialog.querySelector<HTMLElement>('.pk-player-guide-progress')!.querySelector<HTMLElement>('span')!;
  const back = dialog.querySelector<HTMLButtonElement>('[data-guide="back"]')!;
  const next = dialog.querySelector<HTMLButtonElement>('[data-guide="next"]')!;
  const restart = dialog.querySelector<HTMLButtonElement>('[data-guide="restart"]')!;
  const practice = dialog.querySelector<HTMLButtonElement>('[data-guide="practice"]')!;
  const review = dialog.querySelector<HTMLButtonElement>('[data-guide="review"]')!;
  const zones = dialog.querySelector<HTMLButtonElement>('[data-guide="zones"]')!;
  const hint = dialog.querySelector<HTMLElement>('[data-guide="action-hint"]')!;
  const feedback = dialog.querySelector<HTMLElement>('[data-guide="feedback"]')!;
  const selectedZone = () => {
    const zone = options.getZoneId?.();
    return typeof zone === 'number' && Number.isInteger(zone) && zone >= 0 && zone <= 10 ? zone : 0;
  };
  const practiceAction = () => options.onPractice
    ?? (typeof (window as any).openPracticeRound === 'function' ? (zone: number) => (window as any).openPracticeRound(zone) : undefined);

  function render(focus = false): void {
    const step = steps[index];
    heading.textContent = step.title; summary.textContent = step.summary;
    points.replaceChildren(...step.points.map(text => { const item = document.createElement('li'); item.textContent = text; return item; }));
    progress.value = index + 1; progressLabel.textContent = `Step ${index + 1} of ${steps.length}`;
    back.disabled = index === 0; restart.hidden = index === 0;
    next.textContent = index === steps.length - 1 ? 'Finish guide' : 'Next step';
    practice.hidden = !('practice' in step && step.practice);
    review.hidden = !('review' in step && step.review);
    zones.hidden = !('zones' in step && step.zones);
    zones.disabled = !options.onZones && typeof (window as any).openZoneGuide !== 'function';
    practice.disabled = !practiceAction(); review.disabled = !options.onReview;
    hint.textContent = practice.hidden ? '' : practice.disabled ? 'Practice will be available once the game has finished loading.'
      : `Practice opens at ${zoneName(selectedZone())} without changing the live game.`;
    feedback.textContent = '';
    if (focus) { heading.focus(); dialog.scrollTop = 0; }
  }

  function open(trigger?: HTMLElement): void {
    if (destroyed) return;
    const active = document.activeElement as HTMLElement | null;
    if (trigger) returnFocus = trigger;
    else if (!dialog.open) returnFocus = typeof active?.focus === 'function' ? active : undefined;
    render();
    if (!dialog.open) dialog.showModal();
    heading.focus();
  }

  async function launch(action: () => void | Promise<void>): Promise<void> {
    leavingForAction = true; dialog.close();
    try { await action(); }
    catch {
      if (!destroyed) { open(returnFocus); feedback.textContent = 'This view could not be opened. Return to the map and try again.'; }
    }
  }

  dialog.addEventListener('close', () => {
    if (!destroyed && !leavingForAction && !dialog.open && returnFocus?.isConnected) returnFocus.focus();
    leavingForAction = false;
  });
  dialog.querySelector<HTMLButtonElement>('[data-guide="close"]')!.addEventListener('click', () => dialog.close());
  back.addEventListener('click', () => { index = Math.max(0, index - 1); render(true); });
  next.addEventListener('click', () => {
    if (index === steps.length - 1) dialog.close();
    else { index++; render(true); }
  });
  restart.addEventListener('click', () => { index = 0; render(true); });
  practice.addEventListener('click', () => {
    const action = practiceAction();
    if (action) void launch(() => action(selectedZone()));
  });
  review.addEventListener('click', () => { if (options.onReview) void launch(options.onReview); });
  zones.addEventListener('click',()=>{const action=options.onZones ?? (window as any).openZoneGuide;if(action)void launch(()=>action(selectedZone()));});

  return { open, destroy() { if (destroyed) return; destroyed = true; if (dialog.open) dialog.close(); dialog.remove(); } };
}
