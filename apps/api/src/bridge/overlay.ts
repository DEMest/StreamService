import { BadRequestException, UnsupportedMediaTypeException } from '@nestjs/common';
import type { Venue } from '@prisma/client';
import * as sharp from 'sharp';
import type { OverlayDto, OverlayStyleDto, VenueOverlayDto } from './bridge.dto';

export type OverlayFiles = { logo?: Express.Multer.File[]; background?: Express.Multer.File[] };
type Settings = Pick<Venue, 'id' | 'eventId' | 'overlayDelayMs' | 'overlayEnabled' | 'overlayStyle'
  | 'overlayLogoPath' | 'overlayBackgroundPath'>;

export function overlaySettings(venue: Settings, studio = false): OverlayDto {
  const { eventId, id, overlayEnabled: overlay, overlayDelayMs: delayMs } = venue;
  const base = studio ? `/api/v1/org/events/${eventId}/bridge/venue/${id}`
    : `/api/v1/public/events/${eventId}/scoreboard/${id}`;
  const overlayStyle = studio || overlay ? venue.overlayStyle as unknown as OverlayStyleDto | null : null;
  const url = (slot: string, key: string | null) => key && (studio || overlayStyle)
    ? `${base}/overlay/${slot}?v=${key.split('/').pop()}` : undefined;
  return {
    overlay, delayMs, overlayStyle,
    logoUrl: url('logo', venue.overlayLogoPath), backgroundUrl: url('background', venue.overlayBackgroundPath),
  };
}

export function publicOverlay(venue: Settings & Pick<Venue, 'name' | 'assignmentVersion'>): VenueOverlayDto {
  return { venueId: venue.id, name: venue.name, assignmentVersion: venue.assignmentVersion, ...overlaySettings(venue) };
}

// Ссылка видна зрителям. API не запрашивает сторонний документ и не принимает ключи или учётные данные.
export function checkTemplate(value?: string) {
  if (value === undefined || value === '/overlays/score.html') return;
  try {
    const url = new URL(value);
    if (/^https:\/\//.test(value) && !url.username && !url.password && !url.search && !url.hash && !url.port &&
        /^(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/.test(url.hostname) &&
        !/\.(local|internal|localhost|home|lan)$/.test(url.hostname)) return;
  } catch { /* Сообщение одинаковое для ошибок формата и запрещённых адресов. */ }
  throw new BadRequestException('Нужна публичная HTTPS-ссылка на шаблон без параметров, порта и пароля');
}

export async function overlayImage(file: Express.Multer.File, logo: boolean) {
  if (!file?.size || file.size > 2 * 1024 * 1024) throw new BadRequestException('Размер изображения до 2 МБ');
  const image = sharp(file.buffer, { limitInputPixels: 16_000_000, failOn: 'error' });
  try {
    const { format, pages } = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format) || file.mimetype !== `image/${format}` || pages > 1) {
      throw new UnsupportedMediaTypeException('Выберите статичное изображение JPEG, PNG или WebP');
    }
    return await image.rotate().resize(logo ? 360 : 1024, logo ? 144 : 420, {
      fit: 'inside', withoutEnlargement: true,
    }).webp({ quality: 86 }).toBuffer();
  } catch (error) {
    if (error instanceof UnsupportedMediaTypeException) throw error;
    throw new BadRequestException('Не удалось прочитать изображение. Максимум 16 мегапикселей');
  }
}
