# Agent instructions

## Current state

The repository is a bootstrapped TypeScript monorepo: client, server and
shared protocol scaffolding exist with tests and CI, but no games are
implemented yet. The first implementation milestones are the site foundation
details (PWA, offline cache, input adaptation), then tic-tac-toe as the first
multiplayer game, then Klondike.

## Verification

Run these before considering work complete:

- `npm run typecheck` — strict TypeScript across all workspaces
- `npm run lint` — eslint (flat config at repo root)
- `npm run test` — vitest, including WebSocket integration tests
- `npm run build` — protocol + client + server
- For server changes, ideally verify `docker build -t pocket-games-server:local .` still succeeds

Node.js 26 LTS is required (`.nvmrc`); the user manages Node via nvm.

## Hard constraints

- The repo maintainer's personal information must not appear in code or documentation.
- Never commit secrets or tokens to the repository.
- No user accounts or passwords; identity is anonymous local-device tokens.
- No text chat, user profiles, friend systems or user-generated content transmitted to other players.
- Persistent data is minimal and non-PII: game data, public score names, ephemeral room state, technical tokens and opt-in push subscriptions only.
- The static client must never contain secrets.
- Render user-controlled display/score names as text, never HTML.
- SQLite access uses node:sqlite (built in); do not add native database dependencies.

## Direction decisions already made

- TypeScript monorepo (npm workspaces): `client/`, `server/`, `games/`, `packages/protocol/`.
- Static client built with Vite, deployed to GitHub Pages; one HTML page per game route (Pages 404s paths without files).
- Server is Node.js LTS + TypeScript in a plain HTTP/WebSocket Docker container; deployers supply their own HTTPS/WSS reverse proxy.
- Use a plugin-style game registration architecture in which games are discovered from module manifests at build time rather than hard-coded into menus or the server core.
- Multiplayer reconnection, room recovery, room lifecycle cleanup and duplicate-tab handling are core requirements, not optional enhancements.
- Port the existing Checkers rules engine/AI into TypeScript where practical; rewrite King in the Corner as a referee module with server-held hidden card state.
- High scores are casual top-10 boards with lightweight provenance, not verified competitive records.
- Internationalization and accessibility are architectural requirements from day one, not later additions; user-visible strings live in keyed catalogs.
- Input adaptation must be capability-based (pointer/hover media queries, actual input events), never user-agent or device-type sniffing. Three experience classes: compact touch, large touch/tablet, desktop/precision.
- Computer opponents are expected for games that naturally support them; bots use the same rules engine as humans.
- Small-public scale target: tens of active rooms, low hundreds of connected clients, one container.
- Docker base images: use official `node:` slim images. Do not hand-roll Node installs onto generic bases, and do not switch to distroless without the maintainer's sign-off (it costs shell debugging and container healthchecks).

## Architecture boundaries

Game-specific code lives only in `games/<id>/` — never in `client/src` or
`server/src` (generated build output excepted). The server core is a generic
capability surface: rooms, matchmaking, snapshots and rate limits, plus the
`ServerModuleContext` contract (`broadcast`, `sendToSeat`, `notifyTurn`,
`finishRoom`) and lifecycle hooks (`onRoomStart`, `onSeatJoin`, `onMessage`,
`onSeatVacated`, `serialize`, `restore`) that game modules opt into. The
client shell is the menu plus generic services (networking, persistence,
theme, input, audio); each game renders its own route page.

Per-game route shells are generated at `client/games/<id>/` with a same-dir
`main.ts` shim: vite resolves HTML script URLs against the client root, so
the shim bridges into `games/<id>/client/main.ts` through a JS import,
which resolves on the real filesystem. Game tests live in `games/<id>/test/`
and may drive their server module through the real server harness.

Referee/authoritative trust models: client payloads are never relayed raw;
the module's broadcasts are the only state clients see.

## Kits: shared resources with the same plugin model as games

`kits/<id>/` directories hold shared resources — seasonal themes, and later
reusable game systems (cards, board rendering, movement). Each kit has a
validated `kit.json` manifest; discovery runs at build time
(`client/scripts/discover-kits.mjs`), inlines every asset in the kit's
`assets/` directory and emits `client/generated/kits.json`.

- Seasonal kits are pure data: date window, palette, declarative decor spec.
  The client seasonal engine (`client/src/seasonal-engine.ts`) interprets
  them; adding a holiday is dropping in a directory, no central edits.
- Kits double as resource packs: games pull individual assets through
  `seasonalAsset()`/`activeSeasonId()` for their own seasonal touches (mark
  swaps, icon variants). A game's seasonal adaptations are game-owned; the
  art is kit-owned. These helpers respect the player's seasonal opt-out.
- Never hardcode season names, windows or palettes in client/server code —
  that data belongs in kit manifests.

## Score boards are manifest data with direction and format

`highScores` entries in game manifests are objects:
`{ "id": "beginner", "direction": "asc"|"desc", "format": "integer"|"time" }`.
`desc` is points-style (default), `asc` is time-trial-style (less is better);
`time` treats scores as integer milliseconds and renders `m:ss.t` everywhere
(menu card, scores dialog, server dashboard) through the shared
`formatScore`/`beatsScore` helpers in `@pocket-games/protocol`. Never
hardcode per-game ordering or formatting in the server core or client shell.

Minesweeper engine rules (the classic spec, verified by tests): win by
revealing all non-mine cells (flags never required); first-click generates
the board with the click + its 8 neighbours mine-free; chord on a satisfied
number reveals remaining covered neighbours and can detonate on wrong
flags; flags unlimited (counter may go negative), block reveals/cascades,
no correctness feedback mid-game; loss exposes all mines, marks wrong
flags, highlights the detonated one; timer runs first-reveal to game end.
