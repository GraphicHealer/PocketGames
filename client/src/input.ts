/**
 * Input adaptation: capability-based experience classes, never device or
 * user-agent detection. Three classes cover the design space:
 *
 *  - precision: fine pointer with hover (mouse, trackpad, stylus on desktop)
 *  - large-touch: coarse primary pointer on a larger screen (tablets)
 *  - compact-touch: coarse primary pointer on a small screen (phones)
 *
 * The class is independent from layout width: it derives from pointer and
 * hover media queries, with screen size only separating compact from large
 * touch. Hybrid devices (touch laptop, tablet with mouse) resolve by their
 * primary pointer; the active pointer type is also tracked so interactions
 * can adapt to what the hand is actually doing right now.
 */
export type InputClass = 'precision' | 'large-touch' | 'compact-touch';
export type ActivePointerType = 'mouse' | 'touch' | 'pen' | null;

const LARGE_TOUCH_MIN_DIMENSION_PX = 700;

function computeClass(): InputClass {
  const coarsePrimary = window.matchMedia('(pointer: coarse)').matches;
  if (!coarsePrimary) return 'precision';
  const smallestScreenDimension = Math.min(window.screen.width, window.screen.height);
  return smallestScreenDimension >= LARGE_TOUCH_MIN_DIMENSION_PX ? 'large-touch' : 'compact-touch';
}

let activePointerType: ActivePointerType = null;

export function currentInputClass(): InputClass {
  return computeClass();
}

export function currentPointerType(): ActivePointerType {
  return activePointerType;
}

export function applyInputClass(): void {
  document.documentElement.dataset['input'] = computeClass();
}

/**
 * Initialize input adaptation: sets the data-input attribute for CSS,
 * re-evaluates when capabilities change (rotation, docked tablet, attached
 * mouse) and tracks the live pointer type for per-interaction adaptation.
 */
export function initInput(): void {
  applyInputClass();
  for (const query of ['(pointer: coarse)', '(pointer: fine)', '(any-pointer: fine)']) {
    window.matchMedia(query).addEventListener('change', applyInputClass);
  }
  window.addEventListener('resize', applyInputClass);
  window.addEventListener(
    'pointerdown',
    (event) => {
      activePointerType = event.pointerType as ActivePointerType;
    },
    { passive: true, capture: true },
  );
}
