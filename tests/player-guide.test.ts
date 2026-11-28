import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { setupVesselDomGlobals } from './helpers/vessel-dom';
import { createPlayerGuide } from '../src/lib/agents/player-guide';

let env: ReturnType<typeof setupVesselDomGlobals>;
let guide: ReturnType<typeof createPlayerGuide> | undefined;
beforeEach(() => {
  env = setupVesselDomGlobals();
  const create = env.document.createElement;
  env.document.createElement = (name: string) => {
    const element = create(name);
    if (name.toLowerCase() === 'dialog') {
      element.open = false;
      element.showModal = () => { element.open = true; element.setAttribute('open', ''); };
      element.close = () => {
        element.open = false; element.attrs.delete('open'); element.dispatchEvent({ type: 'close' });
      };
    }
    return element;
  };
});
afterEach(() => { guide?.destroy(); guide = undefined; env.cleanup(); });

describe('Player guide', () => {
  test('supports bounded navigation, reopening and focus return without changing game data', () => {
    const trigger = env.document.createElement('button'); env.document.body.append(trigger); trigger.focus();
    guide = createPlayerGuide(); guide.open(trigger);
    const dialog = env.document.querySelector('dialog');
    const next = dialog.querySelector('[data-guide="next"]');
    const back = dialog.querySelector('[data-guide="back"]');
    expect(dialog.open).toBe(true);
    expect(back.disabled).toBe(true);
    expect(dialog.querySelector('progress').value).toBe('1');
    for (let step = 1; step < 6; step++) next.click();
    expect(next.textContent).toBe('Finish guide');
    expect(dialog.querySelector('progress').value).toBe('6');
    back.click();
    expect(dialog.querySelector('progress').value).toBe('5');
    dialog.querySelector('[data-guide="close"]').click();
    expect(dialog.open).toBe(false);
    expect(env.document.activeElement === trigger).toBe(true);
    guide.open(trigger);
    expect(dialog.querySelector('progress').value).toBe('5');
    dialog.querySelector('[data-guide="restart"]').click();
    expect(dialog.querySelector('progress').value).toBe('1');
    guide.destroy(); guide.open(trigger);
    expect(env.document.querySelector('dialog')).toBeNull();
  });

  test('opens practice or recent matches only on an explicit action and validates the selected territory', async () => {
    let zone = 5, reviews = 0;
    const practice: number[] = [];
    guide = createPlayerGuide({ getZoneId: () => zone, onPractice: selected => { practice.push(selected); }, onReview: () => { reviews++; } });
    guide.open();
    const dialog = env.document.querySelector('dialog');
    expect(practice).toHaveLength(0); expect(reviews).toBe(0);
    dialog.querySelector('[data-guide="practice"]').click();
    await Promise.resolve();
    expect(practice).toEqual([5]); expect(dialog.open).toBe(false);
    zone = 99; guide.open();
    dialog.querySelector('[data-guide="practice"]').click();
    await Promise.resolve();
    expect(practice).toEqual([5, 0]);
    guide.open();
    const next = dialog.querySelector('[data-guide="next"]');
    for (let step = 1; step < 6; step++) next.click();
    expect(dialog.querySelector('[data-guide="review"]').hidden).toBe(false);
    dialog.querySelector('[data-guide="review"]').click();
    await Promise.resolve();
    expect(reviews).toBe(1); expect(dialog.open).toBe(false);
  });

  test('explains practice isolation, round length, scoring and confirmed results', () => {
    guide = createPlayerGuide(); guide.open();
    const dialog = env.document.querySelector('dialog');
    expect(dialog.textContent).toContain('Practice does not spend your live cards');
    expect(dialog.textContent).toContain('Continue to trick');
    expect(dialog.textContent).toContain('large hand cards stay at the bottom');
    expect(dialog.textContent).toContain('swipe or scroll sideways');
    expect(dialog.textContent).toContain('review and Continue to trick controls at the bottom');
    expect(dialog.textContent).toContain('Essence, Spirit, Matter, and Substance');
    expect(dialog.textContent).toContain('Only your wins add');
    const next = dialog.querySelector('[data-guide="next"]');
    next.click();
    expect(dialog.textContent).toContain('eleven territories');
    next.click();
    expect(dialog.textContent).toContain('does not guarantee a seat');
    next.click();
    expect(dialog.textContent).toContain('Twelve tricks make a complete round');
    next.click();
    expect(dialog.textContent).toContain('Pentacle score = captured Pentacles + meld Pentacles');
    expect(dialog.textContent).toContain('already included in captured Pentacles once');
    expect(dialog.textContent).toContain('do not add directly to your entry or prize wallet');
    expect(dialog.textContent).toContain('Open Spoils');
    expect(dialog.textContent).toContain('resources actually credited');
    next.click();
    expect(dialog.textContent).toContain('all 12 tricks');
    expect(dialog.textContent).toContain('Retry same deal restores the frozen hands and sky');
    expect(dialog.textContent).toContain('confirmed winning card');
    expect(dialog.textContent).toContain('Match results returns to the scoreboard');
    expect(dialog.textContent).toContain('Shared recordings are retained for seven days');
    expect(dialog.textContent).toContain('private reasoning');
  });
});
