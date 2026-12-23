import type { Request } from 'express';
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';

// Одно разветвление MMDB. Для 0.0.0.0/1 записи нет, для 128.0.0.0/1 указан код.
function countryDb(iso: string, epoch: number, provider = 'DBIP-Country-Lite') {
  const text = (value: string) => [0x40 + value.length, ...Buffer.from(value)];
  const integer = (value: number) => [0xa1, value];
  return Buffer.from([
    0, 0, 1, 0, 0, 17, ...Buffer.alloc(16),
    0xe1, ...text('country'), 0xe1, ...text('iso_code'), ...text(iso),
    0xab, 0xcd, 0xef, ...Buffer.from('MaxMind.com'),
    0xe7, ...text('record_size'), ...integer(24), ...text('node_count'), ...integer(1),
    ...text('ip_version'), ...integer(4), ...text('database_type'), ...text(provider),
    ...text('binary_format_major_version'), ...integer(2), ...text('binary_format_minor_version'), ...integer(0),
    ...text('build_epoch'), ...integer(epoch),
  ]);
}

function request(remoteAddress: string, real: string | string[]) {
  return { socket: { remoteAddress }, headers: { 'x-real-ip': real, 'x-forwarded-for': '192.0.2.3' } } as unknown as Request;
}

// Читаем настройки при загрузке модуля так же, как при старте API.
function geoCountry(proxies = '', token = '') {
  const env = jest.replaceProperty(process, 'env', {
    ...process.env, GEOIP_TRUSTED_PROXIES: proxies, GEOIP_PROXY_TOKEN: token,
  });
  try {
    let geo!: typeof import('./geo-country');
    jest.isolateModules(() => { geo = require('./geo-country'); });
    return geo;
  } finally { env.restore(); }
}

it('берёт X-Real-IP только от доверенного узла и не читает цепочку X-Forwarded-For', () => {
  const { connectionIp } = geoCountry('10.0.0.0/24, ::1/128, 192.0.2.3');
  expect(connectionIp(request('::ffff:10.0.0.2', '2001:db8::1'))).toBe('2001:db8::1');
  expect(connectionIp(request('::1', '192.0.2.1'))).toBe('192.0.2.1');
  expect(connectionIp(request('192.0.2.3', '192.0.2.1'))).toBe('192.0.2.1');
  expect(connectionIp(request('10.0.0.2', ['192.0.2.1', '192.0.2.2']))).toBeUndefined();
  expect(connectionIp(request('10.0.0.2', 'x'))).toBeUndefined();
  expect(connectionIp(request('192.0.2.9', '192.0.2.1'))).toBe('192.0.2.9');
});

it('не доверяет заголовкам при пустом, глобальном или некорректном списке адресов', () => {
  for (const list of ['', '0.0.0.0/0, ::/0', '10.0.0.0/33, ::1/129, 10.0.0.0/24/1']) {
    const { connectionIp } = geoCountry(list);
    expect(connectionIp(request('10.0.0.2', '192.0.2.1'))).toBe('10.0.0.2');
    expect(connectionIp(request('::1', '192.0.2.1'))).toBe('::1');
  }
});

it('требует ключ внешнего nginx у общего сетевого адреса и не расширяет список прокси', () => {
  const key = randomBytes(32).toString('hex');
  const { connectionIp } = geoCountry('10.0.0.2', key);
  const req = request('10.0.0.2', '192.0.2.1');
  expect(connectionIp(req)).toBeUndefined();
  const wrongKey = (key[0] === '0' ? '1' : '0') + key.slice(1);
  for (const invalid of ['x', wrongKey, [key, key], key + ', ' + key]) {
    req.headers['x-geoip-proxy-token'] = invalid;
    expect(connectionIp(req)).toBeUndefined();
  }
  req.headers['x-geoip-proxy-token'] = key;
  expect(connectionIp(req)).toBe('192.0.2.1');
  expect(geoCountry('10.0.0.3', key).connectionIp(req)).toBe('10.0.0.2');
  req.headers['x-geoip-proxy-token'] = 'CHANGE_ME';
  expect(geoCountry('10.0.0.2', 'CHANGE_ME').connectionIp(req)).toBeUndefined();
});

