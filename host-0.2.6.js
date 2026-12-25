import { McpStudio, StudioError, output } from './release-0.2.6/studio.js';
import { connectMcp } from './release-0.2.6/connector.js';
import { profileInventory } from './release-0.2.6/inventory.js';
import { createNativeSources } from './release-0.2.6/native.js';
import { withAbort } from './release-0.2.6/lifecycle.js';

const service = (ctx, name) => typeof ctx.get === 'function' ? ctx.get(name) : undefined;
export const name = 'mcpstudio';
export const inject = ['connection', 'credentials', 'storage', 'tools', 'configEditor', 'pluginManager'];
export async function apply(ctx, config = {}) { const backend = ctx.storage.backend.get(config.backend ?? 'json'); if (!backend.kv) throw new Error('MCP Studio requires a KV storage backend.'); const unit = await backend.kv.open({ name: 'mcpstudio', version: 1, tables: ['servers'], hasGlobal: false }); const configEditor = service(ctx, 'configEditor'); const pluginManager = service(ctx, 'pluginManager'); const native = createNativeSources({ configEditor, pluginManager }); const studio = new McpStudio({ unit, credentials: ctx.credentials, tools: ctx.tools, connector: connectMcp, native, inventory: () => profileInventory(configEditor, ctx.tools, { canEdit: Boolean(configEditor && typeof configEditor.edit === 'function'), canToggle: Boolean(pluginManager && typeof pluginManager.listPlugins === 'function' && typeof pluginManager.setPluginEnabled === 'function') }) }); ctx.effect(() => () => studio.close(), 'mcpstudio: persistent connections'); await studio.init(); ctx.tools.guard(exec => studio.guard(exec)); ctx.tools.register({ name: 'mcpstudio_manage', description: 'Inspect MCP sources and manage MCP Studio connections.', parameters: { type: 'object', properties: { action: { type: 'string' }, payload: { type: 'object', additionalProperties: true } }, required: ['action'], additionalProperties: false }, output, execute: (args, exec) => studio.dispatch(args.action, args.payload ?? {}, 'agent', exec.signal) }); }
