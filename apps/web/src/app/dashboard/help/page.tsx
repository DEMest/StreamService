'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DashboardLayout } from '@/components/DashboardLayout';
import { inputClass, panelClass, studioEventsUrl } from '@/components/dashboard/tournament/StudioFields';
import { api, type ApiSchemas } from '@/lib/api';
import { searchArticles } from './search';

type Article = ApiSchemas['StudioArticleDto'];

function ArticleBody({ body }: { body: string }) {
  return <div className="mt-4 space-y-3 text-base leading-7 text-studio-body">
    {body.split('\n\n').map((block, i) => block.startsWith('## ')
      ? <h3 key={i} className="pt-2 font-semibold text-studio-title">{block.slice(3)}</h3>
      : <p key={i} className="whitespace-pre-line">{block}</p>)}
  </div>;
}

export default function StudioHelpPage({ searchParams }: { searchParams: { article?: string } }) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(searchParams.article ?? 'getting-started');
  useEffect(() => {
    setSelected(searchParams.article ?? 'getting-started');
    setSearch('');
  }, [searchParams.article]);
  const reader = useRef<HTMLElement>(null);
  const [reading, setReading] = useState(false);
  useEffect(() => {
    if (!reading) return;
    reader.current?.focus();
    reader.current?.scrollIntoView({ block: 'start' });
    setReading(false);
  }, [reading]);
  const help = useQuery({
    queryKey: ['studio-help'],
    queryFn: ({ signal }) => api.get<Article[]>(studioEventsUrl + '/assistant/help', { signal }),
    retry: false,
  });
  const articles = help.data ?? [];
  const visible = searchArticles(articles, search);
  const active = search.trim() ? visible[0] : visible.find(article => article.id === selected) ?? visible[0];

  function open(article: Article) {
    setSearch('');
    setSelected(article.id);
    setReading(true);
  }

  return <DashboardLayout section="help" containerClassName="max-w-6xl px-4 sm:px-6">
    <div className="space-y-5 py-5 text-studio-body sm:py-8 [overflow-wrap:anywhere]">
      <Link href="/dashboard" className="inline-flex min-h-11 items-center text-sm text-studio-muted lg:hidden">← Студия</Link>
      <h1 className="text-2xl font-semibold text-studio-title">Справка Студии</h1>
      {help.isPending && <p role="status">{help.isPaused ? 'Ждём подключения к сети…' : 'Загружаем статьи…'}</p>}
      {help.isError && <p role="alert">Не удалось обновить справку. <button className="underline"
        onClick={() => void help.refetch()}>Повторить</button></p>}
      {help.data && <div className="grid items-start gap-5 lg:grid-cols-[19rem_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3">
          <input type="search" aria-label="Поиск по статьям" placeholder="Поиск по статьям" className={inputClass}
            value={search} onChange={event => setSearch(event.target.value)} />
          <nav aria-label="Статьи справки" className="max-h-56 overflow-y-auto lg:max-h-none">
            {visible.map(article => <button key={article.id} aria-current={active === article ? 'true' : undefined}
              onClick={() => open(article)}
              className="block min-h-11 w-full rounded-lg px-3 py-2 text-left text-sm text-studio-label hover:bg-studio-soft aria-[current=true]:bg-studio-soft aria-[current=true]:font-semibold aria-[current=true]:text-studio-accent">
              {article.title}
            </button>)}
          </nav>
          {!active && <p role="status">{articles.length ? 'Ничего не найдено. Попробуйте другое слово.' : 'Статей пока нет.'}</p>}
        </div>
        <article ref={reader} tabIndex={-1} hidden={!active} className={panelClass + ' min-w-0 scroll-mt-6 outline-none'}>
          {active && <><h2 className="text-xl font-semibold text-studio-title">{active.title}</h2>
            <ArticleBody body={active.body} /></>}
        </article>
      </div>}
    </div>
  </DashboardLayout>;
}
