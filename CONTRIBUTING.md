# Contributing

Thanks for your interest in react-async-kit. Bug reports, design discussion and pull requests are
all welcome.

## Development setup

Requires Node.js 20 or later and npm.

```sh
npm install
npm test            # Vitest + Testing Library on jsdom
npm run lint        # ESLint (type-aware, react-hooks) + Prettier check
npm run typecheck
npm run build       # tsup: ESM + CJS + type declarations
npm run demo        # Vite demo app on http://127.0.0.1:5173
npm run build:demo  # static demo build in demo/dist
```

## Guidelines

- **Open an issue first** for anything beyond a small fix, so the design can be agreed before
  code is written.
- **Keep the public API small.** New options need a concrete use case. Prefer composing the
  existing pieces (`createOperationStore`, `pollUntil`, storage adapters) over new flags.
- **Race conditions need a test that fails without the fix.** Use the deferred helpers in
  `test/helpers.ts` to resolve promises in a chosen order, and fake timers for anything involving
  delays. Avoid real sleeps in tests.
- **No state updates during render, no ref writes during render.** The `react-hooks` lint rules
  enforce most of this; keep them passing rather than disabling them.
- Run `npm run lint && npm run typecheck && npm test && npm run build` before opening a pull
  request. CI runs the same checks on Node 20 and 22.
