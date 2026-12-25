# Review status

The initial implementation review identified authentication error classification, Bearer normalization, refreshed discovery, stale grant revocation, credential-state presentation, bounded responses and bounded shutdown. These were addressed in the implementation and regression suite before the public release. See `VALIDATION.md` for the verification scope and release history.

Remaining limits:

- Real stdio subprocess end-to-end coverage is incomplete.
- Complete settings-page visual acceptance depends on the active DSH theme and other installed UI plugins; the dropdown component was checked separately in Chromium.
- Native profile sources support editing and enable/disable. Adding/removing entries and per-tool permissions are not implemented. Disabled entries must be enabled before editing, and entries overridden by home or command-line patches are rejected. Registered tool schemas do not establish current connection health or Agent access.
- Short credential or environment values can cause broad redaction in remote results. Prefer safety over returning configured secrets.
- Native profile credentials remain in the profile patch in the format expected by the original MCP client. MCP Studio never returns their values and requires an explicit preserve/replace/clear choice when editing.
- The plugin shares the Host process. Result budgets and cancellation are limits, not process isolation.
