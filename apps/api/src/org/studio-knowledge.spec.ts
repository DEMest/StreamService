import axios from 'axios';
import { consultStudio, studioArticles } from './studio-knowledge';

const post = jest.spyOn(axios, 'post');
const answer = 'Откройте страницу организации.';
beforeEach(() => {
  post.mockReset().mockResolvedValue({ data: { choices: [{ finish_reason: 'stop', message: { content: answer } }] } });
});
afterAll(() => jest.restoreAllMocks());

it.each([
  ['Как запустить мультивью из разных потоков на стрим?', 'multiview'],
  ['Четыре камеры и два ноутбука, как показать все ковры?', 'multiview'],
  ['Как подключить OBS по SRT?', 'obs'],
  ['Как подключить вмикс?', 'vmix'],
  ['Как опубликовать турнир без расписания?', 'tournaments'],
  ['Где скачать запись?', 'recordings'],
  ['Как сменить ссылку на приватную трансляцию?', 'privacy'],
  ['Как отключить чат?', 'chat'],
  ['Почему нет звука?', 'troubleshooting'],
])('выбирает инструкцию для вопроса «%s»', async (prompt, expected) => {
  const result = await consultStudio('test', { prompt });
  expect(result.sources[0]).toBe(expected);
  expect(result.answer).toBe(answer);
});

it('использует уточнение и передаёт только выбранные статьи без инструментов и данных черновика', async () => {
  const previous = ['Как включить мультивью?'];
  const prompt = 'А без турнира?';
  const { sources } = await consultStudio('test', { previous, prompt });
  expect(sources).toContain('multiview');
  expect(sources.length).toBeLessThanOrEqual(4);
  const body = post.mock.calls[0][1] as { messages: { content: string }[] };
  expect(body).not.toHaveProperty('tools');
  expect(body.messages.slice(1)).toEqual([...previous, prompt].map(content => ({ role: 'user', content })));
  for (const article of await studioArticles()) {
    expect(body.messages[0].content.includes(article.body)).toBe(sources.includes(article.id));
  }
});

it('без совпадений уточняет вопрос локально, не пересылает закрытые ссылки и адреса кодера', async () => {
  await expect(consultStudio('test', { prompt: 'астрономия' })).resolves.toMatchObject({ sources: [] });
  await expect(consultStudio('test', { prompt: '/watch/club/mat?key=example' })).rejects.toMatchObject({ status: 400 });
  await expect(consultStudio('test', { prompt: 'OBS', previous: ['srt://example'] })).rejects.toMatchObject({ status: 400 });
  expect(post).not.toHaveBeenCalled();
});

it('отклоняет ответ с вызовом инструмента и скрывает детали ошибок провайдера', async () => {
  post.mockResolvedValueOnce({ data: { choices: [{ finish_reason: 'stop', message: {
    content: answer, tool_calls: [{}],
  } }] } }).mockRejectedValueOnce(new Error('private'));
  for (let i = 0; i < 2; i++) {
    await expect(consultStudio('test', { prompt: 'OBS' })).rejects.toMatchObject({
      status: 503, response: { code: 'ASSISTANT_UNAVAILABLE' },
    });
  }
});
