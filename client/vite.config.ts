import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { discoverGames } from './scripts/discover-games.mjs';
import { discoverKits } from './scripts/discover-kits.mjs';

// Discovery runs when the config loads, so both dev and build see the same
// registry and generated per-game pages. GitHub Pages hosts under /<repo>/,
// so BASE_PATH is injected by the Pages workflow; locally it is "/".
const base = process.env.BASE_PATH ?? '/';
const { htmlFiles } = discoverGames();
discoverKits();

export default defineConfig({
  base,
  plugins: [
    VitePWA({
      // Update flow: never auto-activate — an in-progress game must not be
      // reloaded out from under a player. The client prompts instead.
      registerType: 'prompt',
      includeAssets: ['icons/*.png'],
      manifest: {
        name: "G's Pocket Games",
        short_name: "G's Pocket Games",
        description: 'A collection of small games for one device, one couch or the whole internet.',
        theme_color: '#263256',
        background_color: '#263256',
        display: 'standalone',
        start_url: base,
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Precache the whole site: it is small, and full precaching is what
        // makes every game available offline after one visit.
        globPatterns: ['**/*.{js,css,html,svg,png,json,woff2}'],
        // config.json is deployment-specific and runtime-editable —
        // precaching it would freeze one deployment's values into every
        // installed app.
        globIgnores: ['**/config.json'],
        // Multi-page app: every game route is a real precached HTML file,
        // so no navigation fallback is wanted — a missing page is an error,
        // not a cue to serve the menu shell.
        navigateFallback: null,
      },
    }),
  ],
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        ...Object.fromEntries(
          htmlFiles.map((file, i) => [`game-${i}`, file]),
        ),
      },
    },
  },
  server: {
    fs: {
      // Game source lives in ../games, outside the client root.
      allow: ['..'],
    },
  },
});
