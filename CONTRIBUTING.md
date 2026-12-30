# Contributing

Thanks for helping! The most useful contributions right now are **model reports**, translations and bug fixes.

1. For larger changes, open an issue first so we can agree on the direction.
2. Work against the simulated receivers (`bun run mock`), not a real one someone is listening to.
3. Before opening a pull request, run `bun run typecheck`, `bun run test` and `bun run build`.

Does your receiver answer differently than expected? Add that behaviour to `tests/mock-receiver.ts`, so it stays covered.

Everything the user sees exists in English and German: interface texts in `src/texts.ts`, server messages in `server/messages.ts`. If one of them is missing, `bun run typecheck` fails. Console output and MCP are English only.

Code comments are in German; issues and pull requests are fine in English or German.
