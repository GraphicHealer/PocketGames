export interface KitDecorSpec {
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
}

export interface DiscoveredKit {
  id: string;
  kind: 'seasonal';
  name: string;
  version: number;
  window?: { start: { month: number; day: number }; end: { month: number; day: number } };
  palette?: {
    light: { accent: string; focusRing: string; decorColor: string };
    dark: { accent: string; focusRing: string; decorColor: string };
  };
  decor?: KitDecorSpec[];
  assets: Record<string, string>;
}

export function discoverKits(): { kits: DiscoveredKit[] };
