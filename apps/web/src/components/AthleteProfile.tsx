'use client';

import { useEffect, useRef } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, ApiRequestError, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { athletePath } from '@/lib/catalog';
import { BOUT_STATUS_LABELS } from '@/lib/scoreboard';
import { AthleteAvatar } from './AthleteFace';
import { BoutResult, boutScoreText } from './BoutResult';

export function AthleteBout({ bout, catalog = false }: { bout: ApiSchemas['AthleteBoutDto']; catalog?: boolean }) {
  const date = bout.startedAt ?? bout.scheduledAt;
  const red = bout.redAthlete?.lastName || (catalog && bout.redLabel);
  const blue = bout.blueAthlete?.lastName || (catalog && bout.blueLabel);
  return (
    <li>
      <Link href={`/events/${encodeURIComponent(bout.eventId)}?boutId=${encodeURIComponent(bout.id)}`}
        prefetch={false} className="flex items-center gap-2 rounded-xl bg-zinc-900 p-4 hover:bg-zinc-800">
        <div className="min-w-0 flex-1 space-y-2 break-words">
          {!catalog && <p className="text-sm text-zinc-300">{bout.eventTitle}</p>}
          <div className="flex items-center gap-2 font-semibold">
            <span className="min-w-0 flex-1 text-rose-200">
              {red && <small className={catalog ? 'block' : 'hidden lg:block'}>Красный угол</small>}
              {red || 'Красный угол'}
            </span>
            <span className="whitespace-nowrap text-lg tabular-nums">
              {bout.status === 'waiting' ? '—' : boutScoreText(bout)}
            </span>
            <span className="min-w-0 flex-1 text-right text-sky-200">
              {blue && <small className={catalog ? 'block' : 'hidden lg:block'}>Синий угол</small>}
              {blue || 'Синий угол'}
            </span>
          </div>
          <BoutResult bout={bout} />
          <p className="text-xs text-zinc-400">
            {[BOUT_STATUS_LABELS[bout.status], `Ковёр ${bout.venueNumber}`,
              catalog && bout.weightClass, catalog && bout.hasRecording && 'Смотреть запись',
              date && new Date(date).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })].filter(Boolean).join(' · ')}
          </p>
        </div>
        <CaretRight size={16} aria-hidden className="shrink-0 text-zinc-400" />
      </Link>
    </li>
  );
}

export function AthleteProfile({ eventId, athleteId, modal = false }: {
  eventId: string; athleteId: string; modal?: boolean;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const eventPath = `/events/${encodeURIComponent(eventId)}`;
  const profile = useInfiniteQuery({
    queryKey: ['athlete-profile', eventId, athleteId],
    queryFn: ({ pageParam, signal }) => {
      const cursor = pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : '';
      return api.get<ApiSchemas['AthleteProfileDto']>(
        `/v1/public${eventPath}/athletes/${encodeURIComponent(athleteId)}${cursor}`, { signal },
      );
    },
    initialPageParam: null as string | null,
    getNextPageParam: page => page.bouts.nextCursor,
    retry: retryRateLimitedRead,
    gcTime: 0,
  });
  const missing = profile.error instanceof ApiRequestError && profile.error.status === 404;
  const athlete = !missing && profile.data?.pages[0].athlete;
  const bouts = profile.data?.pages.flatMap(page => page.bouts.items) ?? [];

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  const backClass = 'inline-flex min-h-11 items-center gap-1 rounded-lg px-1 text-sm text-zinc-300 hover:bg-zinc-800';
  const content = (
    <div className="mx-auto max-w-xl space-y-5 px-4 pb-8 pt-2">
      {modal ? (
        <button type="button" className={backClass} onClick={() => router.back()}>
          <CaretLeft aria-hidden /> К схватке
        </button>
      ) : (
        <Link prefetch={false} className={backClass} href={`${eventPath}?feed=1`}>
          <CaretLeft aria-hidden /> К ленте турнира
        </Link>
      )}
      {profile.isPending && <p role="status">Загружаем профиль…</p>}
      {missing && <p role="status">Профиль спортсмена недоступен.</p>}
      {athlete && <>
        <header className="flex items-center gap-4">
          <AthleteAvatar athlete={athlete} className="size-20 bg-zinc-800 text-2xl sm:size-24" />
          <div className="min-w-0 space-y-1 break-words">
            <h1 className="text-2xl font-semibold tracking-tight">{athlete.firstName} {athlete.lastName}</h1>
            <p className="text-sm text-zinc-300">{athlete.school || 'Школа не указана'}</p>
            <Link prefetch={false} className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
              href={athletePath(athleteId)}>Полный профиль</Link>
          </div>
        </header>
        <h2 className="text-lg font-semibold">Схватки</h2>
        {bouts.length ? (
          <ul className="space-y-2">{bouts.map(bout => <AthleteBout key={bout.id} bout={bout} />)}</ul>
        ) : <p className="text-zinc-400">Пока нет схваток.</p>}
      </>}
      {!missing && (profile.isError || profile.hasNextPage) && (
        <div className="space-y-2 text-center">
          {profile.isError && <p role="status">Не удалось загрузить данные.</p>}
          <button type="button" className="min-h-11 rounded-lg bg-zinc-800 px-4 text-sm disabled:opacity-50"
            disabled={profile.isFetching}
            onClick={() => profile.isError && !profile.isFetchNextPageError ? void profile.refetch() : void profile.fetchNextPage()}>
            {profile.isFetching ? 'Загружаем…' : profile.isError ? 'Повторить' : 'Ещё схватки'}
          </button>
        </div>
      )}
    </div>
  );

  return modal ? (
    <dialog ref={dialog} aria-label="Спортсмен" onCancel={event => { event.preventDefault(); router.back(); }}
      className="viewer-page viewer-competitor h-dvh max-h-none w-full max-w-none overscroll-contain bg-zinc-950 text-zinc-100
        pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      {content}
    </dialog>
  ) : <main aria-label="Спортсмен" className="viewer-page viewer-competitor min-h-0 flex-1 overflow-y-auto bg-zinc-950 text-zinc-100">{content}</main>;
}
