function readShop() {
  const shopId = process.env.YOOKASSA_TEST_SHOP_ID?.trim();
  const site = process.env.SITE_URL?.trim().replace(/\/$/, '');
  if (!shopId || !/^\d+$/.test(shopId) || !site) return null;
  const allowed = process.env.NODE_ENV === 'production'
    ? site === 'https://liga-live.ru'
    : /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(site);
  if (!allowed || !URL.canParse(site)) return null;
  const key = process.env.YOOKASSA_TEST_SECRET_KEY?.trim();
  return { shopId, site, key: key?.startsWith('test_') ? key : null };
}

// Процессы без ключа могут проверять ранее выданные права по ID магазина.
export function yookassaShop() {
  const shop = readShop();
  return shop && { shopId: shop.shopId, enabled: !!shop.key };
}

export function yookassaCredentials() {
  const shop = readShop();
  return shop?.key ? shop : null;
}
