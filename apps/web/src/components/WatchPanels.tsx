import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Archive, CaretLeft, ChatCircle, LockSimple, SquaresFour, TelevisionSimple } from '@phosphor-icons/react';
import type { ApiSchemas } from '@/lib/api';
import { sectionHref } from '@/lib/tournament-sections';
import { OrgAvatar } from './OrgAvatar';
import { FeedbackButton } from './FeedbackButton';

interface WatchBarProps {
  orgSlug: string;
  streamSlug: string;
  orgHref: string;
  orgTitle: string;
  hasImage?: boolean;
  streamTitle: string;
  tournamentId?: string;
  tournaments?: ApiSchemas['LiveTournamentDto'][];
  archive?: string;
  live: boolean;
  chatOpen: boolean;
  toggleChat?: () => void;
}

export function WatchBar({ orgSlug, streamSlug, orgHref, orgTitle, hasImage, streamTitle, archive,
  live, tournamentId, tournaments, chatOpen, toggleChat }: WatchBarProps) {
  const router = useRouter();
  return <div className="watch-bar">
    <Link className="watch-owner" href={orgHref} prefetch={false} title={orgTitle}>
      <CaretLeft aria-hidden />
      <OrgAvatar orgSlug={orgSlug} orgName={orgTitle} hasImage={hasImage} size={38} />
      <span>{orgTitle}</span>
    </Link>
    {streamTitle && <h1 title={streamTitle}>{streamTitle}</h1>}
    {live && <span className="watch-live"><span className="catalog-air-dot" aria-hidden />В эфире</span>}
    <div className="catalog-buttons">
      <span className="hidden lg:contents"><FeedbackButton variant="panel" context={{ orgSlug, streamSlug }} /></span>
      {live && tournamentId && <Link className="catalog-action watch-tournament" prefetch={false}
        href={sectionHref(tournamentId, 'broadcasts')} aria-label="Смотреть турнир">
        <SquaresFour weight="fill" aria-hidden /><span>Смотреть турнир</span>
      </Link>}
      {live && !tournamentId && tournaments && tournaments.length > 1 && (
        <label className="catalog-action watch-tournament relative">
          <SquaresFour weight="fill" aria-hidden /><span>Выбрать турнир</span>
          <select className="absolute inset-0 w-full h-full opacity-0" aria-label="Выбрать турнир" value=""
            onChange={e => router.push(sectionHref(e.target.value, 'broadcasts'))}>
            <option value="" disabled>Выбрать турнир</option>
            {tournaments.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        </label>
      )}
      {archive && <Link className="catalog-outline" href={archive} prefetch={false}><Archive aria-hidden />Архив</Link>}
      {toggleChat && <button type="button" className="catalog-outline" onClick={toggleChat}
        aria-controls="watch-chat" aria-expanded={chatOpen} aria-label={chatOpen ? 'Скрыть чат' : 'Открыть чат'}>
        <ChatCircle aria-hidden />Чат
      </button>}
    </div>
  </div>;
}

export function WatchIdle({ denied, pending, retry, archive }: {
  denied: boolean;
  pending: boolean;
  retry?: () => void;
  archive?: string;
}) {
  if (denied) return <div className="watch-idle" role="status">
    <LockSimple size={52} aria-hidden />
    <h2>Трансляция закрыта</h2>
    <p>Организатор ограничил доступ. Смотреть можно только по ссылке-приглашению.</p>
  </div>;
  if (retry) return <div className="watch-idle" role="alert">
    <h2>Не удалось загрузить трансляцию</h2>
    <button className="catalog-action" type="button" onClick={retry}>Повторить</button>
  </div>;
  return <div className="watch-idle" role="status">
    <TelevisionSimple size={56} weight="light" aria-hidden />
    {pending ? <p>Подключаемся к трансляции…</p> : <>
      <h2>Нет активной трансляции</h2>
      <p>Когда начнётся эфир, видео появится здесь.</p>
      {archive && <Link className="catalog-action" href={archive} prefetch={false}>
        <Archive aria-hidden />Открыть архив
      </Link>}
    </>}
  </div>;
}
