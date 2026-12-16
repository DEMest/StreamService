import { relevantArticles, studioArticles } from './studio-knowledge';

it.each([
  ['Как запустить мультивью из разных потоков на стрим?', 'multiview'],
  ['Четыре камеры и два ноутбука, как показать все ковры?', 'multiview'],
  ['Как подключить OBS по SRT?', 'obs'],
  ['Как подключить вмикс?', 'vmix'],
  ['Как опубликовать турнир без расписания?', 'premiere'],
  ['Где скачать запись?', 'recordings'],
  ['Как сменить ссылку на приватную трансляцию?', 'privacy'],
  ['Как отключить чат?', 'chat'],
  ['Почему нет звука?', 'troubleshooting'],
])('выбирает инструкцию для вопроса «%s»', async (prompt, expected) => {
  const result = relevantArticles(await studioArticles(), prompt, []);
  expect(result[0].id).toBe(expected);
});

it('учитывает два предыдущих вопроса и не отправляет всю библиотеку', async () => {
  const articles = await studioArticles();
  const result = relevantArticles(articles, 'А без турнира?', ['Как включить мультивью?']);
  expect(result.map(item => item.id)).toContain('multiview');
  expect(result.length).toBeLessThanOrEqual(4);
  expect(relevantArticles(articles, 'астрономия', [])).toEqual([]);
});
