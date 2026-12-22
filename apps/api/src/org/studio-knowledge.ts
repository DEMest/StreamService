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
