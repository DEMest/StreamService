import { getNumericCodes } from 'i18n-iso-countries';
import type { AccountIdOptionsDto } from './account.dto';
import { isAccountCountry } from './account-public-id';

const regions = new Intl.DisplayNames('ru', { type: 'region' });
const countries = Object.entries(getNumericCodes())
  .filter(([code]) => isAccountCountry(code))
  .map(([code, alpha2]) => ({ code, name: regions.of(alpha2) ?? alpha2 }))
  .sort((a, b) => a.name.localeCompare(b.name, 'ru'));

// Date.parse принимает и "0Z", и несуществующие дни февраля. Ошибка оператора
// не должна запускать необратимую выдачу 000 раньше объявленного срока.
export function idMigrationDate(raw: string | undefined): string | undefined {
  if (!raw || !/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(raw)) return;
  const date = new Date(raw);
  if (Number.isFinite(date.getTime()) && date.toISOString() === raw.replace(/(:\d\d)Z$/, '$1.000Z')) {
    return date.toISOString();
  }
}

export function accountIdDeadline(): string | undefined {
  return idMigrationDate(process.env.ACCOUNT_ID_DEADLINE);
}

export function accountIdOptions(suggestedCountry?: string): AccountIdOptionsDto {
  return {
    countries,
    suggestedCountry: isAccountCountry(suggestedCountry) ? suggestedCountry : undefined,
    deadline: accountIdDeadline(),
  };
}
