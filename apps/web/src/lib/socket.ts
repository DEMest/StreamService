import { io, Socket } from 'socket.io-client';

// На проде origin страницы и api совпадают (nginx-edge проксирует /socket.io/
// в api-контейнер) — base пустой ⇒ io() возьмёт window.location.origin.
// На тестовом стенде api торчит на отдельном порту (нет nginx) —
// NEXT_PUBLIC_SOCKET_URL задаёт прямой URL до api.
const SOCKET_BASE = process.env.NEXT_PUBLIC_SOCKET_URL ?? '';

export function createScoreboardSocket(): Socket {
  return io(`${SOCKET_BASE}/scoreboard`, { transports: ['websocket', 'polling'], autoConnect: false });
}

// Gateway хранит одну текущую комнату на сокет. У каждого чата свой сеанс.
export function createChatSocket(): Socket {
  return io(`${SOCKET_BASE}/chat`, {
    transports: ['websocket', 'polling'],
    autoConnect: false,
    forceNew: true,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
  });
}
