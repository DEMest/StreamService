import { api, type ApiSchemas } from './api';

// Адрес выдаёт сервер по роли текущей сессии. Код не попадает в URL,
// а браузер сохраняет новые HttpOnly-cookie только на домене кабинета.
export async function enterPanel(path: string, signal?: AbortSignal) {
  const { ticket, origin } = await api.post<ApiSchemas['PanelTicketDto']>('/v1/auth/panel-ticket', {}, { signal });
  if (signal?.aborted) return;
  const response = await fetch(origin + '/api/v1/auth/panel-enter', {
    method: 'POST', credentials: 'include', redirect: 'error', body: ticket, signal,
  });
  if (response.status !== 204) throw new Error('Не удалось открыть кабинет. Попробуйте ещё раз.');
  if (!signal?.aborted) window.location.replace(origin + path);
}
