import type { ApiSchemas } from '@/lib/api';

type Article = ApiSchemas['StudioArticleDto'];

const normalize = (text: string) => text.toLowerCase().replace(/ё/g, 'е');

// Короткие основы сопоставляют «запись» и «записи», «ковёр» и «ковра».
const ignored = new Set('как где что это для мне мой или при про если можно нужно хочу когда почему через один два все'.split(' '));
function terms(text: string) {
  const words = normalize(text).replace(/ковер/g, 'ковр')
    .replace(/обс(?![а-я])/g, 'obs').replace(/вмикс/g, 'vmix').match(/[а-яa-z]{3,}/g) ?? [];
  return new Set(words.filter(word => !ignored.has(word)).map(word => word.slice(0, 5)));
}

export function searchArticles(articles: Article[], search: string) {
  const query = normalize(search.trim());
  if (!query) return articles;

  const exact = articles.filter(article => normalize(article.title + ' ' + article.body).includes(query));
  if (exact.length) {
    return exact.sort((a, b) => Number(normalize(b.title).includes(query)) - Number(normalize(a.title).includes(query)));
  }

  // Если фраза целиком не встретилась, ищем по словам вопроса. Редкие слова важнее общих.
  const index = articles.map(article => ({
    article, title: terms(article.title), body: terms(article.body),
    headings: terms(article.body.split('\n').filter(line => line.startsWith('## ')).join(' ')),
    score: 0,
  }));
  terms(query).forEach(word => {
    const matches = index.filter(row => row.title.has(word) || row.body.has(word));
    for (const row of matches) {
      const weight = row.title.has(word) ? 3 : row.headings.has(word) ? 2 : 1;
      row.score += weight / Math.sqrt(matches.length);
    }
  });
  return index.filter(row => row.score > 0).sort((a, b) => b.score - a.score).map(row => row.article);
}
