'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DashboardLayout } from '@/components/DashboardLayout';
import {
  buttonClass, ErrorMessage, Field, inputClass, panelClass, primaryClass, studioEventsUrl,
} from '@/components/dashboard/tournament/StudioFields';
import { api, type ApiSchemas } from '@/lib/api';

type Article = ApiSchemas['StudioArticleDto'];
type Turn = ApiSchemas['StudioAnswerDto'] & { prompt: string };
const assistant = `${studioEventsUrl}/assistant`;

function Consultation({ articles, open }: { articles: Article[]; open: (article: Article) => void }) {
  const [prompt, setPrompt] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const last = turns.at(-1);

  async function ask() {
    if (busy || !prompt.trim()) return;
    setBusy(true);
    setError(null);
    const input: ApiSchemas['StudioQuestionDto'] = {
      prompt: prompt.trim(), previous: turns.slice(-2).map(turn => turn.prompt),
    };
    try {
      const result = await api.post<ApiSchemas['StudioAnswerDto']>(assistant + '/consult', input);
      setTurns([...turns, { ...result, prompt: input.prompt }]);
      setPrompt('');
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  }

  return <section className={panelClass}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold text-white">Спросить помощника</h2>
      {!!turns.length && <button className={buttonClass} disabled={busy}
        onClick={() => { setTurns([]); setPrompt(''); setError(null); }}>Новый разговор</button>}
    </div>
    {turns.length > 1 && <details className="mt-3 text-sm text-zinc-400">
      <summary className="cursor-pointer">Предыдущие ответы</summary>
      {turns.slice(0, -1).map((turn, i) => <div key={i} className="mt-3 whitespace-pre-wrap">
        <p className="font-semibold">{turn.prompt}</p>{turn.answer}
      </div>)}
    </details>}
    <div aria-live="polite">
      {last && <div className="mt-4 space-y-3 rounded-lg bg-surface-primary p-4 text-sm leading-6">
        <p className="font-semibold text-white">{last.prompt}</p>
        <p className="whitespace-pre-wrap">{last.answer}</p>
        {last.sources.length > 0 && <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="text-zinc-400">Статьи для проверки</span>
          {last.sources.map(id => {
            const article = articles.find(item => item.id === id);
            return article && <button key={id} onClick={() => open(article)}
              className="min-h-10 text-left text-[#f7d155] hover:underline">{article.title}</button>;
          })}
        </div>}
      </div>}
    </div>
    <form className="mt-3 space-y-3" onSubmit={event => { event.preventDefault(); void ask(); }}>
      <Field label={last ? 'Уточните ответ или задайте новый вопрос' : 'Что вы хотите сделать в Студии?'}>
        <textarea rows={2} className={inputClass} value={prompt} maxLength={2000} required disabled={busy}
          onChange={event => setPrompt(event.target.value)} placeholder="Как показать четыре ковра, если у меня два ноутбука?" />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 basis-72 text-sm text-zinc-400">DeepSeek получит ваш вопрос, до двух предыдущих вопросов и статьи справки.
          Не указывайте личные данные, пароли и ключи. Консультация не меняет настройки и черновики.</p>
        <button type="submit" className={primaryClass} disabled={busy || !prompt.trim()}>
          {busy ? 'Ищем ответ…' : 'Задать вопрос'}
        </button>
      </div>
      <ErrorMessage error={error} />
    </form>
  </section>;
}

function ArticleBody({ body }: { body: string }) {
  return <div className="mt-4 space-y-3 text-base leading-7 text-zinc-300">
    {body.split('\n\n').map((block, i) => block.startsWith('## ')
      ? <h3 key={i} className="pt-2 font-semibold text-white">{block.slice(3)}</h3>
      : <p key={i} className="whitespace-pre-line">{block}</p>)}
  </div>;
}

const normalize = (text: string) => text.toLowerCase().replace(/ё/g, 'е');

export default function StudioHelpPage() {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState('getting-started');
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
    queryFn: () => api.get<ApiSchemas['StudioHelpDto']>(assistant + '/help'),
    retry: false,
  });
  const articles = help.data?.articles ?? [];
  const visible = articles.filter(article => normalize(article.title + ' ' + article.body).includes(normalize(search.trim())));
  const active = visible.find(article => article.id === selected) ?? visible[0];

  function open(article: Article) {
    setSearch('');
    setSelected(article.id);
    setReading(true);
  }

  return <DashboardLayout section="help" containerClassName="max-w-6xl px-4 sm:px-6">
    <div className="space-y-5 py-5 sm:py-8 [overflow-wrap:anywhere]">
      <Link href="/dashboard" className="inline-flex min-h-11 items-center text-sm text-zinc-400 lg:hidden">← Студия</Link>
      <h1 className="text-2xl font-semibold text-white">Справка Студии</h1>
      {help.isPending && <p role="status">Загружаем статьи…</p>}
      {help.isError && <p role="alert">Не удалось обновить справку. <button className="underline"
        onClick={() => void help.refetch()}>Повторить</button></p>}
      {help.data?.enabled && <Consultation articles={articles} open={open} />}
      {help.data && <div className="grid items-start gap-5 lg:grid-cols-[19rem_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3">
          <input type="search" aria-label="Поиск по статьям" placeholder="Поиск по статьям" className={inputClass}
            value={search} onChange={event => setSearch(event.target.value)} />
          <nav aria-label="Статьи справки" className="max-h-56 overflow-y-auto lg:max-h-none">
            {visible.map(article => <button key={article.id} aria-current={active === article ? 'true' : undefined}
              onClick={() => open(article)}
              className="block min-h-11 w-full rounded-lg px-3 py-2 text-left text-sm text-zinc-300 hover:bg-zinc-800 aria-[current=true]:bg-zinc-800 aria-[current=true]:text-[#f7d155]">
              {article.title}
            </button>)}
          </nav>
          {!active && <p role="status">{articles.length ? 'Ничего не найдено. Попробуйте другое слово.' : 'Статей пока нет.'}</p>}
        </div>
        <article ref={reader} tabIndex={-1} hidden={!active} className={panelClass + ' min-w-0 scroll-mt-6 outline-none'}>
          {active && <><h2 className="text-xl font-semibold text-white">{active.title}</h2>
            <ArticleBody body={active.body} /></>}
        </article>
      </div>}
    </div>
  </DashboardLayout>;
}
