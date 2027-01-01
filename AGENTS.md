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
