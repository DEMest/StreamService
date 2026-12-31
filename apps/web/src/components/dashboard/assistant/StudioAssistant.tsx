'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, ArrowUp, Broadcast, Chats, LinkSimple, Plus, Sparkle, Trophy, X } from '@phosphor-icons/react';
import { ApiRequestError, type ApiSchemas } from '@/lib/api';
import { ErrorMessage } from '../tournament/StudioFields';
import { organizerUrl } from '../secretary/secretary';
import { AssistantOffer } from './AssistantOffer';
import type { Assignment } from './useStudioSessions';
import { useStudioChat } from './useStudioChat';
import { StudioSessionPicker } from './StudioSessionPicker';

const title = 'ИИ-помощник';
const broadcast = { icon: Broadcast, text: 'Подключить трансляцию', prompt: 'Как подключить трансляцию?' };
const scoreboard = { icon: ArrowRight, text: 'Настроить табло', prompt: 'Как настроить табло турнира?' };
const starters = {
  studio: [{ icon: Trophy, text: 'Создать турнир', prompt: 'Создай турнир ' }, broadcast, scoreboard],
  channel: [broadcast, { icon: ArrowRight, text: 'Включить запись', prompt: 'Как включить запись на канале?' }],
  draft: [
    { icon: Trophy, text: 'Добавить ковры', prompt: 'Добавь ковры ' },
    { icon: Plus, text: 'Составить расписание', prompt: 'Добавь схватки. Слева синий, справа красный.\n' },
    scoreboard,
  ],
};

