import type { ArchiveFeedItem } from '@/lib/types';
import { eventCard, liveCard, recordingCamera, recordingCards, recordingGroups, recordingTitle } from './cards';
import { clean, discipline, styles } from './design';
import { position } from './progress';

function row(id: string, day: number, patch: Partial<ArchiveFeedItem> = {}): ArchiveFeedItem {
  return {
    id,
    title: 'Кубок',
    description: null,
    orgName: 'Клуб',
    orgSlug: 'club',
    streamName: 'Зал',
    streamSlug: 'arena',
    startedAt: `2026-10-${day}T08:30:00Z`,
    endedAt: `2026-10-${day}T18:30:00Z`,
    hasPreview: false,
    recording: { id, status: 'ready', fileSize: 1, duration: 3600 },
    ...patch,
  };
}

it('берёт только завершённые готовые записи и связывает соседние дни одной трансляции', () => {
  const result = recordingCards([
    row('a', 10),
    row('b', 11),
    row('retry', 11),
    row('other', 11, { orgSlug: 'other' }),
    row('second', 11, { streamSlug: 'second' }),
    row('open', 12, { endedAt: null }),
    row('broken', 10, { startedAt: '???' }),
    row('next', 14),
    row('empty', 11, { recording: null }),
    row('draft', 11, { recording: { id: 'draft', status: 'processing', duration: null, fileSize: null } }),
  ]);
  expect(recordingGroups(result).map((g) => g.map((c) => c.id))).toEqual([
    ['next'],
    ['b', 'retry', 'a'],
    ['other'],
    ['second'],
  ]);
  expect(result.map((c) => c.subtitle)).toEqual([undefined, 'День 02', 'День 02', undefined, undefined, 'День 01']);
});

it('сохраняет прямой адрес архива старых каналов и кодирует сегменты по отдельности', () => {
  const [legacy] = recordingCards([row('a+b', 10, { orgSlug: 'club 1', streamSlug: '' })]);
  expect(legacy.href).toBe('/watch/club%201/archive?broadcast=a%2Bb');
  const stream = liveCard({
    orgSlug: 'a',
    orgName: 'A',
    streamSlug: 'b/c',
    streamName: 'Бокс',
    thumbnailUrl: null,
  });
  expect(stream).toMatchObject({ href: '/watch/a/b%2Fc', art: 'boxing', sport: 'Бокс' });
});

it('показывает опубликованное описание вместо короткого кода, но не теряет настоящее название', () => {
  const id = 'cmwfxzru204i9lg01qwof6hh1';
  const [card] = recordingCards([row(id, 14, { title: 'mir', description: 'Чемпионат мира' })]);
  expect(card).toMatchObject({ title: 'Чемпионат мира', mats: 4, art: 'throw', seek: 930, start: 85 });
  expect(recordingTitle({ ...card, description: 'Другой заголовок' })).toBe('Чемпионат мира');
  expect(recordingTitle(row('new', 14, { title: 'Final', description: 'Краткая справка' }))).toBe('Final');
  expect(recordingCamera(id, '4')).toBe(4);
  expect(recordingCamera(id, '5')).toBe(0);
  expect(recordingCamera('new', '2')).toBe(0);
});

it('не придумывает дату, трансляцию и участников до публикации', () => {
  const card = eventCard({
    id: 'number#2',
    title: 'Зимний турнир',
    sport: 'Дзюдо',
    level: 'local',
    birthYearFrom: null,
    birthYearTo: null,
    startsOn: '2026-12-01',
    endsOn: '2026-12-01',
    datesPending: true,
    city: 'Казань',
    address: null,
    regionCode: null,
    timeZone: null,
    posterUrl: '/poster.jpg',
    isLive: false,
    status: 'waiting',
    subscribed: false,
    venues: [],
  });
  expect(card).toMatchObject({
    href: '/events/number%232',
    art: 'judo',
    status: 'Анонс',
    stage: 'soon',
    poster: '/poster.jpg',
  });
  expect(card.day).toBeUndefined();
  expect(card.date).not.toContain('2026');
  expect(card.video).toBeUndefined();
});

it('каждая подпись шаблона приводит к своей дисциплине, кикбоксинг не подменяется боксом', () => {
  for (const style of styles) expect(discipline(style.sport)).toBe(style.key);
  expect(discipline('Кикбоксинг')).toBe('other');
  expect(discipline('Greco-Roman')).toBe('greco');
  expect(clean(' А\u202eБ\n\tВ ')).toBe('А Б В');
});

it('продолжает только с допустимой позиции и сбрасывает просмотренный до конца ролик', () => {
  expect(position('35', 45)).toBe(35);
  for (const value of [null, '', '0', '-1', '1.5', 'NaN', '42', '43', '46', 'Infinity'])
    expect(position(value, 45)).toBe(0);
  expect(position('35', 0)).toBe(0);
});
