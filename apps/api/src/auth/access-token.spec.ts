import {
  bearerFromAuthorization,
  extractHttpAccessToken,
  extractSocketAccessToken,
  isJwtCompact,
} from './access-token';

describe('access-token helpers', () => {
  describe('bearerFromAuthorization', () => {
    it('достаёт JWT compact из Bearer', () => {
      expect(bearerFromAuthorization('Bearer abc.def.ghi')).toBe('abc.def.ghi');
      expect(bearerFromAuthorization('bearer aaa.bbb.ccc')).toBe('aaa.bbb.ccc');
    });

    it('пусто на мусоре и отсутствии схемы', () => {
      expect(bearerFromAuthorization(undefined)).toBeUndefined();
      expect(bearerFromAuthorization('Basic x.y.z')).toBeUndefined();
      expect(bearerFromAuthorization('Bearer')).toBeUndefined();
      expect(bearerFromAuthorization('Bearer not-a-jwt')).toBeUndefined();
      expect(bearerFromAuthorization('Bearer only.two')).toBeUndefined();
    });

    it('отклоняет хвост и лишние символы после токена', () => {
      expect(bearerFromAuthorization('Bearer abc.def.ghi extra')).toBeUndefined();
      expect(bearerFromAuthorization('Bearer abc.def.ghi,')).toBeUndefined();
      expect(bearerFromAuthorization('Bearer\tabc.def.ghi')).toBeUndefined();
    });
  });

  describe('extractHttpAccessToken', () => {
    it('Authorization важнее cookie', () => {
      expect(
        extractHttpAccessToken({
          headers: { authorization: 'Bearer from.hdr.tok' },
          cookies: { access_token: 'from-cookie' },
        }),
      ).toBe('from.hdr.tok');
    });

    it('без заголовка берёт cookie', () => {
      expect(
        extractHttpAccessToken({
          headers: {},
          cookies: { access_token: 'from-cookie' },
        }),
      ).toBe('from-cookie');
    });

    it('битый Bearer не откатывается на cookie', () => {
      expect(
        extractHttpAccessToken({
          headers: { authorization: 'Bearer abc.def.ghi extra' },
          cookies: { access_token: 'from-cookie' },
        }),
      ).toBeUndefined();
      expect(
        extractHttpAccessToken({
          headers: { authorization: 'Bearer not-jwt' },
          cookies: { access_token: 'from-cookie' },
        }),
      ).toBeUndefined();
    });

    it('не-Bearer Authorization не блокирует cookie', () => {
      expect(
        extractHttpAccessToken({
          headers: { authorization: 'Basic x' },
          cookies: { access_token: 'from-cookie' },
        }),
      ).toBe('from-cookie');
    });
  });

  describe('extractSocketAccessToken', () => {
    it('предпочитает handshake.auth.token', () => {
      expect(
        extractSocketAccessToken({
          auth: { token: 'auth.tok.en' },
          headers: { authorization: 'Bearer hdr.tok.en' },
        }),
      ).toBe('auth.tok.en');
    });

    it('иначе читает Authorization', () => {
      expect(
        extractSocketAccessToken({
          auth: {},
          headers: { authorization: 'Bearer hdr.tok.en' },
        }),
      ).toBe('hdr.tok.en');
    });

    it('отклоняет auth.token не JWT compact', () => {
      expect(
        extractSocketAccessToken({
          auth: { token: 'not-a-jwt' },
          headers: {},
        }),
      ).toBeUndefined();
    });
  });

  describe('isJwtCompact', () => {
    it('три сегмента base64url', () => {
      expect(isJwtCompact('a.b.c')).toBe(true);
      expect(isJwtCompact('a.b')).toBe(false);
      expect(isJwtCompact('a.b.c.d')).toBe(false);
    });
  });
});
