import { ServiceUnavailableException } from '@nestjs/common';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { StudioArticleDto } from './studio-event.dto';

// В src/org и dist/org одинаковая глубина. Пути берём только из поставки приложения.
const directory = join(__dirname, '../../../../docs/knowledge-base');
let articles: StudioArticleDto[];

export async function studioArticles(): Promise<StudioArticleDto[]> {
  if (articles) return articles;
  try {
    const files = (await readdir(directory)).filter(file => /^[a-z0-9-]+\.md$/.test(file)).sort();
    if (!files.length) throw new Error('Empty knowledge base');
    articles = await Promise.all(files.map(async file => {
      const [heading, ...lines] = (await readFile(join(directory, file), 'utf8')).split('\n');
      const body = lines.join('\n').trim();
      if (!heading.startsWith('# ') || !body) throw new Error(file);
      return { id: file.slice(0, -3), title: heading.slice(2).trim(), body };
    }));
    return articles;
  } catch {
    throw new ServiceUnavailableException('Не удалось загрузить справку Студии.');
  }
}

// Короткие основы сопоставляют «запись» и «записи», «ковёр» и «ковра».
const ignored = new Set('как где что это для мне мой или при про если можно нужно хочу когда почему через один два все'.split(' '));
function terms(text: string) {
  const words = text.toLowerCase().replace(/ё/g, 'е').replace(/ковер/g, 'ковр')
    .replace(/обс(?![а-я])/g, 'obs').replace(/вмикс/g, 'vmix').match(/[а-яa-z]{3,}/g) ?? [];
  return new Set(words.filter(word => !ignored.has(word)).map(word => word.slice(0, 5)));
}

export function relevantArticles(all: StudioArticleDto[], prompt: string, previous: string[]) {
  const current = terms(prompt);
  const context = terms(previous.join(' '));
  const index = all.map(article => ({
    article, title: terms(article.title), body: terms(article.body),
    headings: terms(article.body.split('\n').filter(line => line.startsWith('## ')).join(' ')),
  }));
  // Вопрос весит больше предыстории, редкие слова — больше общих для многих статей.
  const weights = new Map<string, number>();
  for (const word of new Set([...current, ...context])) {
    const count = index.filter(row => row.title.has(word) || row.body.has(word)).length;
    if (count) weights.set(word, (current.has(word) ? 1 : 0.25) / Math.sqrt(count));
  }
  return index.map(({ article, title, headings, body }) => {
    let score = 0;
    for (const [word, weight] of weights) {
      if (title.has(word)) score += 3 * weight;
      else if (headings.has(word)) score += 2 * weight;
      else if (body.has(word)) score += weight;
    }
    return { article, score };
  }).filter(row => row.score > 0).sort((a, b) => b.score - a.score).slice(0, 4).map(row => row.article);
}
