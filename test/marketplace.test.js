import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { submitMarketplace, updateEntry, githubClient, UPSTREAM, FORK, ENTRY } from '../scripts/submit-marketplace.mjs';

const SOURCE = 'luonianxin/dsh-mcp-studio';
const tag = 'v0.2.8';
const name = 'local-dsh-mcp-studio-0.2.8.tgz';
const base = `https://github.com/${SOURCE}/releases/download/${tag}/`;
const manifest = version => ({ name: '@local/dsh-mcp-studio', version, dsh: { bundle: { patch: './cordis.patch.yml' } } });
function archive(version = '0.2.8') {
  const data = Buffer.from(JSON.stringify(manifest(version)));
  const header = Buffer.alloc(512);
  header.write('package/package.json'); header.write(data.length.toString(8).padStart(11, '0') + '\0', 124); header[156] = 48;
  return gzipSync(Buffer.concat([header, data, Buffer.alloc((512 - data.length % 512) % 512 + 1024)]));
}
const bytes = archive();
const text = `url: https://github.com/${SOURCE}\nname: ${SOURCE}\ncategory: tools\ndescription:\n  en: 'Keep the existing description.'\nicon: https://raw.githubusercontent.com/${SOURCE}/main/assets/icon-180.png\ntarball: https://github.com/${SOURCE}/releases/download/v0.2.5/local-dsh-mcp-studio-0.2.5.tgz\n`;
const file = value => ({ sha: 'blob', encoding: 'base64', content: Buffer.from(value).toString('base64') });
function fixture(options = {}) {
  const writes = [];
  const packageBytes = options.packageBytes || bytes;
  const digest = createHash('sha256').update(packageBytes).digest('hex');
  const state = { branch: options.branch || false, text: options.branchText || text, pull: options.pull || null };
  const release = { id: 1, tag_name: tag, html_url: `https://github.com/${SOURCE}/releases/tag/${tag}`, draft: false, prerelease: false, assets: [
    { name, state: 'uploaded', browser_download_url: base + name, digest: `sha256:${digest}` },
    { name: 'SHA256SUMS.txt', state: 'uploaded', browser_download_url: base + 'SHA256SUMS.txt' },
  ], ...options.release };
  const read = async path => {
    if (path.includes('/releases/')) return release;
    assert.equal(path, `/repos/${SOURCE}/contents/package.json?ref=refs%2Ftags%2F${tag}`);
    return file(JSON.stringify({ name: '@local/dsh-mcp-studio', version: options.version || '0.2.8', dsh: { bundle: { patch: './cordis.patch.yml' } } }));
  };
  const write = async (path, config = {}) => {
    const method = config.method || 'GET';
    if (method !== 'GET') writes.push({ path, ...config });
    if (path.startsWith('/search/issues?')) return { total_count: state.pull ? 1 : 0, items: state.pull ? [{ number: 123 }] : [], incomplete_results: false };
    if (path === `/repos/${UPSTREAM}/pulls/123/files?per_page=100`) return options.files || [{ filename: ENTRY, status: 'modified' }];
    if (path === `/repos/${UPSTREAM}/pulls/123` && method === 'PATCH') return {};
    if (path === `/repos/${UPSTREAM}/pulls/123`) return { number: 123, ...state.pull };
    if (path === `/repos/${UPSTREAM}`) return { default_branch: 'main' };
    if (path === `/repos/${FORK}`) return { fork: true, parent: { full_name: UPSTREAM } };
    if (path.startsWith(`/repos/${UPSTREAM}/contents/`)) return file(options.upstreamText || text);
    if (path.startsWith(`/repos/${FORK}/contents/`) && method === 'GET') return file(state.text);
    if (path.startsWith(`/repos/${FORK}/contents/`) && method === 'PUT') {
      assert.equal(config.body.branch, state.pull?.head.ref || 'automation/mcp-studio-v0.2.8');
      assert.equal(config.body.sha, 'blob');
      state.text = Buffer.from(config.body.content, 'base64').toString();
      return {};
    }
    if (path === `/repos/${UPSTREAM}/git/ref/heads/main`) return { object: { sha: 'current-upstream' } };
    if (path === `/repos/${FORK}/git/refs`) { assert.equal(config.body.sha, 'current-upstream'); state.branch = true; return { object: { sha: 'current-upstream' } }; }
    if (path.startsWith(`/repos/${FORK}/git/ref/heads/`)) return state.branch ? { object: { sha: 'branch-head' } } : null;
    if (path.includes('/compare/')) return { files: options.files || [{ filename: ENTRY, status: 'modified' }] };
    if (path.startsWith(`/repos/${UPSTREAM}/pulls?`)) {
      const candidate = new URL('https://example.test' + path).searchParams.get('head');
      return state.pull && candidate === `luonianxin:${state.pull.head.ref}` ? [state.pull] : [];
    }
    if (path === `/repos/${UPSTREAM}/pulls` && method === 'POST') {
      if (options.failCreate) throw new Error('PR creation interrupted');
      state.pull = { html_url: 'https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/123', head: { ref: 'automation/mcp-studio-v0.2.8', sha: 'branch-head', repo: { full_name: FORK } } };
      return state.pull;
    }
    throw new Error(`Unexpected test request ${method} ${path}`);
  };
  const fetcher = async url => {
    assert.ok(url.startsWith(base));
    const data = url.endsWith('SHA256SUMS.txt') ? `${digest}  ${name}\n` : options.corrupt ? Buffer.from('wrong') : packageBytes;
    return new Response(data);
  };
  return { read, write, fetcher, writes, state };
}

