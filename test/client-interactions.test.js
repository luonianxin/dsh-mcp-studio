import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// 使用实际客户端组件和事件处理函数，隔离宿主注册与 DOM 副作用。
function harness(component, props, clipboard) {
  let cursor = 0;
  const slots = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter(value => value !== null && value !== false && value !== undefined) }),
    useState: initial => { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }]; },
    useRef: initial => { const index = cursor++; return slots[index] ||= { current: initial }; },
    useEffect: () => {}, useId: () => 'test', useDeferredValue: value => value,
  };
  let factory;
  const context = vm.createContext({ window: { __ModuleLoader__: { load: value => { factory = value.factory; } } }, navigator: { clipboard } });
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace("inject: ['slots', 'locale'],", "components: { Permissions, SchemaDialog }, inject: ['slots', 'locale'],");
  vm.runInContext(source, context);
  const components = factory(() => react).components;
  const render = () => { cursor = 0; return components[component](props); };
  return { render };
}
const text = node => typeof node === 'string' || typeof node === 'number' ? String(node) : node?.children?.map(text).join(' ') || '';
function nodes(tree, predicate) { const result = []; const walk = node => { if (!node || typeof node !== 'object') return; if (predicate(node)) result.push(node); node.children?.forEach(walk); }; walk(tree); return result; }
const t = (key, args) => key + (args ? ' ' + JSON.stringify(args) : '');
const button = (tree, label) => nodes(tree, node => node.type?.name === 'Button' && text(node) === label).at(-1);

test('批量授权仅更改筛选结果，确认前不保存，失败保留草稿且可以重试', async () => {
  const calls = [];
  let fail = true;
  const props = { server: { id: 'one', policy: { agentEnabled: true, allowResources: false, allowedTools: ['hidden'] } }, tools: [{ name: 'visible', description: 'match' }, { name: 'hidden', description: 'other' }], t,
    api: async (action, payload) => { calls.push({ action, payload }); if (fail) throw new Error('save failed'); }, onSaved: async () => {} };
  const h = harness('Permissions', props);
  let tree = h.render();
  nodes(tree, n => n.type === 'input' && n.props.type === 'search')[0].props.onChange({ target: { value: 'match' } });
  tree = h.render(); button(tree, 'selectVisible').props.onClick();
  tree = h.render(); assert.match(text(tree), /selectedTools: 2/);
  button(tree, 'savePermissions').props.onClick();
  tree = h.render(); assert.equal(calls.length, 0);
  const dialog = nodes(tree, n => n.type?.name === 'Dialog')[0]; assert.ok(dialog);
  await button(dialog, 'savePermissions').props.onClick();
  assert.deepEqual(Array.from(calls[0].payload.allowedTools), ['hidden', 'visible']);
  tree = h.render(); assert.match(text(nodes(tree, n => n.type?.name === 'Dialog')[0]), /save failed/);
  fail = false; await button(tree, 'savePermissions').props.onClick();
  tree = h.render(); assert.equal(nodes(tree, n => n.type?.name === 'Dialog').length, 0);
});

test('批量反选与重置保留服务和资源开关，零匹配不能全选', () => {
  const props = { server: { id: 'one', policy: { agentEnabled: true, allowResources: true, allowedTools: ['hidden'] } }, tools: [{ name: 'visible' }, { name: 'hidden' }], t };
  const h = harness('Permissions', props); let tree = h.render();
  nodes(tree, n => n.type === 'input')[0].props.onChange({ target: { value: 'visible' } });
  tree = h.render(); button(tree, 'invertVisible').props.onClick(); tree = h.render(); assert.match(text(tree), /selectedTools: 2/);
  button(tree, 'resetPermissions').props.onClick(); tree = h.render(); assert.match(text(tree), /selectedTools: 1/);
  const checks = nodes(tree, n => n.type?.name === 'Check'); assert.equal(checks[0].props.checked, true); assert.equal(checks[1].props.checked, true);
  nodes(tree, n => n.type === 'input')[0].props.onChange({ target: { value: 'no-match' } }); tree = h.render(); assert.equal(button(tree, 'selectVisible').props.disabled, true);
});

test('Schema 只读查看支持联合类型、异常 required 和复制成功反馈', async () => {
  let copied;
  const props = { tool: { name: 'example', inputSchema: { type: 'object', properties: { value: { type: ['string', 'null'] } }, required: {} } }, t, onClose: () => {} };
  const h = harness('SchemaDialog', props, { writeText: async value => { copied = value; } });
  let tree = h.render(); assert.match(text(tree), /string.*null/); assert.equal(nodes(tree, n => n.type === 'input' || n.type === 'textarea').length, 0);
  await button(tree, 'copySchema').props.onClick(); tree = h.render(); assert.deepEqual(JSON.parse(copied), props.tool.inputSchema); assert.match(text(tree), /copiedSchema/);
});

test('Schema 复制失败可见且原始 JSON 保留嵌套结构', async () => {
  const schema = { type: 'object', properties: { nested: { type: 'object', properties: { name: { type: 'string' } } } } };
  const h = harness('SchemaDialog', { tool: { name: 'nested', inputSchema: schema }, t, onClose: () => {} }, { writeText: async () => { throw new Error('denied'); } });
  let tree = h.render(); await button(tree, 'copySchema').props.onClick(); tree = h.render();
  assert.match(text(tree), /copySchemaFailed|copyFailed/);
  button(tree, 'schemaJson').props.onClick(); tree = h.render();
  assert.deepEqual(JSON.parse(text(nodes(tree, n => n.type === 'pre')[0])), schema);
});
