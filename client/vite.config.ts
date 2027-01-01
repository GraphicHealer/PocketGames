import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { discoverGames } from './scripts/discover-games.mjs';

// Discovery runs when the config loads, so both dev and build see the same
// registry and generated per-game pages. GitHub Pages hosts under /<repo>/,
// so BASE_PATH is injected by the Pages workflow; locally it is "/".
const base = process.env.BASE_PATH ?? '/';
const { htmlFiles } = discoverGames();

export default defineConfig({
  base,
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
