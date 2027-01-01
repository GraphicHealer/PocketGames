# Pocket Games

A plugin-style collection of small web games for waiting, travel and playing
together — offline-capable solo games, same-device games and lightweight
multiplayer, all from one static site plus one small game server.

## Architecture

TypeScript monorepo with npm workspaces:

```text
client/              static site (Vite), deployed to GitHub Pages
server/              Node.js game server, deployed as a Docker image
games/<id>/          one directory per game (manifest, client, server module)
packages/protocol/   shared client/server types and wire schemas
```

Games are discovered **at build time** from `games/<id>/game.json` manifests —
the menu, per-game route pages and server module registry are generated, never
hand-edited. The server is a plain HTTP/WebSocket container intended to sit
behind the deployer's own HTTPS/WSS reverse proxy or tunnel.

## Development

Requires Node.js 26 LTS (see `.nvmrc`) and npm 11+.

```bash
npm install

npm run typecheck   # strict TypeScript across all workspaces
npm run lint        # eslint
npm run test        # vitest, including WebSocket integration tests
npm run build       # protocol + client + server

npm run dev         # vite dev server for the static client
npm run dev:server  # game server with --watch reload
```

### Adding a game

Create `games/<id>/` with:

```text
game.json        # manifest, validated against @pocket-games/protocol
icon.svg         # menu icon
locales/en.json  # title/description/game strings (fallback locale)
client/main.ts   # client entry point
server/module.ts # optional - only for multiplayer games
shared/          # optional rules-engine code used by both sides
```

Rebuild and the game appears in the menu, gets its own route page and (if it
has a server module) registers with the game server. No central edits needed.

## Docker

Prebuilt server images are published to GHCR on every push and release:

```text
ghcr.io/graphichealer/pocketgames-server
```

Tags: `latest` and semver (`v1.2.3`) on releases, the moving branch tag
`main`, and immutable short-sha tags for rollback. Pin a sha or semver tag
for production; `latest` is convenient but moves on every release.

```bash
docker pull ghcr.io/graphichealer/pocketgames-server:latest
docker run -d --name pocket-games-server \
  -p 8080:8080 \
  -v pocket-games-data:/data \
  -e ALLOWED_ORIGINS=https://graphichealer.com \
  --restart unless-stopped \
  ghcr.io/graphichealer/pocketgames-server:latest
```

Or with compose (production-style, no build):

```yaml
services:
  server:
    image: ghcr.io/graphichealer/pocketgames-server:latest
    ports:
      - "8080:8080"
    environment:
      ALLOWED_ORIGINS: https://graphichealer.com
      TRUST_PROXY: "true"   # only when the proxy sets X-Forwarded-For
    volumes:
      - server-data:/data
    read_only: true
    restart: unless-stopped

volumes:
  server-data:
```

For local development, the root `compose.yaml` builds the image from source
instead (`docker compose up`) as an integration mirror of production.

Required production configuration (environment variables):

| Variable | Purpose |
| --- | --- |
| `ALLOWED_ORIGINS` | comma-separated static-site origins; **required in production** (startup fails closed without it) |
| `PORT` / `HOST` | listen address (default `0.0.0.0:8080`) |
| `DB_PATH` | SQLite file location (default `/data/pocket-games.db` in the image) |
| `TRUST_PROXY` | `true` only when the reverse proxy strips/sets `X-Forwarded-For` |
| `MAX_CONNECTIONS_PER_IP` / `MAX_ROOMS_PER_IP` / `MAX_CONNECTIONS_GLOBAL` / `MAX_ROOMS_GLOBAL` | optional capacity overrides |

The container runs as a non-root user with a read-only filesystem except for
the `/data` volume. Deploy it behind any HTTPS/WSS reverse proxy or tunnel.

## Deployment

GitHub Actions provides three workflows:

- **CI** — typecheck, lint, test and build on every push and pull request
- **Pages** — builds the static client and deploys it to GitHub Pages
  (project-site base path is derived automatically; set the `PAGES_BASE_PATH`
  repository variable when using a custom domain, and `SERVER_ORIGIN` to the
  game server's public https origin)
- **Docker** — builds the server image for `linux/amd64` and publishes it to
  GHCR with immutable sha tags (rollback) plus a moving branch tag

Dependency updates arrive as Dependabot PRs for npm, GitHub Actions and the
Docker base image.

## Self-hosting the static site

The built site needs no rebuild to reconfigure: `config.json` ships verbatim
in the output and is read at runtime. Edit it to point at your own server or
rename the collection:

```json
{
  "title": "G's Pocket Games",
  "serverOrigin": "https://your-server.example.com"
}
```

An empty `serverOrigin` disables online features cleanly. Host the contents of
`client/dist/` on any static file server.

## Server dashboard

The game server serves a public statistics dashboard at its root (`/`) —
uptime, live rooms and players, all-time games played per game and the
high-score boards — backed by the JSON API at `/api/stats`. Games played
offline are counted too: clients accumulate local play counts and report them
when connectivity returns, deduplicated so retries never double-count. The
server version shown comes from the release tag at image build time.
