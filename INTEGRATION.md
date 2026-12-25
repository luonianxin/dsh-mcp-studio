# Integration contract

## Runtime

The bundle patch mounts `host-0.2.7.js`, which imports the frozen `release-0.2.7/` backend modules. `index.js` and `lib/` are the development sources. When changing backend behavior, generate a new release entry and dependency directory and update the package export and patch together; updating the package version alone does not invalidate all Host module caches. UI-only releases can retain the existing backend entry.

The client registers the `mcp-studio` item in `settings.section` with order 17. It uses the Host-provided React runtime, locale service and theme tokens. Credentials are sent through the authenticated same-origin `POST /api/mcpstudio` route and are never persisted in browser storage.

## API

Request: `{action, payload}`. Success: `{ok: true, value}`. Failure: `{ok: false, error: {code, message}}`.

- `inventory`: Studio connections plus native profile MCP sources, their capabilities and warnings.
- `list`: Studio connections only.
- User operations: `save`, `probe`, `setPolicy`, connection changes, and native `nativeDetail`, `nativeSave`, `nativeSetEnabled`.
- Tool/resource operations: `discover`, `callTool`, `listResources`, `listResourceTemplates`, `readResource`.
- Shared backend dispatch applies caller-specific authorization. Agent calls cannot save credentials, grant themselves tools, or manage native profile sources. Native detail never returns credential values; save accepts only preserve/replace/clear.

`ServerView` includes `id`, `name`, `transport`, `enabled`, `status`, `tools`, `policy`, `authType` and `credentials.configured`. Credential values are omitted. Save does not connect automatically; the UI connects after a successful probe/save.

Native sources are matched by MCP namespace and never registered a second time. Registration is not a live-health or Agent-permission assertion. The shared inventory excludes original command arguments, environment variables and headers; the UI-only `nativeDetail` returns editable connection fields but never credential values. Native edits use `configEditor.edit`; enable/disable uses `pluginManager.setPluginEnabled`. Disabled entries and entries overridden by home or command-line patches are rejected.

## Verification

Run `pnpm run check` and `pnpm test`. The latter includes real loopback HTTP protocol tests and the actual distribution entry. Browser component checks and Host integration evidence are recorded separately in `VALIDATION.md`.