export function StudioAssistant({ orgId, open, onClose, status, retryStatus, assignment }: {
  orgId: string; open: boolean; onClose: () => void; assignment?: Assignment;
  status?: ApiSchemas['StudioAssistantStatusDto']; retryStatus?: () => void;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [closing, setClosing] = useState(false);
  const [renewingUntil, setRenewingUntil] = useState<string>();
  const present = open || closing;
  const exhausted = status?.answersRemaining === 0;
  const renewKey = status?.validUntil ?? 'active';
  const showChat = status?.enabled && renewingUntil !== renewKey;
  const sessions = useStudioChat(orgId, open && !!showChat, assignment);
  const { chat, prompt, setPrompt, send, sending, blocked, target, link, dirty, confirmChanges, editor,
    error, failed, retry, mode, show, channel, deleting } = sessions;
  const conversation = mode === 'chat';
  const name = sessions.items.find(item => item.id === sessions.selected)?.name;
  const contextHref = channel || (target && organizerUrl(target.id) + '?step=1');
  const context = assignment ? 'Личный чат · ' + (editor?.title || target?.title || assignment.title || 'Турнир без названия')
    : channel ? 'Канал · ' + chat?.streamName : 'Черновик · ' + (target?.title || 'Турнир без названия');
  const headerButton = 'grid size-11 shrink-0 place-items-center rounded-xl text-studio-muted hover:bg-studio-soft hover:text-studio-primary disabled:opacity-40';

  async function followLink(event: React.MouseEvent<HTMLAnchorElement>, sameEditor: boolean) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (!sameEditor && dirty) {
      event.preventDefault();
      const href = event.currentTarget.getAttribute('href');
      if (!href || !await confirmChanges()) return;
      router.push(href);
    }
    if (!window.matchMedia('(min-width: 1280px)').matches) close();
  }

  function close() {
    setClosing(!!dialog.current);
    onClose();
  }

  useLayoutEffect(() => { if (open) setClosing(false); }, [open]);
  useEffect(() => {
    if (!present || !status?.enabled) setRenewingUntil(undefined);
    else if (status.paymentPending) setRenewingUntil(renewKey);
  }, [present, renewKey, status?.enabled, status?.paymentPending]);

  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!present || !panel) return;
    // На узком экране браузер сам ограничит фокус диалогом. На десктопе доступны обе колонки.
    const wide = window.matchMedia('(min-width: 1280px)');
    const trigger = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    const display = () => {
      const focused = document.activeElement;
      panel.close();
      document.body.style.overflow = wide.matches ? previousOverflow : 'hidden';
      if (wide.matches) panel.show();
      else panel.showModal();
      if (focused instanceof HTMLElement && panel.contains(focused)) focused.focus({ preventScroll: true });
    };
    display();
    wide.addEventListener('change', display);
    return () => {
      wide.removeEventListener('change', display);
      panel.close();
      document.body.style.overflow = previousOverflow;
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [present]);

  // Оставляем нативный диалог до конца сворачивания. При уменьшении движения
  // перехода нет, поэтому закрываем сразу, без ожидания таймера.
  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!closing || !panel) return;
    panel.inert = true;
    const slide = panel.getAnimations?.().find(animation =>
      'transitionProperty' in animation && animation.transitionProperty === 'right');
    let active = true;
    const finish = () => { if (active) setClosing(false); };
    if (slide) slide.finished.then(finish, finish);
    else finish();
    return () => {
      active = false;
      panel.inert = false;
    };
  }, [closing]);

  useEffect(() => {
    const panel = dialog.current;
    // После удаления чата или выбора контекста кнопка исчезает из DOM.
    // Возвращаем клавиатуру в панель, если фокус не ушёл в рабочую область.
    if (!panel || deleting || document.activeElement !== document.body) return;
    panel.querySelector<HTMLButtonElement>('header button:enabled')?.focus({ preventScroll: true });
  }, [mode, deleting, showChat]);

  const messages = chat?.messages ?? [];
  useEffect(() => {
    if (!open || !scroll.current) return;
    scroll.current.scrollTop = messages.length || sending || error ? scroll.current.scrollHeight : 0;
  }, [open, showChat, mode, chat?.sessionId, chat?.version, messages.length, sending, error]);

  const helpOnly = !!assignment && !sessions.canEdit;
  const limitError = assignment && error instanceof ApiRequestError && error.code === 'ASSISTANT_LIMIT_REACHED';
  const examples = helpOnly ? [scoreboard] : channel ? starters.channel : target ? starters.draft : starters.studio;
  const chooseLabel = editor?.editable ? 'Выбрать канал или турнир' : 'Выбрать канал';
  if (!present) return null;
  return <dialog id="studio-chat" data-studio-chat ref={dialog} aria-labelledby="studio-chat-title"
      onCancel={event => { event.preventDefault(); close(); }}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close(); } }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}
      className="fixed inset-y-0 left-auto right-0 z-[42] m-0 h-dvh max-h-none w-full border-studio-line bg-studio-panel p-0 text-studio-title shadow-2xl backdrop:bg-black/60 sm:border-l xl:shadow-none">
      <div className="flex h-full flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
        {!showChat ? <AssistantOffer status={status} retryStatus={retryStatus} onClose={close} open={open}
          onBack={status?.enabled ? () => setRenewingUntil(undefined) : undefined}
          dirty={dirty} busy={!!sending || !!editor?.busy} /> : <>
        <header className="flex shrink-0 items-center gap-1 border-b border-studio-line px-2 py-3">
          {conversation
            ? <button type="button" className={headerButton} aria-label="Чаты" title="Чаты"
                disabled={!!sending} onClick={() => show('list')}><Chats size={23} aria-hidden /></button>
            : <button type="button" className={headerButton} aria-label="Назад к диалогу" disabled={deleting}
                onClick={() => show('chat')}><ArrowLeft size={20} aria-hidden /></button>}
          <div className="min-w-0 flex-1">
            <h2 id="studio-chat-title" className="text-base font-semibold">
              {conversation ? title : mode === 'list' ? 'Чаты' : 'Выбрать контекст'}
            </h2>
            {assignment ? <p className="line-clamp-2 text-xs text-studio-accent [overflow-wrap:anywhere]" title={context}>{context}</p>
              : conversation && (contextHref
              ? <Link prefetch={false} href={contextHref} title={context}
                  onClick={event => followLink(event, !!target && target.id === editor?.id)}
                  className="block text-xs text-studio-accent hover:underline">{context}</Link>
              : <p className="text-xs text-studio-muted" title={name}>
                  {chat?.messages.length ? name || chat.messages[0].content : 'Новый чат'}
                </p>)}
          </div>
          {conversation && <button type="button" className={headerButton} aria-label="Новый чат" title="Новый чат"
            disabled={!!sending} onClick={sessions.start}><Plus size={21} weight="bold" aria-hidden /></button>}
          <button type="button" aria-label="Свернуть ИИ-помощника" onClick={close} className={headerButton}>
            <X size={20} aria-hidden />
          </button>
        </header>
        {status.answerLimit && <div className="studio-answer-balance">
          <p role="status">
            <strong>{`${status.answersRemaining} из ${status.answerLimit}`} ответов{assignment && ' организации'}</strong>
            {status.validUntil && <span>до {new Date(status.validUntil).toLocaleString('ru-RU', {
              day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
            })}</span>}
          </p>
          {!assignment && !exhausted && status.testPaymentsEnabled && <button type="button" disabled={!!sending || !!editor?.busy}
            onClick={() => setRenewingUntil(renewKey)}>{status.paymentPending ? 'К оплате' : 'Продлить'}</button>}
        </div>}

        {mode !== 'chat' ? <StudioSessionPicker mode={mode} orgId={orgId} items={sessions.items} personal={!!assignment}
          selected={sessions.selected} draft={editor?.editable ? editor : undefined} streamId={sessions.streamId}
          busy={deleting || sessions.loading} error={error} onSelect={sessions.select}
          onRetry={mode === 'list' && failed ? () => void retry() : undefined}
          onNew={sessions.start} onCreate={sessions.bind} onDelete={sessions.remove} /> : <>

          <div ref={scroll} className="studio-chat-body scrollbar-thin min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 text-sm leading-relaxed">
            {!chat && !error && <p role="status" className="text-studio-muted">Загружаем диалог…</p>}
            {chat && !messages.length && !sending && !exhausted && <div className="studio-chat-welcome space-y-4 pt-3">
              <div aria-hidden className="studio-spark"><Sparkle size={38} weight="fill" /></div>
              <h3 className="text-xl font-semibold tracking-tight">Чем помочь?</h3>
              <p className="text-studio-label">{helpOnly
                ? 'Подскажу, как провести турнир и настроить табло. Сейчас доступна только справка.'
                : channel
                  ? 'Подскажу, как подключить трансляцию, включить запись и настроить доступ к каналу.'
                  : target ? 'Помогу заполнить афишу и добавить ковры. Пришлите пары и цвета углов, чтобы составить расписание.'
                    : 'Могу создать турнир, заполнить афишу и добавить ковры. Подскажу, как настроить эфир и запись.'}</p>
              {!assignment && !chat.sessionId && <button type="button" onClick={() => show('new')}
                className="flex min-h-11 w-full items-center gap-2 rounded-xl bg-studio-soft px-3 text-left font-medium text-studio-accent hover:bg-studio-hover">
                <LinkSimple size={18} aria-hidden />{contextHref ? 'Изменить привязку' : chooseLabel}
              </button>}
              <div className="grid gap-2">
                {examples.map(({ icon: Icon, text, prompt: example }) =>
                  <button key={text} type="button" onClick={() => { setPrompt(example); input.current?.focus(); }}
                    className="flex min-h-12 items-center gap-3 rounded-xl border border-studio-control px-3 text-left hover:bg-studio-soft">
                    <Icon size={18} className="text-studio-accent" aria-hidden />{text}
                  </button>)}
              </div>
            </div>}
            <ol aria-label="История диалога" aria-live="polite" className="space-y-4 [overflow-wrap:anywhere]">
              {messages.map(({ role, content }, i) => <li key={i} className="whitespace-pre-wrap">
                {role === 'user'
                  ? <p className="ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-sm bg-studio-soft px-4 py-2.5"><span className="sr-only">Вы. </span>{content}</p>
                  : <><span className="mb-1 flex items-center gap-1 text-xs font-medium text-studio-accent"><Sparkle size={13} weight="fill" aria-hidden />{title}</span>{content}</>}
              </li>)}
            </ol>
            {chat?.canConfirmBouts && sessions.canEdit && !sending && <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" disabled={blocked || (!exhausted && !!prompt.trim())} onClick={() => void send('Добавить схватки')}
                className="min-h-11 rounded-xl bg-studio-primary px-4 font-semibold text-white hover:bg-studio-primary-hover disabled:opacity-40">
                Добавить схватки
              </button>
              <button type="button" disabled={blocked || (!exhausted && !!prompt.trim())} onClick={() => void send('Отмена')}
                className="min-h-11 rounded-xl border border-studio-control px-4 font-medium hover:bg-studio-soft disabled:opacity-40">
                Отмена
              </button>
            </div>}
            {link && (!chat?.canConfirmBouts || !sessions.canEdit) && !sending && <Link prefetch={false} href={link.href}
              onClick={event => {
                const sameEditor = editor && link.href.startsWith(organizerUrl(editor.id) + '?');
                followLink(event, !!sameEditor);
              }}
              className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-studio-control px-3 font-medium hover:bg-studio-soft">
              {link.label} <ArrowRight size={16} aria-hidden />
            </Link>}
            {editor?.editable && !link && !sending && chat?.eventId === editor.id &&
              <button type="button" className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-studio-control px-3 font-medium xl:hidden"
                onClick={close}>К черновику <ArrowRight size={16} aria-hidden /></button>}
            {!assignment && target && !sessions.canEdit && !sending && <p className="mt-3 text-xs text-studio-muted">
              Чтобы изменить этот черновик, откройте его по ссылке вверху чата.
            </p>}
            {sending && <div className="mt-4">
              <p className="ml-auto w-fit max-w-[90%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-studio-soft px-4 py-2.5 [overflow-wrap:anywhere]">{sending}</p>
              <p role="status" className="studio-chat-wait mt-4 text-studio-muted">Готовлю ответ…</p>
            </div>}
            {!!error && !(exhausted && limitError) && <div className="mt-3 text-studio-red">
              {limitError ? 'Ответы закончились. Попросите организатора пополнить пакет.' : <ErrorMessage error={error} />}
              {failed && <button className="min-h-11 underline" onClick={() => void retry()}>Загрузить диалог ещё раз</button>}
            </div>}
          </div>

          {exhausted ? <div className="studio-renew">
            <p>Ответы закончились. Историю можно читать до конца срока доступа.</p>
            {assignment && <p>Попросите организатора пополнить пакет.</p>}
            {!assignment && status.testPaymentsEnabled && <button type="button" className="studio-buy"
              onClick={() => setRenewingUntil(renewKey)}>Выбрать пакет</button>}
          </div> : <form aria-label="Сообщение помощнику" className="shrink-0 p-4 pt-2"
            onSubmit={event => { event.preventDefault(); void send(); }}>
            <div className="flex items-end gap-1 rounded-2xl border border-studio-control bg-studio-inset p-2 focus-within:border-studio-primary">
              <textarea name="prompt" ref={input} rows={2} maxLength={2000} required disabled={blocked}
                value={sending ? '' : prompt} onChange={event => setPrompt(event.target.value)}
                placeholder={channel ? 'Спросите о канале…' : 'Спросите или опишите турнир…'}
                aria-label="Ваше сообщение" aria-describedby="studio-chat-privacy"
                className="min-w-0 flex-1 resize-none bg-transparent p-2 text-base outline-none placeholder:text-studio-meta sm:text-sm"
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) {
                    event.preventDefault();
                    void send();
                  }
                }} />
              <button type="submit" disabled={blocked || !prompt.trim()} aria-label="Отправить"
                className="grid size-11 shrink-0 place-items-center rounded-xl bg-studio-primary text-white hover:bg-studio-primary-hover disabled:opacity-40">
                <ArrowUp size={21} weight="bold" aria-hidden />
              </button>
            </div>
            <p id="studio-chat-privacy" className="mt-2 px-1 text-xs leading-4 text-studio-muted">Храним 12 последних пар реплик. Внешний ИИ может видеть переписку{channel ? ' и название канала' : target ? ', афишу и номера ковров' : ''}. Не отправляйте пароли, ключи и закрытые данные.</p>
          </form>}
        </>}</>}
      </div>
    </dialog>;
}
