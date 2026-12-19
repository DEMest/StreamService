import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { photon, toResult } from '../common/photon';
import { ApiException } from '../common/api/api-error';
import { SlidingWindowLimiter } from '../feedback/rate-limiter';
import { PrismaService } from '../prisma/prisma.service';
import { StudioGeocodeResultDto } from './studio-geocode.dto';

function geocoderUnavailable(): ApiException {
  return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, 'GEOCODER_UNAVAILABLE',
    'Подбор адреса недоступен. Укажите координаты вручную.');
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
      return (await photon(url, address)).flatMap(toResult);
    } catch {
      throw geocoderUnavailable();
    }
  }
}
