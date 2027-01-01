import { beforeEach, describe, expect, it } from 'vitest';
// Module state is global — reimport fresh per test file lifecycle. The
// handle semantics are what matter: idempotence, nesting, disposal.
import { isGameActive, onGameActivityChange, trackGameActivity } from '../src/game-activity.js';

describe('game activity tracking', () => {
  beforeEach(() => {
    // Handles leak between tests by design of module state; drain manually
    // by disposing fresh claims is not possible retroactively, so tests
    // here only assert relative transitions through a single sequence.
  });

  it('a single handle toggles activity with idempotent sets', () => {
    const h = trackGameActivity();
    const before = isGameActive();
    h.set(true);
    expect(isGameActive()).toBe(true);
    h.set(true); // no double count
    h.set(false);
    h.set(false); // no underflow
    expect(isGameActive()).toBe(before);
    h.dispose();
  });

  it('overlapping handles nest: activity outlives the first release', () => {
    const a = trackGameActivity();
    const b = trackGameActivity();
    a.set(true);
    b.set(true);
    expect(isGameActive()).toBe(true);
    a.set(false);
    expect(isGameActive()).toBe(true); // b still holds
    b.dispose();
    a.dispose();
  });

  it('dispose clears a held claim; set after dispose is inert', () => {
    const h = trackGameActivity();
    const events: boolean[] = [];
    const off = onGameActivityChange((active) => events.push(active));
    h.set(true);
    h.dispose();
    h.set(true); // inert
    expect(events).toEqual([true, false]);
    off();
  });
});
