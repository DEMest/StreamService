'use client';

import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMeQuery } from '@/hooks/useMe';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { homeForRole, isAdminPath } from '@/lib/sections';
import { studioHref } from '@/components/studioHref';
import { FeedbackModal } from '@/components/FeedbackModal';
import { Icon, type SymbolName } from '@/components/afisha/Icon';
import { repeatIntro } from '@/components/afisha/Brand';
import { Art } from '@/components/afisha/Ticket';
import { useSaved } from '@/components/afisha/saved';
import { pad } from '@/components/afisha/design';

const Editor = dynamic(() => import('./Editor'), {
  ssr: false,
  loading: () => <p role="status">Загружаем конструктор…</p>,
});
const Saved = dynamic(() => import('./Saved'), {
  ssr: false,
  loading: () => <p role="status">Загружаем избранное…</p>,
});

function MenuLink({ href, label, icon, note }: { href: string; label: string; icon: SymbolName; note?: string }) {
  return (
    <Link href={href} prefetch={false} className="menu-link">
      <Icon name={icon} size={23} />
      <b>{label}</b>
      {note && <span className="mono ash">{note}</span>}
      <Icon name="next" size={18} />
    </Link>
  );
}

function profileLabel(me: ApiSchemas['CurrentUserDto'] | undefined, offline: boolean) {
  if (offline) return 'Нет связи';
  if (!me) return 'Гость';
  if (me.account?.needsConsent) return 'Вход';
  if (me.account?.needsContextSelection) return 'Выбор роли';
  if (studioHref(me)) return me.role === 'org_admin' ? 'Организатор' : 'Исполнитель';
  return isAdminPath(homeForRole(me.role)) ? 'Управление' : 'Зритель';
}

