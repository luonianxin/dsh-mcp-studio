import { StudioError } from './studio.js';

const PACKAGE = '@deepseek-ai/dsh-mcp-client';
const NAMESPACE = /^[A-Za-z0-9_-]{1,32}$/;
const fail = (code, message) => { throw new StudioError(code, message); };
const object = value => value && typeof value === 'object' && !Array.isArray(value);

function entries(configEditor) {
  if (!configEditor || typeof configEditor.entries !== 'function') fail('UNAVAILABLE', 'Native MCP configuration is unavailable.');
  try {
    const value = configEditor.entries();
    if (!Array.isArray(value)) fail('UNAVAILABLE', 'Native MCP configuration is unavailable.');
    return value;
  } catch (error) {
    if (error instanceof StudioError) throw error;
    fail('UNAVAILABLE', 'Native MCP configuration is unavailable.');
  }
}

function findEntry(configEditor, id) {
  if (typeof id !== 'string' || !id) fail('INVALID_INPUT', 'A native source ID is required.');
  const matches = entries(configEditor).filter(entry => entry?.options?.id === id && entry?.options?.name === PACKAGE);
  if (matches.length !== 1) fail('NOT_FOUND', 'Native MCP source not found or not uniquely addressable.');
  return matches[0];
}

function isDisabled(entry) {
  if (typeof entry?.disabled === 'boolean') return entry.disabled;
  return entry?.options?.disabled === true;
}

function secretsOf(config) {
  const secrets = [];
  for (const value of Object.values(config?.headers ?? {})) {
    if (typeof value !== 'string' || !value) continue;
    secrets.push(value);
    const token = value.replace(/^Bearer\s+/i, '');
    if (token !== value) secrets.push(token);
  }
  for (const value of Object.values(config?.env ?? {})) if (typeof value === 'string' && value) secrets.push(value);
  return [...new Set(secrets)].sort((left, right) => right.length - left.length);
}

function redact(message, secrets) {
  let text = typeof message === 'string' && message ? message : 'Native MCP configuration failed.';
  for (const secret of secrets) text = text.split(secret).join('[REDACTED]');
  return text;
}

function mapStrings(value, name, headers = false) {
  if (value === undefined) return {};
  if (!object(value) || Object.keys(value).length > 100) fail('INVALID_INPUT', `${name} must be a string map.`);
  let bytes = 0;
  for (const [key, val] of Object.entries(value)) {
    if (!key || key.length > 1024 || typeof val !== 'string' || val.length > 65536 || /[\r\n\0]/.test(key) || /[\u0000-\u001f\u007f]/.test(val) || (headers && /[\r\n]/.test(val))) fail('INVALID_INPUT', `Invalid ${name} entry.`);
    bytes += Buffer.byteLength(key) + Buffer.byteLength(val);
    if (bytes > 65536) fail('LIMIT_EXCEEDED', `${name} exceeds 64 KiB.`);
  }
  return { ...value };
}

function safeUrl(value) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) return '';
  try {
    const parsed = new URL(value);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.hash) return '';
    parsed.search = '';
    return parsed.href;
  } catch { return ''; }
}

function credentialSummary(config) {
  if (config?.transport === 'stdio') {
    const count = object(config.env) ? Object.keys(config.env).length : 0;
    return { configured: count > 0, kind: count ? 'env' : 'none', headerCount: 0, envCount: count };
  }
  const headers = object(config?.headers) ? config.headers : {};
  const keys = Object.keys(headers);
  const authKey = keys.find(key => key.toLowerCase() === 'authorization');
  const bearer = authKey && /^Bearer\s+\S/i.test(String(headers[authKey]));
  const extra = keys.filter(key => key !== authKey).length;
  return { configured: keys.length > 0, kind: bearer && extra === 0 ? 'bearer' : keys.length ? 'headers' : 'none', headerCount: keys.length, envCount: 0 };
}

function secretMap(credentials, current, kind) {
  const choice = credentials ?? { mode: 'preserve' };
  if (!object(choice) || !['preserve', 'replace', 'clear'].includes(choice.mode)) fail('INVALID_INPUT', 'Credential mode must be preserve, replace or clear.');
  if (choice.mode === 'preserve') return object(current) ? { ...current } : {};
  if (choice.mode === 'clear') return {};
  if (kind === 'env') return mapStrings(choice.env, 'env');
  const authType = choice.authType ?? 'none';
  if (!['none', 'bearer', 'headers'].includes(authType)) fail('INVALID_INPUT', 'Invalid authentication type.');
  if (authType === 'none') return {};
  if (authType === 'headers') return mapStrings(choice.headers, 'headers', true);
  const token = typeof choice.bearer === 'string' ? choice.bearer.trim().replace(/^Bearer\s+/i, '') : '';
  if (!token || /[\r\n\0]/.test(token)) fail('INVALID_INPUT', 'A bearer token is required.');
  return { Authorization: `Bearer ${token}` };
}

