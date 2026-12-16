import axios from 'axios';

const TIMEOUT_MS = 20_000;

export async function requestCompletion(
  key: string, messages: { role: 'system' | 'assistant' | 'user'; content: string }[], tools?: unknown[],
): Promise<unknown> {
  const { data } = await axios.post<unknown>('https://api.deepseek.com/chat/completions', {
    model: 'deepseek-flash',
    thinking: { type: 'disabled' },
    max_tokens: 1024,
    messages,
    ...(tools && { tools }),
  }, {
    headers: { Authorization: `Bearer ${key}` },
    timeout: TIMEOUT_MS,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    maxRedirects: 0,
    maxContentLength: 64 * 1024,
    maxBodyLength: 256 * 1024,
  });
  return data;
}
