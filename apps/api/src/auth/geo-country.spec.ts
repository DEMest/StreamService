import type { Request } from 'express';
import { BlockList } from 'node:net';
import { Reader } from 'mmdb-lib';
import { connectionIp, suggestedCountry } from './geo-country';

const get = jest.fn();
jest.mock('mmdb-lib', () => ({ Reader: jest.fn().mockImplementation(() => ({ get: (...args: unknown[]) => get(...args) })) }));

function request(remoteAddress: string, real: string | string[]) {
  return { socket: { remoteAddress }, headers: { 'x-real-ip': real, 'x-forwarded-for': '192.0.2.3' } } as unknown as Request;
}

it('берёт X-Real-IP только от доверенного узла и не читает цепочку X-Forwarded-For', () => {
  const proxies = new BlockList();
  proxies.addSubnet('10.0.0.0', 24);
  expect(connectionIp(request('::ffff:10.0.0.2', '2001:db8::1'), proxies)).toBe('2001:db8::1');
  expect(connectionIp(request('10.0.0.2', ['192.0.2.1', '192.0.2.2']), proxies)).toBeUndefined();
  expect(connectionIp(request('10.0.0.2', 'x'), proxies)).toBeUndefined();
  expect(connectionIp(request('192.0.2.9', '192.0.2.1'), proxies)).toBe('192.0.2.9');
});

it('сохраняет ведущие нули, перечитывает базу и при сбое оставляет ручной выбор', async () => {
  jest.useFakeTimers();
  jest.replaceProperty(process, 'env', { ...process.env, GEOIP_COUNTRY_DB: __filename });
  try {
    const req = request('192.0.2.1', '192.0.2.2');
    get.mockReturnValueOnce({ country: { iso_code: 'AM' } }).mockReturnValueOnce({ country: { iso_code: 'ZZ' } });
    expect(await suggestedCountry(req)).toBe('051');
    expect(get).toHaveBeenCalledWith('192.0.2.1');
    expect(await suggestedCountry(req)).toBeUndefined();
    expect(Reader).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(60_001);
    process.env.GEOIP_COUNTRY_DB += '.missing';
    expect(await suggestedCountry(req)).toBeUndefined();
    expect(get).toHaveBeenCalledTimes(2);
  } finally { jest.useRealTimers(); jest.restoreAllMocks(); }
});
