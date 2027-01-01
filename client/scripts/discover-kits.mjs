/**
 * Build-time kit discovery — the same plugin model as games, but for shared
 * resources instead of playable entries.
 *
 * Scans kits/<id>/kit.json, validates the manifest, verifies every referenced
 * asset exists, and writes client/generated/kits.json with asset contents
 * inlined. Seasonal kits declare a date window, a palette and a declarative
 * decoration spec; the client engine interprets them, so adding a holiday is
 * dropping in a directory with no central edits. Future kit kinds (asset
 * packs, shared game systems like cards or board rendering) use the same
 * pipeline as libraries games consume.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const here = dirname(fileURLToPath(import.meta.url));
const clientRoot = resolve(here, '..');
const repoRoot = resolve(clientRoot, '..');

const MOTIONS = ['fall', 'drift', 'twinkle'];
const PLACEMENTS = ['corner-tl', 'corner-tr', 'corner-bl', 'corner-br', 'edge-bl', 'edge-br', 'top', 'bottom'];

const daySchema = z.object({
  month: z.number().int().min(1).max(12),
  day: z.number().int().min(1).max(31),
});

const paletteSchema = z.object({
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  focusRing: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  decorColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});

const decorSchema = z
  .object({
    asset: z.string().regex(/^[\w-]+\.svg$/),
    motion: z.enum(MOTIONS).optional(),
    placement: z.enum(PLACEMENTS).optional(),
    count: z.number().int().min(1).max(64).optional(),
    size: z.union([z.number().min(4).max(400), z.tuple([z.number(), z.number()])]).optional(),
    sway: z.boolean().optional(),
    spin: z.boolean().optional(),
    slow: z.boolean().optional(),
    flip: z.boolean().optional(),
    colors: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/)).max(8).optional(),
  })
  .refine((d) => (d.motion ? !d.placement : !!d.placement), {
    message: 'decor entries are either motion-based or placed, exactly one of motion/placement',
  });

export const kitManifestSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/),
  kind: z.enum(['seasonal']),
  name: z.string().min(1).max(60),
  version: z.number().int().min(1),
  window: z.object({ start: daySchema, end: daySchema }).optional(),
  palette: z.object({ light: paletteSchema, dark: paletteSchema }).optional(),
  decor: z.array(decorSchema).max(24).optional(),
});

export function discoverKits() {
  const kitsDir = join(repoRoot, 'kits');
  const kits = [];
  if (existsSync(kitsDir)) {
    for (const entry of readdirSync(kitsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifestPath = join(kitsDir, entry.name, 'kit.json');
      if (!existsSync(manifestPath)) {
        throw new Error(`kits/${entry.name}: missing kit.json`);
      }
      let raw;
      try {
        raw = JSON.parse(readFileSync(manifestPath, 'utf8'));
      } catch (err) {
        throw new Error(`kits/${entry.name}/kit.json is not valid JSON: ${err.message}`);
      }
      const parsed = kitManifestSchema.safeParse(raw);
      if (!parsed.success) {
        throw new Error(`kits/${entry.name}/kit.json: ${parsed.error.issues[0].path.join('.')} ${parsed.error.issues[0].message}`);
      }
      const manifest = parsed.data;
      if (manifest.id !== entry.name) {
        throw new Error(`kits/${entry.name}: manifest id '${manifest.id}' must match the directory name`);
      }
      if (manifest.kind === 'seasonal' && !manifest.window) {
        throw new Error(`kits/${entry.name}: seasonal kits must declare a date window`);
      }

      // Inline every asset in the kit's assets/ directory — decor-referenced
      // or not, kits double as reusable resource packs for games. Validate
      // that decor entries only reference existing assets.
      const assetsDir = join(kitsDir, entry.name, 'assets');
      const assets = {};
      if (existsSync(assetsDir)) {
        for (const file of readdirSync(assetsDir)) {
          if (!file.endsWith('.svg')) {
            throw new Error(`kits/${entry.name}/assets/${file}: only SVG assets are supported`);
          }
          const content = readFileSync(join(assetsDir, file), 'utf8');
          if (!content.trimStart().startsWith('<svg')) {
            throw new Error(`kits/${entry.name}: assets/${file} is not an SVG document`);
          }
          assets[file] = content;
        }
      }
      for (const item of manifest.decor ?? []) {
        if (!assets[item.asset]) {
          throw new Error(`kits/${entry.name}: decor references missing asset assets/${item.asset}`);
        }
      }
      kits.push({ ...manifest, assets });
    }
  }

  const outDir = join(clientRoot, 'generated');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'kits.json'), JSON.stringify({ kits }, null, 2) + '\n');
  return { kits };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const { kits } = discoverKits();
  console.log(`Discovered ${kits.length} kit(s): ${kits.map((k) => k.id).join(', ') || 'none'}`);
}
