import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

const API = 'https://api.github.com';
export const UPSTREAM = 'awesome-dsh-plugin/awesome-dsh-plugin';
export const FORK = 'luonianxin/awesome-dsh-plugin';
export const ENTRY = 'data/plugins/luonianxin__dsh-mcp-studio.yml';
const SOURCE = 'luonianxin/dsh-mcp-studio';
const MAX_DOWNLOAD = 16 * 1024 * 1024;

function stableVersion(tag) {
  const match = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(tag);
  if (!match) throw new Error('Expected a stable release tag such as v0.2.8.');
  return match.slice(1).map(Number);
}
function compare(left, right) {
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  return 0;
}
export function updateEntry(text, url) {
  if (!new RegExp(`^url: https://github\\.com/${SOURCE}\\s*$`, 'm').test(text)) throw new Error('Marketplace entry does not belong to this plugin.');
  const lines = text.match(/^tarball:.*$/gm) || [];
  if (lines.length > 1) throw new Error('Marketplace entry has duplicate tarball fields.');
  return lines.length ? text.replace(/^tarball:.*$/m, `tarball: ${url}`) : `${text.trimEnd()}\ntarball: ${url}\n`;
}
function entryVersion(text) {
  const match = /^tarball: https:\/\/github\.com\/luonianxin\/dsh-mcp-studio\/releases\/download\/(v\d+\.\d+\.\d+)\//m.exec(text);
  return match ? stableVersion(match[1]) : null;
}
export function githubClient(token, fetcher = fetch) {
  return async (path, { method = 'GET', body, optional = false } = {}) => {
    const response = await fetcher(`${API}${path}`, {
      method, signal: AbortSignal.timeout(30000),
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (optional && response.status === 404) return null;
    // 不回显响应正文，避免凭据或上游错误内容进入日志。
    if (!response.ok) throw new Error(`GitHub ${method} ${path.split('?')[0]} returned ${response.status}.`);
    return response.status === 204 ? null : response.json();
  };
}
async function download(url, fetcher) {
  const response = await fetcher(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`Release download returned ${response.status}.`);
  if (Number(response.headers.get('content-length')) > MAX_DOWNLOAD) throw new Error('Release download exceeds size limit.');
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_DOWNLOAD) throw new Error('Release download exceeds size limit.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
export function packageManifest(raw) {
  const tar = gunzipSync(raw, { maxOutputLength: 64 * 1024 * 1024 });
  let manifest;
  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    if (!header.some(Boolean)) break;
    const name = header.subarray(0, 100).toString().replace(/\0.*$/, '');
    const sizeText = header.subarray(124, 136).toString().replace(/\0.*$/, '').trim();
    if (!/^[0-7]+$/.test(sizeText)) throw new Error('Invalid release tar header.');
    const size = parseInt(sizeText, 8);
    if (!Number.isSafeInteger(size) || offset + 512 + size > tar.length) throw new Error('Truncated release tarball.');
    if (name === 'package/package.json') {
      if (manifest || size > 262144 || ![0, 48].includes(header[156])) throw new Error('Ambiguous release package manifest.');
      manifest = JSON.parse(tar.subarray(offset + 512, offset + 512 + size).toString('utf8'));
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  if (!manifest) throw new Error('Release package manifest is missing.');
  return manifest;
}
const decode = file => {
  if (file?.encoding !== 'base64' || typeof file.content !== 'string') throw new Error('Expected a GitHub text file.');
  return Buffer.from(file.content, 'base64').toString('utf8');
};
const filePath = (repo, ref) => `/repos/${repo}/contents/${ENTRY}?ref=${encodeURIComponent(ref)}`;

export async function submitMarketplace({ read, write, tag, fetcher = fetch }) {
  const release = await read(tag ? `/repos/${SOURCE}/releases/tags/${encodeURIComponent(tag)}` : `/repos/${SOURCE}/releases/latest`);
  if (release.draft || release.prerelease) throw new Error('Only published stable releases may update the marketplace.');
  tag = release.tag_name;
  const version = stableVersion(tag);
  const packageFile = await read(`/repos/${SOURCE}/contents/package.json?ref=${encodeURIComponent(`refs/tags/${tag}`)}`);
  const manifest = JSON.parse(decode(packageFile));
  if (manifest.name !== '@local/dsh-mcp-studio' || manifest.version !== tag.slice(1) || !manifest.dsh?.bundle) throw new Error('Release tag does not match the installable plugin manifest.');
  const assetName = `local-dsh-mcp-studio-${manifest.version}.tgz`;
  const asset = release.assets?.find(item => item.name === assetName && item.state === 'uploaded');
  const checksum = release.assets?.find(item => item.name === 'SHA256SUMS.txt' && item.state === 'uploaded');
  const tarball = `https://github.com/${SOURCE}/releases/download/${tag}/${assetName}`;
  const checksumUrl = `https://github.com/${SOURCE}/releases/download/${tag}/SHA256SUMS.txt`;
  if (!asset || !checksum || asset.browser_download_url !== tarball || checksum.browser_download_url !== checksumUrl) throw new Error('Release package or checksum asset is missing or has an unexpected URL.');
  const sums = (await download(checksumUrl, fetcher)).toString('utf8');
  const expected = sums.split(/\r?\n/).map(line => /^([a-f0-9]{64})\s+\*?(.+)$/.exec(line)).filter(Boolean).filter(match => match[2] === assetName);
  if (expected.length !== 1) throw new Error('Package checksum is missing or ambiguous.');
  const packageBytes = await download(tarball, fetcher);
  const actual = createHash('sha256').update(packageBytes).digest('hex');
  if (actual !== expected[0][1] || (asset.digest && asset.digest !== `sha256:${actual}`)) throw new Error('Release package checksum mismatch.');
  const packed = packageManifest(packageBytes);
  if (packed.name !== manifest.name || packed.version !== manifest.version || JSON.stringify(packed.dsh?.bundle) !== JSON.stringify(manifest.dsh.bundle)) throw new Error('Downloaded package manifest differs from the release tag.');

  const upstream = await write(`/repos/${UPSTREAM}`);
  const base = upstream.default_branch;
  const entry = await write(filePath(UPSTREAM, base));
  const text = decode(entry);
  const current = entryVersion(text);
  if (current && compare(current, version) > 0) return { status: 'skipped-newer', tag };
  const next = updateEntry(text, tarball);
  if (next === text) return { status: 'already-current', tag };
  const assertOnlyEntry = async branch => {
    const comparison = await write(`/repos/${UPSTREAM}/compare/${encodeURIComponent(base)}...${encodeURIComponent(`luonianxin:${branch}`)}`);
    if (comparison.files?.length !== 1 || comparison.files[0].filename !== ENTRY || comparison.files[0].status !== 'modified') throw new Error('Marketplace branch contains unrelated changes; refusing to submit or reuse a PR.');
  };
  const pending = [];
  // 搜索该投稿者的所有开放PR，再按实际改动文件筛选，分支名不作为版本依据。
  for (let page = 1; page <= 10; page++) {
    const search = await write(`/search/issues?q=${encodeURIComponent(`repo:${UPSTREAM} is:pr is:open author:luonianxin`)}&per_page=100&page=${page}`);
    if (search.incomplete_results || search.total_count > 1000) throw new Error('Marketplace PR search is incomplete; retry after reviewing open submissions.');
    for (const item of search.items) {
      const pull = await write(`/repos/${UPSTREAM}/pulls/${item.number}`);
      if (pull.head?.repo?.full_name !== FORK) continue;
      const files = await write(`/repos/${UPSTREAM}/pulls/${item.number}/files?per_page=100`);
      if (!files.some(item => item.filename === ENTRY)) continue;
      await assertOnlyEntry(pull.head.ref);
      const content = decode(await write(filePath(FORK, pull.head.sha)));
      const candidateVersion = entryVersion(content);
      if (!candidateVersion) throw new Error('An existing marketplace PR has an unrecognized tarball version.');
      pending.push({ pull, content, version: candidateVersion });
    }
    if (page * 100 >= search.total_count) break;
  }
  if (pending.length > 1) throw new Error('Multiple marketplace PRs are open for this plugin; consolidate them before retrying.');
  const existing = pending[0];
  if (existing && compare(existing.version, version) > 0) return { status: 'skipped-newer-pr', tag, url: existing.pull.html_url };
  if (existing && compare(existing.version, version) === 0) {
    if (updateEntry(existing.content, tarball) !== existing.content) throw new Error('An existing marketplace PR targets different content; review it before retrying.');
    return { status: 'existing-pr', tag, url: existing.pull.html_url };
  }
  const branch = existing ? existing.pull.head.ref : `automation/mcp-studio-${tag}`;
  const fork = await write(`/repos/${FORK}`);
  if (!fork.fork || fork.parent?.full_name !== UPSTREAM) throw new Error('Marketplace fork does not belong to the expected upstream.');
  const ref = `/repos/${FORK}/git/ref/heads/${branch}`;
  let branchRef = await write(ref, { optional: true });
  if (!branchRef) {
    const upstreamRef = await write(`/repos/${UPSTREAM}/git/ref/heads/${base}`);
    try {
      branchRef = await write(`/repos/${FORK}/git/refs`, { method: 'POST', body: { ref: `refs/heads/${branch}`, sha: upstreamRef.object.sha } });
    } catch (error) {
      // 并发创建冲突时仅重新读取；权限等真实错误仍向上传播。
      branchRef = await write(ref, { optional: true });
      if (!branchRef) throw error;
    }
  }
  const branchFile = await write(filePath(FORK, branchRef.object.sha));
  const branchText = decode(branchFile);
  const branchNext = updateEntry(branchText, tarball);
  if (branchNext !== branchText) await write(`/repos/${FORK}/contents/${ENTRY}`, {
    method: 'PUT', body: { branch, sha: branchFile.sha, message: `chore: 更新 MCP Studio ${manifest.version} 商店安装地址`, content: Buffer.from(branchNext).toString('base64') },
  });
  // 提交前确认相对于当前上游，PR 严格只修改本插件的一个条目。
  await assertOnlyEntry(branch);
  const body = `Update the MCP Studio install URL to [${tag}](${release.html_url}).\n\n- Verified the published stable tag and installable package manifest.\n- Downloaded the release package and verified SHA-256: \`${actual}\`.\n- Changes only \`${ENTRY}\`; descriptions, icon, category and generated READMEs are preserved.\n- Re-running this automation reuses the existing PR.\n\n<!-- mcp-studio-marketplace:${tag} -->`;
  if (existing) {
    await write(`/repos/${UPSTREAM}/pulls/${existing.pull.number}`, { method: 'PATCH', body: { title: `chore: 更新 MCP Studio ${manifest.version}`, body } });
    return { status: 'updated-pr', tag, url: existing.pull.html_url };
  }
  try {
    const pull = await write(`/repos/${UPSTREAM}/pulls`, { method: 'POST', body: { title: `chore: 更新 MCP Studio ${manifest.version}`, head: `luonianxin:${branch}`, base, body, maintainer_can_modify: true } });
    return { status: 'created-pr', tag, url: pull.html_url };
  } catch (error) {
    const pulls = await write(`/repos/${UPSTREAM}/pulls?state=open&base=${encodeURIComponent(base)}&head=${encodeURIComponent(`luonianxin:${branch}`)}`);
    if (pulls.length) return { status: 'existing-pr', tag, url: pulls[0].html_url };
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (!process.env.MARKETPLACE_TOKEN) throw new Error('Configure the MARKETPLACE_TOKEN repository secret. It must write the marketplace fork and create a PR in the public upstream. The default GITHUB_TOKEN cannot write across repositories.');
    const result = await submitMarketplace({ read: githubClient(process.env.GITHUB_TOKEN || process.env.MARKETPLACE_TOKEN), write: githubClient(process.env.MARKETPLACE_TOKEN), tag: process.env.RELEASE_TAG || undefined });
    console.log(JSON.stringify(result));
    if (process.env.GITHUB_STEP_SUMMARY) {
      const { appendFile } = await import('node:fs/promises');
      await appendFile(process.env.GITHUB_STEP_SUMMARY, `## Marketplace update\n\nStatus: **${result.status}**\n\nRelease: ${result.tag}\n\n${result.url ? `PR: ${result.url}` : 'No new PR needed.'}\n`);
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
