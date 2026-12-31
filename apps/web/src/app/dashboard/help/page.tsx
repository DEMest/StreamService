'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '@/components/afisha/Icon';
import { FormLoading } from '@/components/FormLoading';
import { studioEventsUrl } from '@/components/dashboard/tournament/StudioFields';
import { api, type ApiSchemas } from '@/lib/api';
import { searchArticles } from '../../../../../api/src/common/studio-search';
import './help.css';

type Article = ApiSchemas['StudioArticleDto'];

function ArticleBody({ body }: { body: string }) {
  return <div className="studio-article-text">
    {body.split('\n\n').map((block, i) => block.startsWith('## ')
      ? <h3 key={i}>{block.slice(3)}</h3>
      : <p key={i}>{block}</p>)}
  </div>;
}

export default function StudioHelpPage({ searchParams }: { searchParams: { article?: string } }) {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(searchParams.article ?? 'getting-started');
  const reader = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [reading, setReading] = useState(!!searchParams.article);
  const help = useQuery({
    queryKey: ['studio-help'],
    queryFn: ({ signal }) => api.get<Article[]>(studioEventsUrl + '/assistant/help', { signal }),
    retry: false,
  });
  const articles = help.data ?? [];
  const visible = searchArticles(articles, search);
  const active = search.trim() ? visible[0] : visible.find(article => article.id === selected) ?? visible[0];

  useEffect(() => {
    setSelected(searchParams.article ?? 'getting-started');
    setSearch('');
  }, [searchParams.article]);
  useEffect(() => {
    if (!reading || !active) return;
    reader.current?.focus({ preventScroll: true });
    reader.current?.scrollIntoView({ block: 'start' });
    setReading(false);
  }, [reading, active]);

  function open(article: Article) {
    setSearch('');
    setSelected(article.id);
    setExpanded(false);
    setReading(true);
    if (article.id !== searchParams.article) {
      router.push('/dashboard/help?article=' + encodeURIComponent(article.id), { scroll: false });
    }
  }

  return <div className="studio-help">
    <h1 className="studio-heading">Справка Студии</h1>
    {help.isPending && (help.isPaused
      ? <p role="status">Ждём подключения к сети…</p>
      : <FormLoading>Загружаем статьи…</FormLoading>)}
    {help.isError && <p role="alert">Не удалось обновить справку. <button className="underline"
      onClick={() => void help.refetch()}>Повторить</button></p>}
    {help.data && <div className="studio-library">
      <div className="studio-help-index">
        <label>
          <Icon name="search" size={20} />
          <input ref={input} type="search" aria-label="Поиск по статьям" placeholder="Поиск по статьям"
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && active) open(active);
            }}
            value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        <nav id="help-index" aria-label="Статьи справки" data-expanded={expanded || undefined}>
          {visible.map(article => <button key={article.id} type="button" aria-current={active === article || undefined}
            onClick={() => open(article)}>{article.title}</button>)}
        </nav>
        {visible.length > 3 && <button className="studio-help-more" type="button" aria-controls="help-index"
          aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Свернуть список' : `Все статьи · ${visible.length}`}
          <Icon name="down" size={16} />
        </button>}
        {!active && <p role="status">{articles.length ? 'Ничего не найдено. Попробуйте другое слово.' : 'Статей пока нет.'}</p>}
      </div>
      <article ref={reader} tabIndex={-1} hidden={!active}>
        {active && <>
          <h2>{active.title}</h2>
          <ArticleBody body={active.body} />
          <button type="button" className="studio-button" onClick={() => {
            input.current?.focus({ preventScroll: true });
            input.current?.scrollIntoView({ block: 'center' });
          }}>К поиску по статьям</button>
        </>}
      </article>
    </div>}
  </div>;
}
