import 'server-only';

export const API_UPSTREAM = process.env.API_UPSTREAM ?? 'http://localhost:3001';

export async function fetchPublicPageData<T>(path: string, accessToken?: string): Promise<T | undefined> {
  try {
    const response = await fetch(`${API_UPSTREAM}/v1/public/${path}`, {
      cache: 'no-store',
      redirect: 'error',
      headers: accessToken ? { Cookie: `access_token=${encodeURIComponent(accessToken)}` } : undefined,
      signal: AbortSignal.timeout(1500),
    });
    if (response.ok) return await response.json() as T;
  } catch {
    // При недоступном API страницу загрузит клиент обычным запросом с повтором.
  }
}
