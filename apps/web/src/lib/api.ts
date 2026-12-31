import type { components } from './api-schema';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? '/api';

/**
 * Типы запросов и ответов из контракта API (`apps/api/openapi.json`), а не
 * свои копии. Файл `api-schema.ts` генерируется: `pnpm api:contract`.
 * Эндпоинт, которого здесь нет, ещё не описан по правилам контракта
 * (docs/api-contract.md) — его тип пока пишется по старинке.
 */
export type ApiSchemas = components['schemas'];

/**
 * Ошибка запроса в едином формате API (`ApiErrorDto`). `message` — для
 * человека, `code` — для логики (`VALIDATION_FAILED`, `NOT_FOUND`…). `code`
 * пуст, когда ответ пришёл не от API: страница ошибки прокси при выкатке.
 */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
    readonly fields?: ApiSchemas['ApiFieldErrorDto'][],
    readonly retryAfter?: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

// При первом открытии турнира несколько запросов идут одновременно.
// React Query даст чтению ещё одну попытку через секунду, если сервер не указал свою паузу.
export function retryRateLimitedRead(failures: number, error: unknown): boolean {
  return failures === 0 && error instanceof ApiRequestError && error.status === 429 && !error.retryAfter;
}

/**
 * Shared promise — пока идёт /refresh, все остальные 401-обработчики ждут
 * именно его, а не плодят параллельные refresh-запросы. После завершения
 * сбрасывается в null.
 */
type RefreshResult = boolean | 'expired';
let refreshInFlight: Promise<RefreshResult> | null = null;
export const SESSION_EXPIRED_EVENT = 'auth-session-expired';
export type Confirmation = { complete: (success: boolean) => void };
let confirmation: Promise<boolean> | null = null;

// Все отклонённые действия ждут одну форму. Открытый эфир и анонимный
// просмотр не должны прерываться из-за фонового запроса в шапке.
function confirmSession(options?: RequestInit): Promise<boolean> {
  if (typeof window === 'undefined' || (!inAuthSection() && window.location.pathname !== '/profile'
    && (!options?.method || options.method === 'GET'))) return Promise.resolve(false);
  if (!confirmation) {
    confirmation = new Promise<boolean>(complete => {
      const handled = !window.dispatchEvent(new CustomEvent<Confirmation>(SESSION_EXPIRED_EVENT, {
        cancelable: true, detail: { complete },
      }));
      if (!handled) complete(false);
    }).finally(() => { confirmation = null; });
  }
  return confirmation;
}

