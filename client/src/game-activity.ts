/**
 * Game-activity tracking for the update flow. A round in progress must
 * never be reloaded out from under the player, but the moment it ends an
 * waiting update should apply. Games declare activity with a handle:
 * set(true) entering a round, set(false) when it ends or the screen is
 * left. Handles nest — overlapping rounds across tabs of one screen or
 * mis-paired transitions cannot strand the count.
 */

type Listener = (active: boolean) => void;

let depth = 0;
const listeners = new Set<Listener>();

export function isGameActive(): boolean {
  return depth > 0;
}

export function onGameActivityChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function adjust(delta: number): void {
  const before = depth > 0;
  depth = Math.max(0, depth + delta);
  const after = depth > 0;
  if (before !== after) for (const listener of listeners) listener(after);
}

export interface ActivityHandle {
  /** Idempotent: only transitions move the count. */
  set(active: boolean): void;
  /** Release the handle, clearing any active claim it still holds. */
  dispose(): void;
}

export function trackGameActivity(): ActivityHandle {
  let held = false;
  let disposed = false;
  return {
    set(active) {
      if (disposed || active === held) return;
      held = active;
      adjust(active ? 1 : -1);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (held) adjust(-1);
      held = false;
    },
  };
}
