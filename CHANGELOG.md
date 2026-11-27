# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0]

### Added

- `useAsyncOperation`: explicit operation state machine with `AbortController` cancellation,
  stale-response protection, retry with exponential backoff for retryable errors, and
  StrictMode-safe unmount handling.
- `createOperationStore` and `useOperation`: share one operation's state between components via
  `useSyncExternalStore`.
- `usePersistentOperation`: persists submitted operations to storage and resumes confirming them
  after a page reload; reports interrupted submissions as `InterruptedOperationError`.
- `usePolling` and `pollUntil`: non-overlapping polling with visibility-aware pausing and
  exponential backoff on errors.
- Storage adapters: `createLocalStorage` (with in-memory fallback) and `createMemoryStorage`.
- Vite demo app with a simulated slow, unreliable server.
