import axios from 'axios';
import type { StudioGeocodeResultDto } from '../org/studio-geocode.dto';

const LIMIT = 5;

export interface PhotonFeature {
  geometry?: { type?: string; coordinates?: unknown };
  properties?: Partial<Record<'name' | 'street' | 'housenumber' | 'city' | 'state' | 'country' | 'countrycode' | 'type', unknown>>;
}

export function toResult(feature: PhotonFeature | null): StudioGeocodeResultDto[] {
  const { geometry, properties } = feature ?? {};
  if (geometry?.type !== 'Point' || !Array.isArray(geometry.coordinates) || !properties) return [];
  const [lng, lat] = geometry.coordinates;
  if (typeof lat !== 'number' || typeof lng !== 'number'
      || !Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) return [];
  const street = [properties.street, properties.housenumber].filter((part) => typeof part === 'string').join(' ');
  const parts = [properties.name, street, properties.city, properties.state, properties.country];
  const label = [...new Set(parts.filter((part): part is string => typeof part === 'string' && part.length > 0))].join(', ');
  return label ? [{ label, lat, lng }] : [];
}

export async function photon(url: string, address: string) {
  const { data } = await axios.get<{ features?: (PhotonFeature | null)[] }>(url, {
    // Готовый индекс России возвращает русские названия через язык по умолчанию.
    params: { q: address.trim(), limit: LIMIT },
    timeout: 3000,
    maxRedirects: 0,
    maxContentLength: 256 * 1024,
  });
  if (!Array.isArray(data?.features)) throw new Error('Invalid Photon response');
  return data.features.slice(0, LIMIT);
}
