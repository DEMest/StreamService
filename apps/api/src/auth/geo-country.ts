import type { Request } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { BlockList, isIP } from 'node:net';
import { alpha2ToNumeric } from 'i18n-iso-countries';
import { CountryResponse, Reader } from 'mmdb-lib';
import { isAccountCountry } from './account-public-id';

function proxyList(cidrs: string): BlockList {
  const proxies = new BlockList();
  for (const entry of cidrs.split(',')) {
    const [host, prefix, extra] = entry.trim().split('/');
    const family = isIP(host);
    if (!family || extra !== undefined) continue;
    const type = family === 4 ? 'ipv4' : 'ipv6';
    if (prefix === undefined) proxies.addAddress(host, type);
    else if (/^[1-9]\d{0,2}$/.test(prefix) && Number(prefix) <= (family === 4 ? 32 : 128)) {
      proxies.addSubnet(host, Number(prefix), type);
    }
  }
  return proxies;
}

const addresses = process.env.GEOIP_TRUSTED_PROXIES?.trim();
const proxies = addresses ? proxyList(addresses) : undefined;
const expectedToken = process.env.GEOIP_PROXY_TOKEN;
const tokenFormat = /^[a-f0-9]{64}$/;

// На обоих путях edge перезаписывает X-Real-IP. В X-Forwarded-For остаётся клиентский ввод.
export function connectionIp(req: Pick<Request, 'headers' | 'socket'>): string | undefined {
  const peer = req.socket?.remoteAddress?.replace(/^::ffff:/i, '');
  if (!peer || !isIP(peer)) return;
  if (!proxies && !expectedToken) return peer;
  if (proxies && !proxies.check(peer, isIP(peer) === 4 ? 'ipv4' : 'ipv6')) return peer;
  // За NodePort и сменяемыми подами nginx подтверждает источник запроса.
  // Если ограничены и адреса, и ключ, должны совпасть оба.
  if (expectedToken) {
    const token = req.headers['x-geoip-proxy-token'];
    if (!tokenFormat.test(expectedToken) || typeof token !== 'string' || !tokenFormat.test(token) ||
      !timingSafeEqual(Buffer.from(expectedToken), Buffer.from(token))) return;
  }
  const real = req.headers['x-real-ip'];
  return typeof real === 'string' && isIP(real) ? real : undefined;
}

export type CountryHint = { suggestedCountry: string; countrySource?: 'db-ip' };
type CountryDb = { reader: Reader<CountryResponse>; modified: number; inode: number };
let database: Promise<CountryDb | undefined> | undefined;
let checkAfter = 0;

async function load(path: string, previous?: Promise<CountryDb | undefined>): Promise<CountryDb | undefined> {
  const current = await previous;
  const { mtimeMs, ino } = await stat(path);
  if (current?.modified === mtimeMs && current.inode === ino) return current;
  return { reader: new Reader<CountryResponse>(await readFile(path)), modified: mtimeMs, inode: ino };
}

export async function suggestedCountry(req: Request): Promise<CountryHint | undefined> {
  const path = process.env.GEOIP_COUNTRY_DB;
  const ip = connectionIp(req);
  if (!path || !ip) return;
  try {
    if (!database || Date.now() >= checkAfter) {
      checkAfter = Date.now() + 60_000;
      database = load(path, database).catch(() => undefined);
    }
    const db = await database;
    if (!db) return;
    const alpha2 = db.reader.get(ip)?.country?.iso_code;
    const code = alpha2 && alpha2ToNumeric(alpha2);
    if (!code || !isAccountCountry(code)) return;
    return {
      suggestedCountry: code,
      countrySource: db.reader.metadata.databaseType === 'DBIP-Country-Lite' ? 'db-ip' : undefined,
    };
  } catch {
    return undefined;
  }
}
