import { z } from 'zod';

// Вёрстка сайта может меняться независимо от RPC. Только JSON из опубликованной
// страницы. Никогда не выполняем скрипты, HTML и неизвестные инструкции протокола.
export function flight(page: string) {
  const pieces: string[] = [];
  for (const match of page.matchAll(/self\.__next_f\.push\((\[1,.*?\])\)<\/script>/g)) {
    const chunk = JSON.parse(match[1]);
    if (typeof chunk[1] === 'string') pieces.push(chunk[1]);
  }
  if (!pieces.length) throw new Error('Нет данных страницы');
  return pieces.join('');
}

// Поля могут занимать несколько script-тегов. Выбираем только целые значения JSON.
export function pageField(data: string, key: string, prefix: string): unknown {
  const start = data.indexOf(`"${key}":${prefix}`);
  if (start < 0) return;
  const from = start + key.length + 3;
  let depth = 0;
  let string = false;
  for (let i = from; i < data.length; i++) {
    const c = data[i];
    if (string && c === '\\') { i++; continue; }
    if (c === '"') string = !string;
    if (string) continue;
    if (c === '[' || c === '{') depth++;
    if ((c === ']' || c === '}') && --depth === 0) return JSON.parse(data.slice(from, i + 1));
  }
}

export function tabModules(data: string): string[] {
  const modules = new Map<string, string>();
  for (const match of data.matchAll(/(?:^|\n)([a-f0-9]+):"(\/_next\/static\/chunks\/[\w.-]+\.js(?:\?dpl=[\w-]+)?)"/g)) {
    modules.set(`$${match[1]}`, match[2]);
  }
  const tab = data.match(/:I\[\d+,(\[[^\]\n]+\]),"EventTabsShell"\]/);
  if (!tab) return [];
  const refs = z.array(z.string()).parse(JSON.parse(tab[1]));
  return refs.flatMap(ref => modules.get(ref) ?? []).slice(-5).reverse();
}

const methods = ['fetchEntries', 'fetchMatches', 'fetchRanking', 'fetchUpcomingMatches'] as const;
export type ReadAction = typeof methods[number];

export function readActions(script: string): Partial<Record<ReadAction, string>> {
  const actions: Partial<Record<ReadAction, string>> = {};
  for (const match of script.matchAll(/createServerReference\)\("([a-f0-9]{32,64})",[^)]{1,160},"(\w+)"\)/g)) {
    const method = methods.find(m => m === match[2]);
    if (method) actions[method] = match[1];
  }
  return actions;
}

export function actionData(response: string): unknown {
  const record = response.split('\n').find(line => line.startsWith('1:{'));
  if (record) {
    const item = JSON.parse(record.slice(2));
    if (item.data != null && !item.error) return item.data;
  }
  throw new Error('Источник не вернул протокол');
}