export function More({ tab }: { tab: 'menu' | 'saved' | 'covers' }) {
  const query = useMeQuery(true, tab === 'covers' ? 60_000 : false);
  const me = query.isSuccess ? query.data : undefined;
  const networkError = query.isError && !(query.error instanceof ApiRequestError && query.error.status === 401);
  const studio = studioHref(me);
  const admin = me && homeForRole(me.role);
  const saved = useSaved();
  const router = useRouter();
  const client = useQueryClient();
  const [feedback, setFeedback] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const refresh = () => void query.refetch();
  const endSession = async () => {
    setLoggingOut(true);
    setLogoutError(false);
    try {
      await api.post('/v1/auth/logout', {});
      client.clear();
      router.push('/login');
    } catch {
      setLogoutError(true);
      setLoggingOut(false);
    }
  };
  const profile = profileLabel(me, networkError);
  const action = !me
    ? 'Войти в аккаунт'
    : me.account?.needsConsent
      ? 'Завершить вход'
      : me.account?.needsContextSelection
        ? 'Выбрать профиль'
        : 'Мой профиль';
  if (tab === 'saved') return <Saved />;
  // При прямом переходе дожидаемся ответа для текущей сессии даже при тёплом кэше.
  // Редактор не получает закрытых данных. Смена рабочего контекста сбрасывает холст.
  if (tab === 'covers') {
    if (query.isPending || (!query.isFetchedAfterMount && query.isFetching))
      return (
        <p className="is-checking" role="status">
          Проверяем профиль…
        </p>
      );
    if (studio && me && query.isFetchedAfterMount)
      return <Editor key={[me.sub, me.orgId, me.role, me.accountId].join(':')} />;
  }
  return (
    <>
      <div className="page-head">
        <h1>Ещё</h1>
        <button className="text-link" type="button" onClick={refresh} disabled={query.isFetching}>
          <Icon name="replay" size={17} />
          Обновить
        </button>
      </div>
      <div className="more-layout">
        <div>
          {query.isPending ? (
            <div className="identity-card is-checking" role="status">
              Проверяем профиль…
            </div>
          ) : (
            <section
              className={`identity-card${studio ? (me?.role === 'org_admin' ? ' account-organizer' : ' account-executor') : ''}`}
            >
              <div className="identity-copy">
                <span className="mono ash">Профиль</span>
                <h2>{profile}</h2>
                {networkError ? (
                  <button type="button" className="pill small" onClick={refresh}>
                    Повторить
                  </button>
                ) : (
                  <Link href="/profile" prefetch={false} className="pill small">
                    {action}
                    <Icon name="arrow" size={17} />
                  </Link>
                )}
              </div>
              <div className="identity-art" aria-hidden>
                <i />
                <Art art="clinch" prominent />
              </div>
            </section>
          )}
          {tab === 'covers' && !networkError && (
            <p role="status" className="af-access-note">
              Раздел доступен организаторам и исполнителям турниров.
            </p>
          )}
          {me?.orgSlug && (
            <MenuLink href={`/watch/${encodeURIComponent(me.orgSlug)}`} label="Моя страница" icon="play" />
          )}
          {!me && !query.isPending && !networkError && (
            <MenuLink href="/login" label="Вход для организаций" icon="user" />
          )}
          {admin && isAdminPath(admin) && (
            <a className="menu-link" href={admin}>
              <Icon name="grid" />
              <b>{me.role === 'ad_manager' ? 'Реклама' : 'Организации'}</b>
              <Icon name="arrow" />
            </a>
          )}
        </div>
        <div className="menu-list">
          {studio && (
            <section className="workspace">
              <span className="mono ash">Мои инструменты</span>
              <Link href="/more?tab=covers" prefetch={false} className="tool-link">
                <span className="tool-sign">
                  <Icon name="art" size={27} />
                </span>
                <span className="col">
                  <b>Обложки</b>
                  <small>Конструктор для турниров</small>
                </span>
                <Icon name="next" size={20} />
              </Link>
              <MenuLink href={studio} label={me?.role === 'org_admin' ? 'Студия' : 'Мои турниры'} icon="grid" />
            </section>
          )}
          <MenuLink
            href="/more?tab=saved"
            label="Избранное"
            icon="bookmark"
            note={saved.size ? pad(saved.size) : undefined}
          />
          <MenuLink href="/athletes" label="Спортсмены" icon="people" />
          <MenuLink href="/search" label="Поиск" icon="search" />
          <MenuLink href="/map" label="Карта турниров" icon="calendar" />
          <MenuLink href="/organizations" label="Организации" icon="grid" />
          <details className="help-view">
            <summary className="menu-link">
              <Icon name="hold" size={23} />
              <b>Как смотреть</b>
              <Icon name="down" size={18} />
            </summary>
            <p>
              Листайте афишу в сторону или используйте стрелки на клавиатуре. Нажмите на плакат, чтобы открыть
              карточку.
            </p>
            <p>
              Удерживайте плакат с видео для быстрого просмотра. Если в кадре несколько ковров, двигайте палец влево
              и вправо, чтобы выбрать один.
            </p>
            <p>Закладки сохраняются в этом браузере. Подписки на турниры доступны в профиле.</p>
          </details>
          <MenuLink href="/faq" label="Вопросы и ответы" icon="info" />
          <button className="menu-link" type="button" onClick={() => setFeedback(true)}>
            <Icon name="user" />
            <b>Обратная связь</b>
            <Icon name="next" size={18} />
          </button>
          <Link href="/" prefetch={false} className="menu-link" onClick={repeatIntro}>
            <Icon name="replay" />
            <b>Повторить заставку</b>
            <Icon name="next" size={18} />
          </Link>
          {me && (
            <button className="menu-link" type="button" disabled={loggingOut} onClick={endSession}>
              <Icon name="back" />
              <b>Выйти</b>
            </button>
          )}
          {logoutError && <p role="alert">Не удалось выйти. Попробуйте ещё раз.</p>}
        </div>
      </div>
      {feedback && <FeedbackModal onClose={() => setFeedback(false)} />}
    </>
  );
}
