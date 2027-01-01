# Games

Each game lives in its own directory here:

```text
games/<id>/
  game.json        # manifest (validated against @pocket-games/protocol)
  client/main.ts   # client entry point, loaded by the generated route page
  server/module.ts # optional server module for multiplayer games
```

The client build and server build discover games from these directories at
build time; nothing here is hard-coded into the menu or server core.
