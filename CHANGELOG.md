# Changelog

## 0.2.8 — 2026-12-25

- Add batch Agent tool authorization with search, select visible results, invert, reset and save confirmation.
- Preserve grants hidden by filtering and show added/revoked changes before saving.
- Add read-only Schema viewer for Studio and native tools with field structure, required markers, raw JSON and copy feedback.
- Keep manual tool debugging independent from Schema viewing; native sources remain without per-tool authorization management.
- Keep the 0.2.7 Host and release entry because this release changes the Client UI only.

## 0.2.7 — 2026-12-25

- Fix DSH-next activation ordering by explicitly injecting `configEditor` and `pluginManager` into the Host entry.
- Support native plugin rows exposing `moduleName`, `name`, `packageName` or `module`, while still requiring an exact `entryId`.
- Reject malformed configuration arrays, control characters and non-string `cwd` values; redact URL query parameters in native details.
- Generate `host-0.2.7.js` and `release-0.2.7/` so Host module caches cannot keep the previous backend.

## 0.2.6 — 2026-12-09

- Add editing and enable/disable for native profile MCP sources from the settings page.
- Keep the shared inventory read-only: credential values and process configuration are not returned; the editable detail action is UI-only.
- Preserve, replace or clear credentials only through explicit modes; reject disabled entries and entries overridden by home or command-line patches.
- Generate `host-0.2.6.js` and `release-0.2.6/` so Host module caches cannot keep the previous backend.

## 0.2.5 — 2026-11-22

- Prepare the public GitHub distribution with installation instructions, MIT license, repository metadata, original icon artwork, changelog and GitHub Actions.
- Keep the tested 0.2.3 backend and 0.2.4 dropdown behavior unchanged.
- Verify distribution contents against the current manifest and source files.

## 0.2.4 — 2026-11-22

- Replace native selects in authentication, credential handling and JSON import with menus matching DSH's restart menu.
- Support keyboard navigation, outside dismissal and narrow windows using the browser Popover top layer.

## 0.2.3 — 2026-11-22

- Bind the Host entry and backend dependencies to versioned real paths to avoid stale modules during upgrades.
- Verify the authenticated inventory route through the actual distribution entry.

## 0.2.0 — 2026-11-22

- Add a unified view of Studio-managed connections and read-only native profile MCP sources.
- Show tool descriptions and input schemas without copying credentials or registering tools twice.

## 0.1.x

- Add HTTP/stdio connections, JSON import, credentials, tool debugging, resource browsing and per-tool Agent permissions.
- Bound requests, responses, discovery, queues and shutdown; fix package discovery and dialog opacity.
