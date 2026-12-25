import test from 'node:test';
import assert from 'node:assert/strict';
import { createNativeSources } from '../lib/native.js';
import { profileInventory } from '../lib/inventory.js';
import { McpStudio } from '../lib/studio.js';

const PACKAGE = '@deepseek-ai/dsh-mcp-client';
function entry(id, config, disabled = false) {
  return { options: { id, name: PACKAGE, config }, disabled };
}
function editor(list) {
  return {
    entries: () => list,
    edit: async (target, change) => { target.options.config = structuredClone(change(structuredClone(target.options.config), structuredClone(target.options.config))); },
  };
}
const tools = { schemas: () => [] };

test('native detail exposes editable fields but never credential values', () => {
  const http = entry('http', { serverName: 'web', transport: 'streamable-http', url: 'https://example.com/mcp?x=1', headers: { Authorization: 'Bearer native-secret' } });
  const stdio = entry('stdio', { serverName: 'local', transport: 'stdio', command: 'node', args: ['server.js'], cwd: '/tmp', env: { TOKEN: 'env-secret' } });
  const native = createNativeSources({ configEditor: editor([http, stdio]) });
  const web = native.detail({ id: 'http' });
  assert.equal(web.url, 'https://example.com/mcp');
  assert.equal(web.credential.kind, 'bearer');
  assert.equal(web.credential.configured, true);
  const local = native.detail({ id: 'stdio' });
  assert.deepEqual(local.args, ['server.js']);
  assert.equal(local.credential.kind, 'env');
  const serialized = JSON.stringify([web, local]);
  assert.doesNotMatch(serialized, /native-secret|env-secret/);
});

test('native save preserves, replaces and clears credentials without leaking them', async () => {
  const target = entry('web', { serverName: 'web', transport: 'streamable-http', url: 'https://one.example/mcp', headers: { Authorization: 'Bearer old-secret' } });
  const native = createNativeSources({ configEditor: editor([target]) });
  const saved = await native.save({ id: 'web', serverName: 'web', transport: 'http', url: 'https://two.example/mcp', credentials: { mode: 'preserve' } });
  assert.equal(target.options.config.url, 'https://two.example/mcp');
  assert.equal(target.options.config.headers.Authorization, 'Bearer old-secret');
  assert.doesNotMatch(JSON.stringify(saved), /old-secret/);

  await native.save({ id: 'web', serverName: 'web', transport: 'http', url: 'https://two.example/mcp', credentials: { mode: 'replace', authType: 'bearer', bearer: 'new-secret' } });
  assert.equal(target.options.config.headers.Authorization, 'Bearer new-secret');
  assert.equal(target.options.config.env, undefined);

  await native.save({ id: 'web', serverName: 'web', transport: 'http', url: 'https://two.example/mcp', credentials: { mode: 'clear' } });
  assert.deepEqual(target.options.config.headers, {});
});

test('native save switches transport, validates namespace collisions and refuses disabled sources', async () => {
  const first = entry('first', { serverName: 'one', transport: 'stdio', command: 'node', args: [] });
  const second = entry('second', { serverName: 'two', transport: 'stdio', command: 'node', args: [], env: { A: 'b' } });
  const disabled = entry('disabled', { serverName: 'off', transport: 'stdio', command: 'node', args: [] }, true);
  const native = createNativeSources({ configEditor: editor([first, second, disabled]) });
  await assert.rejects(native.save({ id: 'second', serverName: 'one', transport: 'stdio', command: 'node', args: [] }), { code: 'INVALID_INPUT' });
  await assert.rejects(native.save({ id: 'disabled', serverName: 'off', transport: 'stdio', command: 'node', args: [] }), { code: 'DISABLED_ENTRY' });
  await native.save({ id: 'second', serverName: 'two', transport: 'http', url: 'https://example.com/mcp', credentials: { mode: 'preserve' } });
  assert.equal(second.options.config.transport, 'streamable-http');
  assert.equal(second.options.config.command, undefined);
  assert.equal(second.options.config.env, undefined);
});

test('native enable/disable uses plugin manager and refuses unaddressable rows', async () => {
  const calls = [];
  const pluginManager = {
    listPlugins: async () => [{ entryId: 'one', moduleName: PACKAGE }, { entryId: 'locked', moduleName: PACKAGE, readOnlyReason: 'unaddressable' }],
    setPluginEnabled: async (id, enabled) => { calls.push({ id, enabled }); return { application: 'applied' }; },
  };
  const native = createNativeSources({ pluginManager });
  assert.deepEqual(await native.setEnabled({ id: 'one', enabled: false }), { id: 'external:one', entryId: 'one', enabled: false, applied: 'applied', restartRequired: false });
  assert.deepEqual(calls, [{ id: 'one', enabled: false }]);
  await assert.rejects(native.setEnabled({ id: 'locked', enabled: true }), { code: 'NOT_MANAGEABLE' });
  await assert.rejects(native.setEnabled({ id: 'missing', enabled: true }), { code: 'NOT_FOUND' });

  const failures = createNativeSources({ pluginManager: {
    listPlugins: async () => [{ entryId: 'one', moduleName: PACKAGE }],
    setPluginEnabled: async () => ({ application: 'failed', error: { code: 'unaddressable' } }),
  } });
  await assert.rejects(failures.setEnabled({ id: 'one', enabled: true }), { code: 'NOT_MANAGEABLE' });
  const restart = createNativeSources({ pluginManager: {
    listPlugins: async () => [{ entryId: 'one', moduleName: PACKAGE }],
    setPluginEnabled: async () => ({ application: 'restart-required' }),
  } });
  assert.equal((await restart.setEnabled({ id: 'one', enabled: true })).restartRequired, true);
});

test('inventory advertises native capabilities without exposing configuration', () => {
  const result = profileInventory(editor([entry('one', { serverName: 'one', transport: 'stdio', command: 'secret-command', args: ['private-arg'], env: { TOKEN: 'private-token' } })]), tools, { canEdit: true, canToggle: true });
  assert.deepEqual(result.external[0].capabilities, { edit: true, toggle: true, editBlocked: null });
  assert.doesNotMatch(JSON.stringify(result), /secret-command|private-arg|private-token|env/);
});

test('native management is UI-only through Studio dispatch', async () => {
  const target = entry('one', { serverName: 'one', transport: 'stdio', command: 'node', args: [] });
  const native = createNativeSources({ configEditor: editor([target]) });
  const studio = new McpStudio({ native });
  try {
    await assert.rejects(studio.dispatch('nativeSave', { id: 'one' }, 'agent'), { code: 'USER_ONLY' });
    await assert.rejects(studio.dispatch('nativeSetEnabled', { id: 'one', enabled: false }, 'agent'), { code: 'USER_ONLY' });
    await assert.rejects(studio.dispatch('nativeDetail', { id: 'one' }, 'agent'), { code: 'USER_ONLY' });
    assert.equal((await studio.dispatch('nativeDetail', { id: 'one' }, 'ui')).entryId, 'one');
  } finally { await studio.close(); }
});
