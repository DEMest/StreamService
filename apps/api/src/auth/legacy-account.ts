export const LEGACY_ACCOUNT_DOMAIN = '@legacy.local';

// Подтверждение почты может совпасть с пакетной выдачей ID. В обоих случаях
// префикс старого аккаунта определяется его типом, независимо от IP.
export function backfillCountry(email: string): '000' | '643' {
  return email.toLowerCase().endsWith(LEGACY_ACCOUNT_DOMAIN) ? '000' : '643';
}
