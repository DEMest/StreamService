import { ServiceUnavailableException } from '@nestjs/common';
import { searchArticles } from '../common/studio-search';
import type { StudioArticleDto } from '../org/studio-event.dto';
import { studioArticles } from '../org/studio-knowledge';
import { STUDIO_GUIDE_TOPICS, type StudioGuideTopic, type StudioSection } from './studio-chat.dto';

export const GUIDE_ANSWER_LIMIT = 900;
// До трёх статей по 3200 символов. Для длинных инструкций выбираем подходящий раздел.
const ARTICLE_LIMIT = 3200;

export const sectionNames: Record<StudioSection, string> = {
  studio: 'Студия', events: 'Турниры', event: 'Карточка турнира',
  stream: 'Настройки канала', scoreboard: 'Табло турниров', secretary: 'Секретарь',
};

// Тема определяет переход в интерфейсе. Поиск работает и для новых статей без перехода.
const topicArticles: Record<StudioGuideTopic, string[]> = {
  channels: ['streams', 'getting-started'], broadcast: ['obs', 'vmix'], recording: ['recordings'],
  access: ['privacy'], organization: ['organization'], chat: ['chat'], events: ['tournaments', 'executor'],
  venues: ['venues'], bouts: ['bouts'], premiere: ['premiere'], scoreboard: ['scoreboard'], secretary: ['secretary'],
};

function shortAnswer(article: StudioArticleDto, prompt: string) {
  const [intro, ...parts] = article.body.split('\n## ');
  const sections = parts.map(part => {
    const [title, ...lines] = part.split('\n');
    return { title, body: lines.join('\n').trim() };
  });
  const lead = { title: article.title, body: intro.trim() };
  const [best] = searchArticles([lead, ...sections], prompt);
  return (best?.body || lead.body).slice(0, GUIDE_ANSWER_LIMIT);
}

export async function studioGuide(prompt: string, previousPrompt?: string) {
  let articles: StudioArticleDto[];
  try {
    articles = await studioArticles();
  } catch (error) {
    // Недоступность Справки не должна останавливать работу с черновиком.
    if (!(error instanceof ServiceUnavailableException)) throw error;
    articles = [];
  }
  const matches = searchArticles(articles, prompt);
  // Для коротких уточнений вроде «А как отозвать?» оставляем место предыдущей теме.
  const previous = previousPrompt ? searchArticles(articles, previousPrompt).slice(0, 1) : [];
  const selected = [...new Set([...matches.slice(0, 2), ...previous, ...matches])].slice(0, 3);
  const context = selected.map(article => {
    const topic = STUDIO_GUIDE_TOPICS.find(key => topicArticles[key].includes(article.id));
    const text = article.body.length <= ARTICLE_LIMIT ? article.body : shortAnswer(article, prompt);
    return { title: article.title.slice(0, 160), topic, text };
  });
  const overview = articles.filter(article => ['getting-started', 'limitations'].includes(article.id))
    .map(article => article.body.split('\n\n')[0]).join('\n\n').slice(0, GUIDE_ANSWER_LIMIT);

  // Если модель вернула только тему или запросила секрет, отвечаем текстом из статьи.
  function reply(topic?: StudioGuideTopic) {
    const article = topic
      ? selected.find(item => topicArticles[topic].includes(item.id))
        ?? articles.find(item => item.id === topicArticles[topic][0])
      : matches[0];
    return article ? shortAnswer(article, prompt) : overview || 'Справка Студии временно недоступна.';
  }

  return { context: context.length ? JSON.stringify(context) : overview, reply };
}
