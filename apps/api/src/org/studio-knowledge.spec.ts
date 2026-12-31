import { studioArticles } from './studio-knowledge';

it('загружает справку из поставки API с начальной статьёй и инструкцией по мультивью', async () => {
  const articles = await studioArticles();
  expect(articles).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'getting-started', title: 'Первый эфир в Студии' }),
    expect.objectContaining({ id: 'multiview', body: expect.stringContaining('Смотреть все вместе') }),
  ]));
});
