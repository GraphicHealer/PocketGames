/**
 * Seasonal engine: interprets the declarative seasonal kits emitted by
 * build-time discovery. Kits are pure data — a date window, a palette and
 * decoration entries — so a new holiday is a new directory in kits/, never
 * an edit here. The engine owns all runtime behavior: which kit is active,
 * how palettes apply and how decorations animate.
 *
 * Everything visual is decorative only: no layout impact, pointer-events
 * none, hidden from assistive technology, static under reduced motion.
 */
import kitsJson from '../generated/kits.json';

export interface SeasonalKit {
  id: string;
  kind: string;
  name: string;
  window?: { start: { month: number; day: number }; end: { month: number; day: number } };
  palette?: {
    light: { accent: string; focusRing: string; decorColor: string };
    dark: { accent: string; focusRing: string; decorColor: string };
  };
  decor?: Array<{
    asset: string;
    motion?: 'fall' | 'drift' | 'twinkle';
    placement?: string;
    count?: number;
    size?: number | [number, number];
    sway?: boolean;
    spin?: boolean;
    slow?: boolean;
    flip?: boolean;
    colors?: string[];
  }>;
  assets: Record<string, string>;
}

const kits = (kitsJson as unknown as { kits: SeasonalKit[] }).kits;

const LAYER_ID = 'seasonal-decor';

// Set by applySeasonalKit on every theme application (page boot), so asset
// helpers below honor the player's seasonal opt-out like everything else.
let seasonalOn = false;
const PALETTE_PROPS = ['--accent', '--focus-ring', '--decor-color'] as const;

/** Day-of-year index for window comparisons, ignoring leap details. */
function dayOfYear(month: number, day: number): number {
  const cum = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  return cum[month - 1]! + day;
}

function inWindow(now: Date, start: { month: number; day: number }, end: { month: number; day: number }): boolean {
  const current = dayOfYear(now.getMonth() + 1, now.getDate());
  const from = dayOfYear(start.month, start.day);
  const to = dayOfYear(end.month, end.day);
  // Windows may wrap the year boundary (christmas: mid-December to Jan 2).
  return from <= to ? current >= from && current <= to : current >= from || current <= to;
}

export function activeSeasonalKit(now: Date = new Date()): SeasonalKit | null {
  for (const kit of kits) {
    if (kit.kind === 'seasonal' && kit.window && inWindow(now, kit.window.start, kit.window.end)) {
      return kit;
    }
  }
  return null;
}

/** Deterministic pseudo-random stream so decoration layouts feel designed. */
function rand(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function numericSize(size: number | [number, number] | undefined, rng: () => number, fallback: number): number {
  if (typeof size === 'number') return size;
  if (Array.isArray(size)) return size[0] + rng() * (size[1] - size[0]);
  return fallback;
}

function renderMotion(kit: SeasonalKit, item: NonNullable<SeasonalKit['decor']>[number], rng: () => number): string {
  const svg = kit.assets[item.asset] ?? '';
  const count = item.count ?? 8;
  let out = '';
  for (let i = 0; i < count; i++) {
    const size = numericSize(item.size, rng, 20);
    const left = rng() * 100;
    const color = item.colors?.length ? item.colors[i % item.colors.length] : null;
    const colorStyle = color ? `color:${color};` : '';
    if (item.motion === 'fall') {
      const duration = (item.slow ? 18 : 9) + rng() * 9;
      const delay = -rng() * 20;
      const opacity = 0.45 + rng() * 0.5;
      const classes = ['decor-item', 'decor-fall'];
      if (item.sway) classes.push('decor-sway');
      if (item.spin) classes.push('decor-spin');
      out += `<span class="${classes.join(' ')}" style="left:${left.toFixed(1)}vw;width:${size.toFixed(0)}px;height:${size.toFixed(0)}px;animation-duration:${duration.toFixed(1)}s;animation-delay:${delay.toFixed(1)}s;opacity:${opacity.toFixed(2)};${colorStyle}">${svg}</span>`;
    } else if (item.motion === 'drift') {
      const duration = (item.slow ? 26 : 14) + rng() * 10;
      const delay = -rng() * 24;
      const top = 5 + rng() * 50;
      out += `<span class="decor-item decor-drift" style="top:${top.toFixed(1)}vh;width:${size.toFixed(0)}px;animation-duration:${duration.toFixed(1)}s;animation-delay:${delay.toFixed(1)}s;${colorStyle}">${svg}</span>`;
    } else {
      const top = rng() * 55;
      const delay = rng() * 4;
      out += `<span class="decor-item decor-twinkle" style="left:${left.toFixed(1)}vw;top:${top.toFixed(1)}vh;width:${size.toFixed(0)}px;height:${size.toFixed(0)}px;animation-delay:${delay.toFixed(1)}s;${colorStyle}">${svg}</span>`;
    }
  }
  return out;
}

function renderPlacement(kit: SeasonalKit, item: NonNullable<SeasonalKit['decor']>[number]): string {
  const svg = kit.assets[item.asset] ?? '';
  const size = typeof item.size === 'number' ? item.size : 64;
  const flip = item.flip ? ' decor-flip' : '';
  return `<span class="decor-placed decor-${item.placement}${flip}" style="width:${size}px">${svg}</span>`;
}

function buildLayer(kit: SeasonalKit): string {
  const rng = rand(42);
  // Order matters: edge pieces first, full-width strips last, so a bottom
  // strip (snowdrift, sand, grass) overlaps object bases and grounds them
  // instead of leaving them floating.
  const items = kit.decor ?? [];
  const motion = items.filter((i) => i.motion);
  const strips = items.filter((i) => !i.motion && (i.placement === 'top' || i.placement === 'bottom'));
  const pieces = items.filter((i) => !i.motion && !strips.includes(i));
  let out = '';
  for (const item of pieces) out += renderPlacement(kit, item);
  for (const item of strips) out += renderPlacement(kit, item);
  for (const item of motion) out += renderMotion(kit, item, rng);
  return out;
}

/** SVG markup for one asset of the active seasonal kit, or null off-season. */
export function seasonalAsset(asset: string): string | null {
  if (!seasonalOn) return null;
  return activeSeasonalKit()?.assets[asset] ?? null;
}

/** The id of the active seasonal kit, or null outside any window. */
export function activeSeasonId(): string | null {
  if (!seasonalOn) return null;
  return activeSeasonalKit()?.id ?? null;
}

/**
 * Applies the active seasonal kit: palette tokens as inline custom
 * properties (they cascade over the stylesheet defaults) and the decoration
 * layer. Called whenever theme or seasonal-enabled state changes.
 */
export function applySeasonalKit(enabled: boolean, theme: 'light' | 'dark'): void {
  seasonalOn = enabled;
  const root = document.documentElement;
  document.getElementById(LAYER_ID)?.remove();
  for (const prop of PALETTE_PROPS) root.style.removeProperty(prop);
  delete root.dataset['season'];

  if (!enabled) return;
  const kit = activeSeasonalKit();
  if (!kit) return;

  root.dataset['season'] = kit.id;
  if (kit.palette) {
    const palette = theme === 'dark' ? kit.palette.dark : kit.palette.light;
    root.style.setProperty('--accent', palette.accent);
    root.style.setProperty('--focus-ring', palette.focusRing);
    root.style.setProperty('--decor-color', palette.decorColor);
  }

  const layer = document.createElement('div');
  layer.id = LAYER_ID;
  layer.setAttribute('aria-hidden', 'true');
  layer.innerHTML = buildLayer(kit);
  document.body.appendChild(layer);
}