async function callRefresh(): Promise<RefreshResult> {
  if (refreshInFlight) return refreshInFlight;
  const flight = (async (): Promise<RefreshResult> => {
    try {
      const r = await fetch(`${API_BASE}/v1/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      // Сервер только что высказался о сессии — самый достоверный момент,
      // чтобы поправить метку. 401 = refresh-токена нет или он мёртв; всё
      // остальное (500, 502 при выкатке) про сессию не говорит ничего, и
      // метку такие ответы не трогают.
      if (r.ok) {
        setSessionHint(true);
        if (typeof window !== 'undefined') window.dispatchEvent(new Event(SESSION_REFRESH_EVENT));
      } else if (r.status === 401) setSessionHint(false);
      else if (r.status === 403 && (await r.json()).code === 'SESSION_CONFIRM_REQUIRED') return 'expired';
      return r.ok;
    } catch {
      // Сеть отвалилась — про сессию мы ничего не узнали, метку не трогаем.
      return false;
    } finally {
      // следующий 401 после завершения этого refresh будет начинать новый
      setTimeout(() => {
        if (refreshInFlight === flight) refreshInFlight = null;
      }, 0);
    }
  })();
  refreshInFlight = flight;
  return flight;
}

/**
 * Принудительный уход на /login уместен только в приватных разделах.
 * Публичные страницы (лендинг/каталог/watch/архив) обязаны работать для
 * анонима: Header дёргает /v1/auth/me, получает 401 — это штатная ситуация
 * «не залогинен», а не повод выкидывать зрителя на форму логина.
 *
 * Тот же список — единственный признак «приватного раздела» и для авто-refresh
 * ниже; второго перечня путей заводить нельзя, разъехавшись, они дали бы
 * редирект без попытки продлить сессию.
 */
const AUTH_REDIRECT_PREFIXES = ['/dashboard', '/admin'];

/** Открыт приватный раздел — там сессия обязана быть по определению. */
function inAuthSection(): boolean {
  if (typeof window === 'undefined') return false;
  const { pathname } = window.location;
  return AUTH_REDIRECT_PREFIXES.some((p) => pathname.startsWith(p));
}

function redirectToLogin() {
  if (!inAuthSection()) return;
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.href = `/login?next=${next}`;
}

/**
 * Метка «в этом браузере была сессия». Ставится, когда сессию подтвердил
 * сервер (успешный login / me / refresh), снимается на выходе и на refresh,
 * ответившем 401. Сами cookie HttpOnly, прочитать их из JS нельзя, а знать
 * про сессию нужно ровно для одного — не тратить refresh на анонима.
 *
 * Зачем: на публичной странице шапка дёргает `/v1/auth/me`, аноним получает
 * штатный 401 «не залогинен», и следом уходила заведомо безнадёжная попытка
 * продлить несуществующую сессию — лишний запрос на каждую загрузку у каждого
 * зрителя.
 *
 * Почему одного `AUTH_REDIRECT_PREFIXES` мало: access живёт час, refresh — 90
 * дней, и всё это время залогиненный ходит в том числе по публичным
 * страницам. Рефрешь мы только в `/dashboard` и `/admin` — на watch-странице
 * ему показывали бы «Войти» при живой сессии.
 *
 * Отсюда три состояния, а не два. `'0'` — сервер сказал, что сессии нет, и
 * только это состояние отменяет refresh. Отсутствие ключа значит «не знаем» и
 * ведёт себя как раньше: сюда попадают и первый визит в этом браузере, и
 * сессия, открытая до появления этого кода, — второй случай иначе выглядел бы
 * разлогином на публичной странице. Если API видит, что cookie продления
 * нет, он разрешает пропустить refresh только для текущего ответа /me.
 *
 * Метка — подсказка, а не право доступа: подделав её, аноним добьётся ровно
 * того же 401 на refresh, что и раньше. Решает всё сервер по HttpOnly cookie.
 */
const SESSION_HINT_KEY = 'auth_session';
export const SESSION_CHANGE_KEY = 'auth_session_changed';
export const SESSION_REFRESH_EVENT = 'auth-session-refreshed';

// Продление cookie сохраняет аккаунт, вход и смена контекста могут его сменить.
let version = 0;
export function sessionVersion() { return version; }
export function markSessionChanged() { version++; }

/** false — только когда точно знаем, что сессии нет. */
function maybeHasSession(path: string, response: Response): boolean {
  if (path === '/v1/auth/me' && response.headers.get('X-Session-Refresh') === 'skip') return false;
  try {
    return localStorage.getItem(SESSION_HINT_KEY) !== '0';
  } catch {
    // localStorage недоступен (SSR, приватный режим) — живём без подсказки,
    // то есть ровно так, как жили до неё.
    return true;
  }
}

function setSessionHint(exists: boolean) {
  try {
    localStorage.setItem(SESSION_HINT_KEY, exists ? '1' : '0');
  } catch {
    /* см. maybeHasSession */
  }
}

async function request<T>(
  path: string,
  options?: RequestInit,
  retried = false,
): Promise<T> {
  const startedIn = sessionVersion();
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...options?.headers },
    ...options,
  });

  // Метку сессии ведём по ответам самого /v1/auth/* — только он знает,
  // появилась она или пропала (refresh отмечается внутри callRefresh).
  const issued = res.status === 200 && (path === '/v1/auth/sign-in/start' || path === '/v1/auth/sign-in/verify');
  if (issued) setSessionHint(true);
  else if (path.startsWith('/v1/auth/login')) setSessionHint(res.ok);
  else if (path.startsWith('/v1/auth/logout')) setSessionHint(false);
  else if ((path.startsWith('/v1/auth/me') || path === '/v1/auth/verify-email') && res.ok) setSessionHint(true);

  // Cookie общая для вкладок одного хоста. Другие вкладки должны сбросить
  // прежний кабинет даже при смене организации без выхода из аккаунта.
  if (issued || res.ok && ['/v1/auth/login', '/v1/auth/logout', '/v1/auth/context', '/v1/auth/consent',
    '/v1/auth/verify-email', '/v1/auth/reset-password', '/v1/auth/recovery/confirm'].includes(path)) {
    markSessionChanged();
    try {
      localStorage.setItem(SESSION_CHANGE_KEY, String(Date.now()));
    } catch {
      // Браузер может запретить localStorage.
    }
  }

  // Auto-refresh: одна попытка на запрос. Не пытаемся рефрешить сам /auth/*
  // и не тратим запрос на анонима, которому продлевать нечего.
  if (
    res.status === 401 &&
    startedIn === sessionVersion() &&
    !retried &&
    !path.startsWith('/v1/auth/refresh') &&
    !path.startsWith('/v1/auth/login') &&
    !path.startsWith('/v1/auth/sign-in/') &&
    !path.startsWith('/v1/auth/staff/') &&
    !['/v1/auth/devices/recheck', '/v1/auth/devices/resume', '/v1/auth/devices/resend-check',
      '/v1/auth/recovery/start', '/v1/auth/recovery/resend-address',
      '/v1/auth/recovery/address', '/v1/auth/recovery/confirm'].includes(path) &&
    (inAuthSection() || maybeHasSession(path, res))
  ) {
    let ok = await callRefresh();
    if (ok === 'expired' && startedIn === sessionVersion()) {
      if (!await confirmSession(options) || startedIn !== sessionVersion()) {
        throw new ApiRequestError(403, 'SESSION_CONFIRM_REQUIRED', 'Подтвердите вход заново');
      }
      const pending = refreshInFlight;
      if (pending && await pending === 'expired' && pending === refreshInFlight) refreshInFlight = null;
      ok = await callRefresh();
    }
    if (startedIn === sessionVersion()) {
      if (ok === true) return request<T>(path, options, true);
      if (ok !== 'expired') redirectToLogin();
    }
  }

  if (!res.ok) {
    const error: Partial<ApiSchemas['ApiErrorDto']> = await res
      .json()
      .catch(() => ({ message: res.statusText }));
    if (!retried && error.code === 'SESSION_CONFIRM_REQUIRED' && startedIn === sessionVersion()
        && await confirmSession(options) && startedIn === sessionVersion()) {
      return request<T>(path, options, true);
    }
    throw new ApiRequestError(
      res.status,
      typeof error.code === 'string' ? error.code : undefined,
      error.message ?? 'Request failed',
      error.fields,
      res.headers.get('Retry-After') ?? undefined,
    );
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

export const api = {
  get: <T>(path: string, options?: Pick<RequestInit, 'signal'>) => request<T>(path, options),
  post: <T>(path: string, body?: unknown, options?: Pick<RequestInit, 'signal'>) =>
    request<T>(path, { ...options, method: 'POST', body: body ? JSON.stringify(body) : undefined }),
  postForm: <T>(path: string, body: FormData) => request<T>(path, { method: 'POST', headers: {}, body }),
  put: <T>(path: string, body?: unknown, options?: Pick<RequestInit, 'signal'>) =>
    request<T>(path, { ...options, method: 'PUT', body: JSON.stringify(body) }),
  putForm: <T>(path: string, body: FormData) => request<T>(path, { method: 'PUT', headers: {}, body }),
  patch: <T>(path: string, body: unknown) =>
    request<T>(path, { method: 'PATCH', body: JSON.stringify(body) }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
};
