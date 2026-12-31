import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

async function configure() {
  const [directory, ...extra] = process.argv.slice(2);
  if (!directory || extra.length) throw new Error('Вызов pnpm geoip:proxy <новый каталог>');
  // Не заменяем рабочую пару, пока оба сервиса не готовы к смене ключа.
  await mkdir(directory, { mode: 0o700 });
  const token = randomBytes(32).toString('hex');
  const options = { flag: 'wx', mode: 0o600 };
  await writeFile(join(directory, 'geoip-proxy.env'), 'GEOIP_PROXY_TOKEN=' + token + '\n', options);
  await writeFile(join(directory, 'geoip-proxy.map'), '1 ' + token + ';\n', options);
  console.log('Ключ записан в geoip-proxy.env для API и geoip-proxy.map для nginx.');
}

configure().catch(error => {
  console.error(error.code === 'EEXIST' ? 'Выберите новый каталог для пары ключей.' : error.message);
  process.exitCode = 1;
});
