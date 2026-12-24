import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { searchArticles } from '../../../../../api/src/common/studio-search';

const directory = join(__dirname, '../../../../../../docs/knowledge-base');
const articles = readdirSync(directory).filter(name => name.endsWith('.md')).map(name => {
  const [heading, ...lines] = readFileSync(join(directory, name), 'utf8').split('\n');
  return { id: name.slice(0, -3), title: heading.slice(2), body: lines.join('\n') };
});

it.each([
  ['Как запустить мультивью из разных потоков на стрим?', 'multiview'],
  ['Сколько камер видно одновременно в мультивью?', 'multiview'],
  ['Как перелистывать группы камер на телефоне?', 'multiview'],
  ['Четыре камеры и два ноутбука, как показать все ковры?', 'multiview'],
  ['Пропало табло UWWTiming только на одном ковре', 'multiview'],
  ['Где посмотреть записи под сеткой ковров в мультивью?', 'multiview'],
  ['Как посмотреть завершённую схватку во время эфира?', 'recordings'],
  ['Как отфильтровать записи схваток по весу?', 'recordings'],
  ['Как подключить OBS по SRT?', 'obs'],
  ['Как подключить вмикс?', 'vmix'],
  ['Как опубликовать турнир без расписания?', 'premiere'],
  ['Можно ли опубликовать турнир, если участники полуфиналов в Arena ещё неизвестны?', 'premiere'],
  ['Как передать турнир исполнителю?', 'executor'],
  ['Как пригласить исполнителя по ID?', 'executor'],
  ['Где найти свой ID и QR профиля?', 'executor'],
  ['Почему мой ID начинается с 643 после переноса аккаунта?', 'executor'],
  ['Как работать с несколькими организациями?', 'executor'],
  ['Как запросить замену на ковре?', 'secretary'],
  ['Как передать турнир другому человеку?', 'executor'],
  ['Как поменять исполнителя турнира?', 'executor'],
  ['Как вернуть турнир себе?', 'executor'],
  ['Как принять турнир по ссылке?', 'executor'],
  ['Как дать исполнителю доступ к трансляции?', 'executor'],
  ['Как назначить секретаря на ковёр?', 'secretary'],
  ['Как подключить UWW Arena и UWWTiming?', 'scoreboard'],
  ['Когда начинается схватка в UWWTiming?', 'scoreboard'],
  ['Как вырезается клип схватки из записи ковра?', 'recordings'],
  ['Где скачать запись?', 'recordings'],
  ['Как завершить запись на паузе?', 'recordings'],
  ['Почему клип схватки обрывается?', 'recordings'],
  ['Когда в архиве появится кнопка Скачать?', 'recordings'],
  ['Как переименовать канал?', 'streams'],
  ['Как начислить баллы и предупреждения?', 'secretary'],
  ['Как сделать обложку турнира?', 'tournaments'],
  ['Как зрителю добавить запись в избранное?', 'recordings'],
  ['Как сменить ссылку на приватную трансляцию?', 'privacy'],
  ['Как отключить чат?', 'chat'],
  ['Как работает общий чат турнира на четырёх каналах?', 'chat'],
  ['Как перемотать эфир и выбрать камеру в мультивью?', 'multiview'],
  ['Как из расписания вернуться к эфиру со всеми камерами?', 'multiview'],
  ['Почему нет звука?', 'troubleshooting'],
  ['Где оставить обратную связь?', 'troubleshooting'],
])('выбирает инструкцию для вопроса «%s»', (question, expected) => {
  expect(searchArticles(articles, question)[0]?.id).toBe(expected);
});

it('ставит совпадение в заголовке выше упоминания в тексте', () => {
  expect(searchArticles(articles, 'OBS')[0].id).toBe('obs');
});
