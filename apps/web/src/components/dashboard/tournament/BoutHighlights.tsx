'use client';

import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiSchemas } from '@/lib/api';
import { buttonClass, ErrorMessage, primaryClass, studioEventsUrl } from './StudioFields';

type Props = { eventId: string; boutId: string; timeZone: string | null };
type Moments = ApiSchemas['StudioBoutHighlightsDto'];
type Selection = ApiSchemas['StudioBoutHighlightSelectionDto'];
const limit = 6;

export function BoutHighlights(props: Props) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <div className="w-full min-w-0">
    <button type="button" className={buttonClass} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      Лучшие моменты
    </button>
    <div id={id}>{open && <Editor {...props} />}</div>
  </div>;
}

function Editor({ eventId, boutId, timeZone }: Props) {
  const client = useQueryClient();
  const path = `${studioEventsUrl}/${encodeURIComponent(eventId)}/bouts/${encodeURIComponent(boutId)}/highlights`;
  const queryKey = ['studio-bout-highlights', eventId, boutId];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.get<Moments>(path, { signal }),
    staleTime: Infinity, gcTime: 0, retry: false,
  });
  // undefined — нет правок, null — автовыбор, [] — показ только полной записи.
  const [draft, setDraft] = useState<string[] | null>();
  const save = useMutation({
    mutationFn: (input: Selection) => api.put<Moments>(path, input),
    onSuccess: async result => {
      // При быстром повторном открытии мог начаться GET со старой подборкой.
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, result);
      setDraft(undefined);
      await client.invalidateQueries({ queryKey: ['bout-highlights', eventId, boutId] });
    },
  });
  if (query.isPending || query.isFetching) return <p role="status" className="py-3 text-sm text-studio-muted">Загружаем моменты…</p>;
  if (query.isError) return <div className="mt-2 space-y-2">
    <p role="alert" className="text-sm text-studio-red">Не удалось загрузить моменты.</p>
    <button type="button" className={buttonClass} onClick={() => void query.refetch()}>Повторить</button>
  </div>;

  const { candidates, highlights, actionIds } = query.data;
  if (!candidates.length) return <p className="py-3 text-sm text-studio-muted">
    На табло нет оценённых действий. Когда запись будет доступна, зрители смогут посмотреть её целиком.
  </p>;
  const auto = (draft === undefined ? actionIds : draft) === null;
  const selected = draft === undefined ? highlights.map(item => item.actionId)
    : draft ?? candidates.slice(0, limit).map(item => item.actionId);
  const clock = new Intl.DateTimeFormat('ru-RU', { timeZone: timeZone ?? undefined, timeStyle: 'medium' });

  function change(ids: string[] | null) {
    save.reset();
    setDraft(ids);
  }

  return <div className="mt-3 space-y-3 rounded-xl border border-studio-control p-3 text-sm text-studio-body">
    <p className="font-medium">{auto ? 'Автовыбор по баллам' : 'Ручной выбор'} · {selected.length} из {limit}</p>
    <p className="text-studio-muted">{!selected.length ? 'Зрители увидят запись целиком.'
      : selected.length === limit ? 'Чтобы заменить момент, снимите отметку и выберите другой.'
      : 'Отмечайте моменты в том порядке, в котором их увидят зрители.'}</p>
    <fieldset className="grid min-w-0 gap-2 sm:grid-cols-2" disabled={save.isPending}>
      <legend className="mb-1 text-xs text-studio-muted">{timeZone ? 'Время турнира' : 'Ваше местное время'}</legend>
      {candidates.map(item => {
        const { actionId, corner, points } = item;
        const index = selected.indexOf(actionId);
        const disabled = index < 0 && selected.length >= limit;
        return <label key={actionId} className={`flex min-h-12 items-center gap-3 rounded-lg border p-2
          ${index >= 0 ? 'border-studio-primary bg-studio-inset' : 'border-studio-control'} ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
          <input type="checkbox" className="size-5 shrink-0 accent-studio-primary" checked={index >= 0} disabled={disabled}
            onChange={() => change(index >= 0 ? selected.filter(id => id !== actionId) : [...selected, actionId])} />
          <span>
            <span className={corner === 'red' ? 'text-studio-red' : 'text-studio-blue'}>
              {corner === 'red' ? 'Красный' : 'Синий'} +{points}
            </span>
            <span className="block text-xs tabular-nums text-studio-label">
              {clock.format(new Date(item.startsAt))} – {clock.format(new Date(item.endsAt))}
            </span>
          </span>
          {index >= 0 && <span className="ml-auto text-studio-label">№{index + 1}</span>}
        </label>;
      })}
    </fieldset>
    {selected.length > 0 && <p className="text-xs text-studio-muted">
      Моменты видны зрителям только при наличии публичной записи схватки.
    </p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={buttonClass} disabled={save.isPending || !selected.length}
        onClick={() => change([])}>Убрать все</button>
      <button type="button" className={buttonClass} disabled={save.isPending || auto}
        onClick={() => change(null)}>Вернуть автовыбор</button>
      <button type="button" className={primaryClass} disabled={save.isPending || draft === undefined}
        onClick={() => { if (draft !== undefined) save.mutate({ actionIds: draft }); }}>
        {save.isPending ? 'Сохраняем…' : 'Сохранить моменты'}
      </button>
    </div>
    {save.isSuccess && <p role="status" className="text-studio-success">Подборка сохранена</p>}
    <ErrorMessage error={save.error} />
    {save.isError && <button type="button" className={buttonClass}
      onClick={() => { save.reset(); setDraft(undefined); void query.refetch(); }}>Загрузить заново</button>}
  </div>;
}
