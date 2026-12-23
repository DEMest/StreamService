import { getNumericCodes } from 'i18n-iso-countries';
import type { AccountIdOptionsDto } from './account.dto';
import { isAccountCountry } from './account-public-id';
import type { CountryHint } from './geo-country';

const regions = new Intl.DisplayNames('ru', { type: 'region' });
const countries = Object.entries(getNumericCodes())
  .filter(([code]) => isAccountCountry(code))
  .map(([code, alpha2]) => ({ code, name: regions.of(alpha2) ?? alpha2 }))
  .sort((a, b) => a.name.localeCompare(b.name, 'ru'));

export function accountIdOptions(hint?: CountryHint): AccountIdOptionsDto {
  return { countries, ...hint };
}