test('发布后只改自己的tarball并以当前上游创建分支和PR；重跑复用', async () => {
  const f = fixture();
  const result = await submitMarketplace({ ...f, tag });
  assert.equal(result.status, 'created-pr');
  assert.equal(f.state.text, text.replace(/tarball:.*\n/, `tarball: ${base}${name}\n`));
  const update = f.writes.find(item => item.method === 'PUT');
  assert.equal(update.path, `/repos/${FORK}/contents/${ENTRY}`);
  const before = f.writes.length;
  const again = await submitMarketplace({ ...f, tag });
  assert.equal(again.status, 'existing-pr');
  assert.equal(again.url, result.url);
  assert.equal(f.writes.length, before);
});

test('复用此前手工分支上的同版本PR，不重复投稿', async () => {
  const f = fixture({ branchText: updateEntry(text, base + name), pull: { html_url: 'existing-pr', head: { ref: 'update-mcp-studio-0.2.8', sha: 'legacy', repo: { full_name: FORK } } } });
  const result = await submitMarketplace({ ...f, tag });
  assert.equal(result.url, 'existing-pr'); assert.equal(f.writes.length, 0);
});

test('已有上游版本及较新版本均不写入；失败重跑不重复创建分支', async () => {
  for (const [upstreamText, status] of [[updateEntry(text, base + name), 'already-current'], [text.replaceAll('0.2.5', '0.3.0'), 'skipped-newer']]) {
    const f = fixture({ upstreamText }); assert.equal((await submitMarketplace({ ...f, tag })).status, status); assert.equal(f.writes.length, 0);
  }
  const f = fixture({ branch: true, branchText: updateEntry(text, base + name) });
  assert.equal((await submitMarketplace({ ...f, tag })).status, 'created-pr');
  assert.equal(f.writes.filter(item => item.path.endsWith('/git/refs')).length, 0);
  assert.equal(f.writes.filter(item => item.method === 'PUT').length, 0);
});

test('Release不完整、草稿、预发布、版本错配及摘要错误都在写入前失败', async () => {
  const cases = [
    { release: { assets: [] } }, { release: { draft: true } }, { release: { prerelease: true } },
    { release: { tag_name: 'v1.0.0-beta' } }, { version: '0.2.9' }, { corrupt: true }, { packageBytes: archive('0.2.9') },
  ];
  for (const options of cases) {
    const f = fixture(options); await assert.rejects(submitMarketplace({ ...f, tag })); assert.equal(f.writes.length, 0);
  }
});

test('拒绝混入其他文件的分支和内容异常的已有PR', async () => {
  const f = fixture({ files: [{ filename: 'README.md', status: 'modified' }] });
  await assert.rejects(submitMarketplace({ ...f, tag }), /unrelated changes/);
  assert.equal(f.writes.filter(item => item.path === `/repos/${UPSTREAM}/pulls`).length, 0);
  const pending = fixture({ branchText: updateEntry(text, base + 'wrong-file.tgz'), pull: { html_url: 'bad', head: { ref: 'automation/mcp-studio-v0.2.8', sha: 'old', repo: { full_name: FORK } } } });
  await assert.rejects(submitMarketplace({ ...pending, tag }), /different content/);
  assert.equal(pending.writes.length, 0);
});

test('条目更新保留说明及图标；拒绝错误来源和重复字段', () => {
  const target = base + name;
  assert.equal(updateEntry(text, target).split('\n').filter(line => !line.startsWith('tarball:')).join('\n'), text.split('\n').filter(line => !line.startsWith('tarball:')).join('\n'));
  assert.throws(() => updateEntry(text.replace(SOURCE, 'other/plugin'), target), /does not belong/);
  assert.throws(() => updateEntry(text + 'tarball: duplicate\n', target), /duplicate/);
});

test('任意分支同版本PR可复用，待审新版不会被旧Release覆盖', async () => {
  const pull = { number: 123, html_url: 'existing-pr', head: { ref: 'custom-submission', sha: 'custom', repo: { full_name: FORK } } };
  const same = fixture({ pull, branchText: updateEntry(text, base + name) });
  assert.equal((await submitMarketplace({ ...same, tag })).status, 'existing-pr');
  assert.equal(same.writes.length, 0);
  const newer = fixture({ pull, branchText: text.replaceAll('0.2.5', '0.3.0') });
  assert.equal((await submitMarketplace({ ...newer, tag })).status, 'skipped-newer-pr');
  assert.equal(newer.writes.length, 0);
});

test('下一版发布继续更新已有待审PR，只追加条目提交和PR说明', async () => {
  const f = fixture({ branch: true, pull: { number: 123, html_url: 'existing-pr', head: { ref: 'custom-submission', sha: 'custom', repo: { full_name: FORK } } } });
  assert.equal((await submitMarketplace({ ...f, tag })).status, 'updated-pr');
  assert.deepEqual(f.writes.map(item => item.method), ['PUT', 'PATCH']);
  assert.match(f.state.text, /download\/v0\.2\.8\//);
});

test('已有PR含其他改动也会被拒绝，不能绕过单条目限制', async () => {
  const f = fixture({ branchText: updateEntry(text, base + name), files: [{ filename: ENTRY, status: 'modified' }, { filename: 'README.md', status: 'modified' }], pull: { number: 123, head: { ref: 'custom', sha: 'custom', repo: { full_name: FORK } } } });
  await assert.rejects(submitMarketplace({ ...f, tag }), /unrelated changes/);
  assert.equal(f.writes.length, 0);
});

test('GitHub API失败日志不输出Token或响应正文', async () => {
  const api = githubClient('secret-value', async () => new Response('Bearer secret-value', { status: 403 }));
  await assert.rejects(api('/repos/example/repo'), error => error.message.includes('403') && !error.message.includes('secret-value'));
  const missing = githubClient('secret-value', async () => new Response('', { status: 404 }));
  assert.equal(await missing('/missing', { optional: true }), null);
});
