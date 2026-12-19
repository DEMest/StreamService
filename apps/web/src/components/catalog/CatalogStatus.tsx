import { Broadcast, CalendarBlank, CalendarCheck, Check, Timer } from '@phosphor-icons/react';
import { markerText, markerType, type CatalogInfo } from '@/lib/catalog';
import type { ApiSchemas } from '@/lib/api';

const symbols = {
  broadcasting: Broadcast, live: Timer, upcoming: CalendarBlank, finished: Check, calendar: CalendarCheck,
};

export function CatalogStatus({ type, label }: { type: keyof typeof markerText; label?: string }) {
  const Symbol = symbols[type];
  return <span className="catalog-status" data-status={type}>
    <Symbol size="1.15em" weight="bold" aria-hidden />{label ?? markerText[type]}
  </span>;
}

export function EventStatus({ info }: { info: CatalogInfo }) {
  return <CatalogStatus type={markerType(info)} />;
}

export function Coverage({ data, calendar = false, map = false }: {
  data?: ApiSchemas['CatalogCoverageDto']; calendar?: boolean; map?: boolean;
}) {
  if (!data) return null;
  const years = [
    data.years?.length ? `Международный календарь — ${data.years.join(', ')}` : '',
    data.historicalYears?.length ? `Исторический архив — ${data.historicalYears.join(', ')}` : '',
  ].filter(Boolean);
  return <>
    {!!data.unavailable.length && <p className="catalog-notice" role="status">
      Часть международных данных временно недоступна. Турниры и записи Liga Live по-прежнему доступны.
    </p>}
    {calendar && data.enabled.length > 1 && <p className="catalog-coverage">
      {years.length ? years.join('. ') + '. ' : ''}Архив неполный. Выберите год в фильтрах, чтобы проверить другой период.
    </p>}
    {map && !!data.withoutCoordinates && <p className="catalog-coverage">
      Без координат — {data.withoutCoordinates}. Эти турниры видны в каталоге.
    </p>}
    {map && data.partial && <p className="catalog-coverage">На карте показана часть совпадений. Уточните поиск.</p>}
  </>;
}
