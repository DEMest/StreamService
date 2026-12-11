import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import axios from 'axios';
import { ApiException } from '../common/api/api-error';
import { SlidingWindowLimiter } from '../feedback/rate-limiter';
import { PrismaService } from '../prisma/prisma.service';
import { StudioGeocodeResultDto } from './studio-geocode.dto';

const LIMIT = 5;

interface PhotonFeature {
  geometry?: { type?: string; coordinates?: unknown };
  properties?: Partial<Record<'name' | 'street' | 'housenumber' | 'city' | 'state' | 'country', unknown>>;
}

function geocoderUnavailable(): ApiException {
  return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, 'GEOCODER_UNAVAILABLE',
    'Подбор адреса недоступен. Укажите координаты вручную.');
}

function toResult(feature: PhotonFeature | null): StudioGeocodeResultDto[] {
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

@Injectable()
export class StudioGeocodeService {
  private readonly perOrg = new SlidingWindowLimiter(30, 60_000);

  constructor(private readonly prisma: PrismaService) {}

  async search(orgId: string, address: string): Promise<StudioGeocodeResultDto[]> {
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId, isActive: true }, select: { id: true },
    });
    if (!org) throw new NotFoundException('Организация не найдена');

    const url = process.env.GEOCODER_URL?.trim();
    if (!url) throw geocoderUnavailable();
    if (!this.perOrg.tryHit(orgId)) {
      throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, 'TOO_MANY_REQUESTS', 'Слишком много запросов адреса');
    }
    try {
      const { data } = await axios.get<{ features?: (PhotonFeature | null)[] }>(url, {
        // Готовый индекс России возвращает русские названия через язык по умолчанию.
        params: { q: address.trim(), limit: LIMIT },
        timeout: 3000,
        maxRedirects: 0,
        maxContentLength: 256 * 1024,
      });
      if (!Array.isArray(data?.features)) throw new Error('Invalid Photon response');
      return data.features.slice(0, LIMIT).flatMap(toResult);
    } catch {
      throw geocoderUnavailable();
    }
  }
}
