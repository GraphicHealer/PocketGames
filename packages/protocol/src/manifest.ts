import { z } from 'zod';

/**
 * Build-time game manifest. Each game ships one as games/<id>/game.json.
 * The static site registry and the server module registry are both derived
 * from these manifests, so the shape is shared client/server contract.
 */
export const gameManifestSchema = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]*$/, 'lowercase letters, digits and hyphens only')
    .min(2)
    .max(48),
  titleKey: z.string().min(1),
  descriptionKey: z.string().min(1),
  /** SVG icon file inside the game directory, e.g. "icon.svg". */
  icon: z.string().regex(/^[a-z0-9][a-z0-9-]*\.svg$/),
  path: z.string().regex(/^\/games\/[a-z0-9][a-z0-9-/]*$/),
  players: z
    .object({
      min: z.number().int().min(1).max(32),
      max: z.number().int().min(1).max(32),
    })
    .refine((p) => p.min <= p.max, { message: 'players.min must be <= players.max' }),
  offline: z.boolean(),
  multiplayer: z.boolean(),
  highScores: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        /**
         * Ranking direction: 'desc' is points-style (more is better),
         * 'asc' is time-trial-style (less is better). Half of all casual
         * games — racing, golf, speedruns — are asc.
         */
        direction: z.enum(['asc', 'desc']).default('desc'),
        /**
         * Display format. 'time' treats the score as integer milliseconds
         * and renders m:ss.t; 'integer' is a plain localized number.
         */
        format: z.enum(['integer', 'time']).default('integer'),
      }),
    )
    .default([]),
  /**
   * Display labels for the outcome keys the server module reports through
   * finishRoom. The vocabulary is the game's own; declaring labels here
   * keeps every renderer (stats dashboard and beyond) free of
   * game-specific knowledge.
   */
  outcomeLabels: z.record(z.string(), z.string()).optional(),
  version: z.number().int().min(1),
  /**
   * Games under construction stay off the menu. Their routes still build so
   * development can reach them directly, but hidden games are not listed.
   */
  hidden: z.boolean().optional(),
});

export type GameManifest = z.infer<typeof gameManifestSchema>;

/** Entry in the generated static-site registry (games.json). */
export const registryEntrySchema = gameManifestSchema.extend({
  hasServerModule: z.boolean(),
  /** Icon inlined at build time: no extra requests, always offline-available. */
  iconDataUri: z.string().startsWith('data:image/svg+xml;base64,'),
});

export type RegistryEntry = z.infer<typeof registryEntrySchema>;

export const gameRegistrySchema = z.object({
  generatedAt: z.string(),
  games: z.array(registryEntrySchema),
});

export type GameRegistry = z.infer<typeof gameRegistrySchema>;
