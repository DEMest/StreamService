'use client';
import { useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { createChatSocket } from '@/lib/socket';
import { NicknameModal } from './NicknameModal';
import { PaperPlaneRight, ChatCircle, Lock } from '@phosphor-icons/react';

interface Message { id: string; nickname: string; content: string; createdAt: string }

interface Props {
  orgSlug: string;
  /** Для старых трансляций без slug сервер принимает пустую строку. */
  streamSlug?: string;
  /** Ключ приватной ссылки (`?key=`): без него сервер не пустит в комнату закрытого стрима. */
  previewKey?: string;
  onViewersChange?: (count: number) => void;
  /**
   * Организация сменила режим доступа (открыла, закрыла, сменила ссылку) —
   * странице пора перезапросить, пускают ли её и по какому адресу эфир.
   */
  onAccessChanged?: () => void;
  authorName?: string;
  authLoading?: boolean;
}

export function Chat(props: Props) {
  // История и отложенная отправка из окна никнейма принадлежат только этому сеансу.
  const [revision, setRevision] = useState(0);
  const key = JSON.stringify([props.orgSlug, props.streamSlug, props.previewKey, revision]);
  function renewAccess() {
    setRevision((value) => value + 1);
    props.onAccessChanged?.();
  }
  return <RoomChat key={key} {...props} onAccessChanged={renewAccess} />;
}

function RoomChat({ orgSlug, streamSlug, previewKey, onViewersChange, onAccessChanged, authorName }: Props) {
  const [joinedSocket, setJoinedSocket] = useState<Socket | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [nickname, setNickname] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [nicknameModalOpen, setNicknameModalOpen] = useState(false);
  const [ttlMinutes, setTtlMinutes] = useState(180);
  const [chatEnabled, setChatEnabled] = useState(true);
  const pendingContentRef = useRef<string | null>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const onViewersRef = useRef(onViewersChange);
  const onAccessChangedRef = useRef(onAccessChanged);
  useEffect(() => {
    onViewersRef.current = onViewersChange;
    onAccessChangedRef.current = onAccessChanged;
  });

  useEffect(() => {
    if (authorName) { setNickname(authorName); return; }
    try {
      setNickname(localStorage.getItem('chat_nickname'));
    } catch {
      setNickname(null);
    }
  }, [authorName]);

  useEffect(() => {
    const socket = createChatSocket();

    socket.on('connect', () => {
      setUnavailable(false);
      socket.emit('join', { orgSlug, streamSlug: streamSlug ?? '', key: previewKey });
    });
    socket.on('disconnect', () => {
      setJoinedSocket(null);
      setMessages([]);
    });
    socket.on('error', () => setUnavailable(true));
    // Gateway присылает history (в том числе пустую) только после проверки ключа и join.
    socket.on('history', (msgs: Message[]) => {
      setMessages(msgs);
      setJoinedSocket(socket);
    });
    const onMessage = (msg: Message) => setMessages((prev) => {
      // Replace optimistic temp message with real one from server
      const tempIdx = prev.findIndex((m) => m.id.startsWith('_tmp_') && m.nickname === msg.nickname && m.content === msg.content);
      if (tempIdx !== -1) {
        const next = [...prev];
        next[tempIdx] = msg;
        return next;
      }
      return [...prev, msg];
    });
    const onViewers = (count: number) => onViewersRef.current?.(count);
    const onTtl = (mins: number) => { if (typeof mins === 'number' && mins > 0) setTtlMinutes(mins); };
    const onEnabled = (enabled: boolean) => setChatEnabled(enabled !== false);
    const onCleared = () => setMessages([]);
    const onAccess = () => onAccessChangedRef.current?.();
    socket.on('message', onMessage);
    socket.on('viewers', onViewers);
    socket.on('chat_ttl', onTtl);
    socket.on('chat_enabled', onEnabled);
    socket.on('chat_cleared', onCleared);
    socket.on('access_changed', onAccess);
    socket.connect();
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [orgSlug, streamSlug, previewKey]);

  // scrollIntoView сдвигает и страницу с плеером в низком альбомном окне.
  useEffect(() => {
    const list = messagesRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages]);

  // Auto-prune messages older than configured TTL
  useEffect(() => {
    const interval = setInterval(() => {
      const cutoff = Date.now() - ttlMinutes * 60 * 1000;
      setMessages((prev) => prev.filter((m) => new Date(m.createdAt).getTime() > cutoff));
    }, 30_000);
    return () => clearInterval(interval);
  }, [ttlMinutes]);

  function sendMessage(content: string, nick: string) {
    // Socket.IO ставит сообщения отключённого сокета в очередь до следующего connect.
    if (!chatEnabled || !joinedSocket?.connected) return;
    const tempId = `_tmp_${Date.now()}`;
    setMessages((prev) => [...prev, { id: tempId, nickname: nick, content, createdAt: new Date().toISOString() }]);
    joinedSocket.emit('message', { nickname: nick, content });
    setInput('');
  }

  function handleNicknameConfirm(name: string) {
    try {
      localStorage.setItem('chat_nickname', name);
    } catch {
      // В закрытом режиме имя останется только до выхода из этой комнаты.
    }
    setNickname(name);
    setNicknameModalOpen(false);
    const pending = pendingContentRef.current;
    pendingContentRef.current = null;
    if (pending) sendMessage(pending, name);
  }

  function handleNicknameCancel() {
    pendingContentRef.current = null;
    setNicknameModalOpen(false);
  }

  function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!chatEnabled || !joinedSocket?.connected) return;
    const content = input.trim();
    if (!content) return;
    if (!nickname) {
      pendingContentRef.current = content;
      setNicknameModalOpen(true);
      return;
    }
    sendMessage(content, nickname);
  }

  return (
    <div className="chat-pane flex flex-col h-full bg-surface-elevated">
      {nicknameModalOpen && <NicknameModal onConfirm={handleNicknameConfirm} onCancel={handleNicknameCancel} />}

      <div ref={messagesRef} className="chat-messages flex-1 overflow-y-auto motion-safe:scroll-smooth p-3 space-y-1 scrollbar-thin">
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full gap-2 opacity-40">
            <ChatCircle size={28} className="text-zinc-600" />
            <span className="text-xs text-zinc-600">
              {unavailable ? 'Чат недоступен' : joinedSocket ? 'Чат пуст' : 'Подключение к чату…'}
            </span>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className="leading-snug">
            <span className="text-brand font-semibold text-xs">{m.nickname}: </span>
            <span className="text-zinc-300 text-sm">{m.content}</span>
          </div>
        ))}
      </div>

      {chatEnabled ? (
        <form onSubmit={handleSend} className="border-t border-zinc-800/60 p-2 flex gap-1.5">
          <input
            disabled={!joinedSocket}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            aria-label="Сообщение в чат"
            placeholder="Сообщение..."
            maxLength={500}
            className="flex-1 max-lg:w-0 px-3 py-2 bg-surface-primary border-none rounded-lg text-sm text-zinc-200 placeholder:text-zinc-600 focus:ring-1 focus:ring-brand/30 outline-none transition-colors"
          />
          <button
            type="submit"
            aria-label="Отправить сообщение"
            disabled={!joinedSocket}
            className="p-2 grid place-items-center disabled:opacity-40 bg-brand hover:bg-brand-hover text-white rounded-lg transition-all duration-200 active:scale-95"
          >
            <PaperPlaneRight size={16} weight="fill" />
          </button>
        </form>
      ) : (
        <div className="border-t border-zinc-800/60 p-3 flex items-center justify-center gap-2 bg-surface-primary/40">
          <Lock size={14} className="text-zinc-500" />
          <span className="text-xs text-zinc-400">Чат временно отключён организатором</span>
        </div>
      )}
    </div>
  );
}
