import { readFile } from 'node:fs/promises';

const { GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_REF } = process.env;
if (!GITHUB_TOKEN || GITHUB_REF !== 'refs/heads/main') throw new Error('Выпуск доступен только на main');
const base = 'https://api.github.com/repos/' + GITHUB_REPOSITORY + '/releases';
const headers = { Authorization: 'Bearer ' + GITHUB_TOKEN, Accept: 'application/vnd.github+json' };
async function api(url, method = 'GET', data) {
  const binary = Buffer.isBuffer(data);
  const response = await fetch(url, {
    method, redirect: 'error',
    headers: { ...headers, 'Content-Type': binary ? 'application/octet-stream' : 'application/json' },
    body: binary ? data : JSON.stringify(data),
  });
  if (response.status === 404 && method === 'GET') return;
  if (!response.ok) throw new Error('GitHub Releases · ' + response.status);
  if (response.status !== 204) return response.json();
}

// Постоянные ссылки из Студии. Сначала загружаем все файлы под временными
// именами, чтобы при сетевом сбое не затронуть предыдущую поставку.
const release = await api(base + '/tags/bridge') ?? await api(base, 'POST', {
  tag_name: 'bridge', target_commitish: GITHUB_SHA, name: 'Liga Live Bridge', make_latest: 'false',
});
const uploaded = [];
for (const name of ['liga-live-bridge-win-x64.zip', 'liga-live-bridge-mac-arm64.tar.gz',
  'liga-live-bridge-mac-x64.tar.gz', 'SHA256SUMS']) {
  const temporary = 'new-' + name;
  const stale = release.assets.find(asset => asset.name === temporary);
  if (stale) await api(stale.url, 'DELETE');
  const bytes = await readFile(new URL('./dist/' + name, import.meta.url));
  const result = await api(release.upload_url.split('{')[0] + '?name=' + temporary, 'POST', bytes);
  if (result.size !== bytes.length) throw new Error('Неполная загрузка');
  uploaded.push({ name, url: result.url });
}
for (const file of uploaded) {
  const old = release.assets.find(asset => asset.name === file.name);
  if (old) await api(old.url, 'DELETE');
  await api(file.url, 'PATCH', { name: file.name });
}
await api(release.url, 'PATCH', {
  body: 'Сборка для Windows и macOS из ' + GITHUB_SHA + '. Инструкция в архиве — bridge.md.',
  make_latest: 'false',
});