it('проверяет внешний nginx за меняющимися адресами без доверия подсети подов', () => {
  const key = randomBytes(32).toString('hex');
  const { connectionIp } = geoCountry('', key);
  const direct = geoCountry();
  for (const peer of ['10.0.0.1', '::ffff:10.0.0.2', '2001:db8::1']) {
    const req = request(peer, '192.0.2.1');
    expect(connectionIp(req)).toBeUndefined();
    req.headers['x-geoip-proxy-token'] = key;
    expect(connectionIp(req)).toBe('192.0.2.1');
    expect(direct.connectionIp(req)).toBe(peer.replace(/^::ffff:/, ''));
  }
});

it('перечитывает заменённый файл даже с прежней датой и после сбоя возвращает подсказку', async () => {
  const { suggestedCountry } = geoCountry();
  const dir = await mkdtemp(join(tmpdir(), 'geo-country-'));
  const path = join(dir, 'country.mmdb');
  const req = request('192.0.2.1', '10.0.0.1');
  async function replace(data: Buffer) {
    await writeFile(path + '.new', data);
    await utimes(path + '.new', 1000, 1000);
    await rename(path + '.new', path);
  }
  jest.useFakeTimers();
  jest.replaceProperty(process, 'env', { ...process.env, GEOIP_COUNTRY_DB: path });
  try {
    await replace(countryDb('AM', 1));
    expect(await suggestedCountry(req)).toEqual({ suggestedCountry: '051', countrySource: 'db-ip' });
    expect(await suggestedCountry(request('10.0.0.1', '192.0.2.1'))).toBeUndefined();
    await replace(countryDb('RU', 2, 'Other-Country'));
    expect((await suggestedCountry(req))?.suggestedCountry).toBe('051');
    jest.advanceTimersByTime(60_001);
    expect(await suggestedCountry(req)).toEqual({ suggestedCountry: '643' });
    await replace(countryDb('ZZ', 3));
    jest.advanceTimersByTime(60_001);
    expect(await suggestedCountry(req)).toBeUndefined();
    await rm(path);
    jest.advanceTimersByTime(60_001);
    expect(await suggestedCountry(req)).toBeUndefined();
    await replace(countryDb('AU', 4));
    jest.advanceTimersByTime(60_001);
    expect(await suggestedCountry(req)).toEqual({ suggestedCountry: '036', countrySource: 'db-ip' });
  } finally {
    jest.useRealTimers();
    jest.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  }
});

it('устанавливает Country Lite и сохраняет действующий файл при ошибочной или устаревшей поставке', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'geo-install-'));
  const script = resolve(__dirname, '../../../../scripts/geoip/install.mjs');
  const archive = join(dir, 'country.mmdb.gz');
  const target = join(dir, 'installed', 'country.mmdb');
  const checksum = (data: Buffer) => createHash('sha1').update(data).digest('hex');
  async function install(data: Buffer, digest = checksum(data)) {
    await writeFile(archive, gzipSync(data));
    await promisify(execFile)(process.execPath, [script, archive, digest, join(dir, 'installed')]);
  }
  try {
    const active = countryDb('AM', 2);
    const newer = countryDb('RU', 3);
    await install(active);
    const original = await stat(target);
    await install(active);
    expect((await stat(target)).ino).toBe(original.ino);
    await expect(install(newer, checksum(active))).rejects.toThrow('Контрольная сумма');
    await expect(install(countryDb('RU', 1))).rejects.toThrow('новее');
    await expect(install(countryDb('RU', 3, 'Other-Country'))).rejects.toThrow('DB-IP Country Lite');
    expect(await readFile(target)).toEqual(active);
    await install(newer);
    expect(await readFile(target)).toEqual(newer);
    await writeFile(target, countryDb('RU', 1, 'Other-Country'));
    await expect(install(newer)).rejects.toThrow('другого поставщика');
    await writeFile(target, Buffer.alloc(0));
    await install(newer);
    expect(await readFile(target)).toEqual(newer);
    expect(await readdir(join(dir, 'installed'))).toEqual(['country.mmdb']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
