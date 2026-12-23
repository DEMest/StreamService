import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

const { Reader } = createRequire(new URL('../../apps/api/package.json', import.meta.url))('mmdb-lib');
const maxBytes = 32 * 1024 * 1024;
const countryLite = 'DBIP-Country-Lite';

function metadata(data) {
  try {
    return new Reader(data).metadata;
  } catch {
    // Невалидная поставка не годится для установки. Повреждённую копию можно заменить.
    return undefined;
  }
}

async function install() {
  const [archive, checksum, directory = '.local/geoip', ...extra] = process.argv.slice(2);
  if (!archive || !/^[a-f\d]{40}$/i.test(checksum ?? '') || !directory || extra.length) {
    throw new Error('Вызов pnpm geoip:install <файл.mmdb.gz> <SHA1 с сайта DB-IP> [каталог]');
  }
  const info = await stat(archive);
  if (!info.isFile() || info.size > maxBytes) throw new Error('Ожидается архив Country Lite до 32 МиБ');
  const data = gunzipSync(await readFile(archive), { maxOutputLength: maxBytes });
  // DB-IP публикует контрольную сумму распакованного MMDB.
  if (createHash('sha1').update(data).digest('hex') !== checksum.toLowerCase()) {
    throw new Error('Контрольная сумма базы не совпала с указанной');
  }
  const source = metadata(data);
  if (source?.databaseType !== countryLite || !Number.isFinite(source.buildEpoch.getTime())) {
    throw new Error('Ожидается база DB-IP Country Lite');
  }
  const target = resolve(directory, 'country.mmdb');
  await mkdir(directory, { recursive: true });
  const previous = await readFile(target).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (previous?.equals(data)) return console.log('База уже установлена', target);
  const current = previous && metadata(previous);
  if (current && current.databaseType !== countryLite) throw new Error('В каталоге установлена база другого поставщика');
  if (current && current.buildEpoch > source.buildEpoch) throw new Error('Установленная база новее');
  // Замена в одном каталоге позволяет API читать целиком старую или новую версию.
  const temp = join(directory, '.' + randomUUID() + '.mmdb');
  try {
    await writeFile(temp, data, { flag: 'wx', mode: 0o644 });
    await rename(temp, target);
  } catch (error) {
    if (error.code !== 'EEXIST') await unlink(temp).catch(() => {});
    throw error;
  }
  console.log('Установлена DB-IP Country Lite', source.buildEpoch.toISOString(), target);
}

install().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
