'use client';

import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { ChatCircleDots, PaperPlaneRight, Trash } from '@phosphor-icons/react';
import { api, ApiRequestError, retryRateLimitedRead, sessionVersion, type ApiSchemas } from '@/lib/api';
import { eventPath } from '@/lib/catalog';
import styles from './BoutComments.module.css';

type Page = ApiSchemas['BoutCommentPageDto'];
const date = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function BoutComments(props: { eventId: string; boutId: string }) {
  const version = sessionVersion();
  return <CommentThread key={version} {...props} version={version} />;
}

function CommentThread({ eventId, boutId, version }: { eventId: string; boutId: string; version: number }) {
  const url = `/v1/public${eventPath(eventId)}/bouts/${encodeURIComponent(boutId)}/comments`;
  const client = useQueryClient();
  const queryKey = ['public-bout-comments', eventId, boutId, version];
  const [text, setText] = useState('');
  const feed = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam, signal }) => api.get<Page>(url + (pageParam ? '?cursor=' + encodeURIComponent(pageParam) : ''), { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: page => page.nextCursor,
    retry: retryRateLimitedRead, gcTime: 0,
  });
  const action = useMutation({
    mutationFn: async (change: { text: string } | { remove: string }) => {
      if (version !== sessionVersion()) return;
      const removed = 'remove' in change ? change.remove : undefined;
      const added = removed ? await api.delete<void>(url + '/' + encodeURIComponent(removed))
        : await api.post<ApiSchemas['BoutCommentDto']>(url, change);
      if (version !== sessionVersion()) return;
      await client.cancelQueries({ queryKey });
      if (version !== sessionVersion()) return;
      // Пока шла отправка, зритель мог вернуться к записи с пустым кэшем.
      if (!client.getQueryData(queryKey)) {
        await client.invalidateQueries({ queryKey });
        return;
      }
      client.setQueryData<InfiniteData<Page>>(queryKey, data => data && {
        ...data,
        pages: data.pages.map((page, index) => ({
          ...page, items: added && !index ? [added, ...page.items] : page.items.filter(item => item.id !== removed),
        })),
      });
      if (added) setText('');
    },
  });
  const error = feed.error ?? action.error;
  if (error instanceof ApiRequestError) {
    if (error.code === 'COMMENTS_DISABLED') return <p className={styles.state} role="status">Обсуждение отключено организатором.</p>;
    if (error.status === 404 && feed.error) return <p className={styles.state} role="status">Запись недоступна.</p>;
  }
  if (!feed.data) return <p className={styles.state} role="status">
    {feed.isError ? <>Не удалось загрузить комментарии. <button onClick={() => void feed.refetch()}>Повторить</button></>
      : 'Загружаем комментарии…'}
  </p>;
  const items = feed.data.pages.flatMap(page => page.items);
  const login = !feed.data.pages[0].signedIn || (error instanceof ApiRequestError && [401, 403].includes(error.status));
  const empty = !items.length && !feed.hasNextPage;
  return <>
    {empty && <div className={styles.empty}>
      <ChatCircleDots aria-hidden size={34} />
      <p>Оставьте первый комментарий</p>
    </div>}
    {login ? <p className={styles.login}>
      {error instanceof ApiRequestError && error.code === 'CONSENT_REQUIRED'
        ? <a href="/profile">Подтвердите согласие в профиле</a>
        : empty ? <a href="/profile" className={styles.signIn}>Войти</a>
        : <><a href="/profile">Войдите</a>, чтобы оставить комментарий.</>}
    </p> : <form className={styles.form} onSubmit={event => {
      event.preventDefault();
      if (text.trim() && !action.isPending) action.mutate({ text: text.trim() });
    }}>
      {action.isError && <p role="alert">{error instanceof ApiRequestError && error.status === 429
        ? 'Слишком много комментариев. Попробуйте позже.' : 'Не удалось сохранить изменение. Попробуйте ещё раз.'}</p>}
      <textarea rows={2} placeholder="Ваш комментарий" aria-label="Ваш комментарий" maxLength={500}
        value={text} readOnly={action.isPending} onChange={event => setText(event.target.value)} />
      <button type="submit" aria-label="Отправить комментарий" disabled={!text.trim() || action.isPending}>
        <PaperPlaneRight size={21} weight="fill" aria-hidden />
      </button>
    </form>}
    <div className={styles.list} role="region" aria-label="Обсуждение записи">
      {items.map(item => <article key={item.id}>
        <div>
          <strong>{item.author}{item.mine && ' · Вы'}</strong>
          <time dateTime={item.createdAt}>{date.format(new Date(item.createdAt))}</time>
          {item.mine && <button type="button" aria-label="Удалить свой комментарий" disabled={action.isPending}
            onClick={() => action.mutate({ remove: item.id })}><Trash size={17} aria-hidden /></button>}
        </div>
        <p>{item.text}</p>
      </article>)}
      {feed.hasNextPage && <button className={styles.more} type="button" disabled={feed.isFetching}
        onClick={() => void feed.fetchNextPage()}>
        {feed.isFetchNextPageError ? 'Повторить загрузку' : feed.isFetchingNextPage ? 'Загружаем…' : 'Показать ещё'}
      </button>}
    </div>
  </>;
}
