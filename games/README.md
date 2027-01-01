# Games

Each game lives in its own self-contained directory here:

```text
games/<id>/
  game.json          # manifest (validated against @pocket-games/protocol)
  icon.svg           # menu icon, inlined into the registry at build time
  locales/en.json    # fallback UI strings: title, description, game strings
  locales/<more>.json# optional additional locales
  client/main.ts     # client entry point, loaded by the generated route page
  server/module.ts   # optional server module for multiplayer games
  shared/            # optional rules code used by both client and server
```

The manifest declares `titleKey`/`descriptionKey` pointing at strings in the
game's own catalog under the `games.<id>` namespace (e.g. catalog
`{"title": "...", "description": "..."}` with keys `games.<id>.title` /
`games.<id>.description`). If the game has high-score boards (`highScores`
in the manifest), the menu card gets a high-scores dialog automatically;
board names can be localized under `games.<id>.boards.<board>`.

The client build and server build discover games from these directories at
build time; nothing here is hard-coded into the menu or server core.
