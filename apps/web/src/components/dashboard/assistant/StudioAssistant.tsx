'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, ArrowUp, Broadcast, Sparkle, Trophy, X } from '@phosphor-icons/react';
import { ErrorMessage } from '../tournament/StudioFields';
import { organizerUrl } from '../secretary/secretary';
import { useStudioChat } from './useStudioChat';

const title = 'ИИ-помощник';
const starters = [
  { icon: Trophy, text: 'Создать турнир', prompt: 'Создай турнир ' },
  { icon: Broadcast, text: 'Подключить трансляцию', prompt: 'Как подключить трансляцию?' },
  { icon: ArrowRight, text: 'Настроить табло', prompt: 'Как настроить табло турнира?' },
];

export function StudioAssistant({ orgId }: { orgId: string }) {
  const key = 'studio-assistant-open:' + orgId;
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const { chat, prompt, setPrompt, send, sending, blocked, target, link, canLeave, editor, error, failed, retry } = useStudioChat(orgId, open);

  useEffect(() => {
    try { setOpen(sessionStorage.getItem(key) === '1'); } catch { /* Хранилище вкладки недоступно. */ }
  }, [key]);

  function changeOpen(next: boolean) {
    setOpen(next);
    try {
      if (next) sessionStorage.setItem(key, '1');
      else sessionStorage.removeItem(key);
    } catch { /* Переходы внутри Студии работают и без хранилища. */ }
    if (!next) requestAnimationFrame(() => toggle.current?.focus({ preventScroll: true }));
  }

  useEffect(() => {
    const panel = dialog.current;
    if (!open || !panel) return;
    // На узком экране браузер сам ограничит фокус диалогом. На десктопе доступны обе колонки.
    const wide = window.matchMedia('(min-width: 1280px)');
    const display = () => {
      panel.close();
      if (wide.matches) panel.show();
      else panel.showModal();
    };
    display();
    wide.addEventListener('change', display);
    return () => { wide.removeEventListener('change', display); panel.close(); };
  }, [open]);

  useEffect(() => {
    if (open && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [open, chat?.version, sending, error]);

  const messages = chat?.messages ?? [];
  return <>
    <button type="button" ref={toggle} aria-label="Открыть ИИ-помощника" aria-haspopup="dialog"
      aria-expanded={open} hidden={open} onClick={() => changeOpen(true)}
      className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-4 z-40 rounded-full bg-[#f7d155] p-3 text-zinc-950 shadow-lg shadow-black/30 hover:bg-[#ffde78] focus-visible:outline focus-visible:outline-white sm:right-6 lg:bottom-6 lg:px-4">
      <span className="flex items-center gap-2 text-sm font-semibold">
        <Sparkle size={22} weight="fill" aria-hidden />
        <span className="hidden lg:inline">{title}</span>
      </span>
    </button>
    {open && <dialog data-studio-chat ref={dialog} aria-labelledby="studio-chat-title"
      onCancel={event => { event.preventDefault(); changeOpen(false); }}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); changeOpen(false); } }}
      onClick={event => { if (event.target === event.currentTarget) changeOpen(false); }}
      className="fixed inset-y-0 left-auto right-0 z-40 m-0 h-dvh max-h-none w-full max-w-none border-zinc-800 bg-surface-elevated p-0 text-zinc-100 shadow-2xl backdrop:bg-black/60 sm:max-w-[24rem] sm:border-l xl:shadow-none">
      <div className="flex h-full flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
        <header className="flex shrink-0 items-center gap-3 border-b border-zinc-800 py-3 pl-5 pr-3">
          <Sparkle className="shrink-0 text-[#f7d155]" size={23} weight="fill" aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 id="studio-chat-title" className="text-base font-semibold">{title}</h2>
            {target
              ? <Link prefetch={false} href={organizerUrl(target.id) + '?step=1'}
                  className="block truncate text-xs text-zinc-400 hover:underline">
                  Черновик · {target.title || 'Турнир без названия'}
                </Link>
              : <p className="text-xs text-zinc-400">Студия организатора</p>}
          </div>
          <button type="button" aria-label="Свернуть ИИ-помощника" onClick={() => changeOpen(false)}
            className="grid size-11 shrink-0 place-items-center rounded-xl text-zinc-400 hover:bg-white/5 hover:text-white">
            <X size={20} aria-hidden />
          </button>
        </header>

        <div ref={scroll} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 text-sm leading-relaxed">
          {!chat && !error && <p role="status" className="text-zinc-400">Загружаем диалог…</p>}
          {chat && !messages.length && !sending && <div className="space-y-4 pt-3">
            <h3 className="text-xl font-semibold tracking-tight">Чем помочь?</h3>
            <p className="text-zinc-300">Могу создать турнир, заполнить афишу и добавить ковры. Подскажу, как настроить эфир, запись и другие разделы Студии.</p>
            <div className="grid gap-2">
              {starters.map(({ icon: Icon, text, prompt: example }) =>
                <button key={text} type="button" onClick={() => { setPrompt(example); input.current?.focus(); }}
                  className="flex min-h-12 items-center gap-3 rounded-xl border border-zinc-700 px-3 text-left hover:bg-zinc-800">
                  <Icon size={18} className="text-[#f7d155]" aria-hidden />{text}
                </button>)}
            </div>
          </div>}
          <ol aria-label="История диалога" aria-live="polite" className="space-y-4 [overflow-wrap:anywhere]">
            {messages.map(({ role, content }, i) => <li key={i} className="whitespace-pre-wrap">
              {role === 'user'
                ? <p className="ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-sm bg-zinc-700/70 px-4 py-2.5"><span className="sr-only">Вы. </span>{content}</p>
                : <><span className="mb-1 flex items-center gap-1 text-xs font-medium text-[#f7d155]"><Sparkle size={13} weight="fill" aria-hidden />{title}</span>{content}</>}
            </li>)}
          </ol>
          {link && !sending && <Link prefetch={false} href={link.href}
            onClick={event => {
              const sameEditor = editor && link.href.startsWith(organizerUrl(editor.id) + '?');
              if (!sameEditor && !canLeave()) event.preventDefault();
            }}
            className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-zinc-700 px-3 font-medium hover:bg-zinc-800">
            {link.label} <ArrowRight size={16} aria-hidden />
          </Link>}
          {editor?.editable && !link && !sending && chat?.eventId === editor.id &&
            <button type="button" className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-zinc-700 px-3 font-medium xl:hidden"
              onClick={() => changeOpen(false)}>К черновику <ArrowRight size={16} aria-hidden /></button>}
          {sending && <div className="mt-4">
            <p className="ml-auto w-fit max-w-[90%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-zinc-700/70 px-4 py-2.5 [overflow-wrap:anywhere]">{sending}</p>
            <p role="status" className="mt-4 text-zinc-400">Готовлю ответ…</p>
          </div>}
          {!!error && <div className="mt-3 text-rose-300">
            <ErrorMessage error={error} />
            {failed && <button className="min-h-11 underline" onClick={() => void retry()}>Загрузить диалог ещё раз</button>}
          </div>}
        </div>

        <form aria-label="Сообщение помощнику" className="shrink-0 p-4 pt-2"
          onSubmit={event => { event.preventDefault(); void send(); }}>
          <div className="flex items-end gap-1 rounded-2xl border border-zinc-700 bg-surface-primary p-2 focus-within:border-[#f7d155]/70">
            <textarea name="prompt" ref={input} rows={2} maxLength={2000} required disabled={blocked}
              value={sending ? '' : prompt} onChange={event => setPrompt(event.target.value)}
              placeholder="Спросите или опишите турнир…" aria-label="Ваше сообщение"
              className="min-w-0 flex-1 resize-none bg-transparent p-2 text-base outline-none placeholder:text-zinc-500 sm:text-sm"
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) {
                  event.preventDefault();
                  void send();
                }
              }} />
            <button type="submit" disabled={blocked || !prompt.trim()} aria-label="Отправить"
              className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#f7d155] text-zinc-950 hover:bg-[#ffde78] disabled:opacity-40">
              <ArrowUp size={21} weight="bold" aria-hidden />
            </button>
          </div>
          <p className="mt-2 px-1 text-xs leading-4 text-zinc-400">Внешний ИИ получит последние 12 пар реплик и данные афиши. Не отправляйте пароли, ключи и личные данные.</p>
        </form>
      </div>
    </dialog>}
  </>;
}