function buildConfig(configEditor, entry, current, payload) {
  const serverName = payload.serverName ?? current.serverName;
  if (typeof serverName !== 'string' || !NAMESPACE.test(serverName)) fail('INVALID_INPUT', 'Tool namespace must match [A-Za-z0-9_-]{1,32}.');
  const duplicate = entries(configEditor).some(other => other !== entry && other?.options?.name === PACKAGE && other?.options?.config?.serverName === serverName);
  if (duplicate) fail('INVALID_INPUT', 'Another native MCP source already uses this tool namespace.');

  const requested = payload.transport ?? current.transport;
  const transport = requested === 'stdio' ? 'stdio' : ['http', 'streamable-http'].includes(requested) ? 'streamable-http' : '';
  if (!transport) fail('INVALID_INPUT', 'transport must be http or stdio.');

  const next = { ...current, serverName, transport };
  if (transport === 'stdio') {
    const command = payload.command ?? current.command;
    if (typeof command !== 'string' || !command.trim() || /[\u0000-\u001f\u007f]/.test(command)) fail('INVALID_INPUT', 'A command is required.');
    const args = payload.args ?? current.args ?? [];
    if (!Array.isArray(args) || args.length > 100 || args.some(arg => typeof arg !== 'string' || arg.length > 8192 || /[\u0000-\u001f\u007f]/.test(arg))) fail('INVALID_INPUT', 'args must be an array of strings.');
    next.command = command.trim();
    next.args = [...args];
    const cwd = payload.cwd ?? current.cwd;
    if (cwd !== undefined && cwd !== '') {
      if (typeof cwd !== 'string' || cwd.length > 4096 || /[\u0000-\u001f\u007f]/.test(cwd)) fail('INVALID_INPUT', 'cwd must be a valid path string.');
      next.cwd = cwd;
    } else delete next.cwd;
    delete next.url; delete next.headers;
    next.env = secretMap(payload.credentials, current.env, 'env');
  } else {
    const url = payload.url ?? current.url;
    let parsed;
    try { parsed = new URL(url); } catch { fail('INVALID_INPUT', 'A valid HTTP URL is required.'); }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.hash) fail('INVALID_INPUT', 'Use HTTP(S) without embedded credentials or fragments.');
    next.url = parsed.href;
    delete next.command; delete next.args; delete next.cwd; delete next.env;
    next.headers = secretMap(payload.credentials, current.headers, 'headers');
  }
  return next;
}

export function createNativeSources({ configEditor, pluginManager } = {}) {
  const canEdit = Boolean(configEditor && typeof configEditor.edit === 'function');
  const canToggle = Boolean(pluginManager && typeof pluginManager.listPlugins === 'function' && typeof pluginManager.setPluginEnabled === 'function');
  return {
    detail(payload = {}) {
      const entry = findEntry(configEditor, payload.id);
      const config = entry.options.config ?? {};
      const transport = config.transport === 'stdio' ? 'stdio' : ['http', 'streamable-http'].includes(config.transport) ? 'http' : 'unknown';
      const disabled = isDisabled(entry);
      return {
        id: `external:${entry.options.id}`, entryId: entry.options.id,
        serverName: typeof config.serverName === 'string' ? config.serverName : '', transport,
        url: safeUrl(typeof config.url === 'string' ? config.url : ''),
        command: typeof config.command === 'string' ? config.command : '',
        args: Array.isArray(config.args) ? config.args.filter(arg => typeof arg === 'string') : [],
        cwd: typeof config.cwd === 'string' ? config.cwd : '',
        enabled: !disabled, credential: credentialSummary(config),
        capabilities: { edit: canEdit && !disabled, toggle: canToggle, editBlocked: disabled ? 'DISABLED' : canEdit ? null : 'UNAVAILABLE' },
      };
    },
    async save(payload = {}) {
      if (!canEdit) fail('UNAVAILABLE', 'Native MCP configuration cannot be edited by this host.');
      const entry = findEntry(configEditor, payload.id);
      if (isDisabled(entry)) fail('DISABLED_ENTRY', 'Enable this source before editing its configuration.');
      const secrets = secretsOf(entry.options.config ?? {});
      let next;
      try { await configEditor.edit(entry, current => (next = buildConfig(configEditor, entry, current ?? {}, payload))); }
      catch (error) {
        if (error instanceof StudioError) throw error;
        throw new StudioError('NATIVE_WRITE_FAILED', redact(error?.message, [...secrets, ...secretsOf(next)]));
      }
      return { id: `external:${entry.options.id}`, entryId: entry.options.id, saved: true };
    },
    async setEnabled(payload = {}) {
      if (!canToggle) fail('UNAVAILABLE', 'Plugin management is unavailable.');
      if (typeof payload.id !== 'string' || !payload.id) fail('INVALID_INPUT', 'A native source ID is required.');
      if (typeof payload.enabled !== 'boolean') fail('INVALID_INPUT', 'enabled must be boolean.');
      let rows;
      try { rows = await pluginManager.listPlugins(); }
      catch { fail('NATIVE_TOGGLE_FAILED', 'The native MCP source could not be located.'); }
      const row = Array.isArray(rows) ? rows.find(item => {
        if (item?.entryId !== payload.id) return false;
        return [item.moduleName, item.name, item.packageName, item.module].some(value => value === PACKAGE);
      }) : undefined;
      if (!row) fail('NOT_FOUND', 'Native MCP source not found.');
      if (row.readOnlyReason) fail('NOT_MANAGEABLE', 'This source is not addressable through the profile patch.');
      let result;
      try { result = await pluginManager.setPluginEnabled(payload.id, payload.enabled); }
      catch (error) { throw new StudioError('NATIVE_TOGGLE_FAILED', redact(error?.message, [])); }
      if (result?.application === 'failed') {
        const code = result.error?.code;
        if (code === 'unaddressable' || code === 'management-required') fail('NOT_MANAGEABLE', 'This source is not addressable through the profile patch.');
        fail('NATIVE_TOGGLE_FAILED', redact(result.error?.message ?? 'The source could not be enabled or disabled.', []));
      }
      if (result?.application === 'overridden') fail('NOT_MANAGEABLE', 'The source state is overridden by a home patch or command-line overlay.');
      return { id: `external:${payload.id}`, entryId: payload.id, enabled: payload.enabled, applied: result?.application ?? 'applied', restartRequired: result?.application === 'restart-required' };
    },
  };
}
