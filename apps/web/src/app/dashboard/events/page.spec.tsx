import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, type ApiSchemas } from '@/lib/api';
import { useAssistantBusy, useAssistantRevision, useStudioDraft } from '@/components/dashboard/assistant/StudioAssistantContext';
import StudioEventsPage from './page';
import StudioEventPage from './[eventId]/page';

jest.mock('next/link', () => 'a');
jest.mock('next/dynamic', () => () => 'studio-map');
jest.mock('@/components/dashboard/assistant/StudioAssistantContext', () => ({
  useAssistantBusy: jest.fn(), useAssistantRevision: jest.fn(), useStudioDraft: jest.fn(),
}));
const mockRouter = { push: jest.fn(), replace: jest.fn() };
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));

const path = '/v1/org/events';
const access = '/v1/org/executors';
const draft = {
  id: 'cup', title: '', sport: '', datesPending: true, startsOn: '1970-01-01', endsOn: '1970-01-01',
  level: '', timeZone: null, city: null, address: null, lat: null, lng: null, regionCode: null,
  posterUrl: null, partner: null, publishedAt: null, startedAt: null, endedAt: null, venues: [], bouts: [],
} satisfies ApiSchemas['StudioTournamentDto'];
const get = jest.spyOn(api, 'get');
const post = jest.spyOn(api, 'post');
const patch = jest.spyOn(api, 'patch');
const remove = jest.spyOn(api, 'delete');
const confirm = jest.fn();
let tree: ReactTestRenderer;
let client: QueryClient;
let event: ApiSchemas['StudioTournamentDto'];

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  confirm.mockReturnValue(true);
  Object.assign(globalThis, { window: { confirm } });
  client = new QueryClient();
  event = draft;
  jest.mocked(useAssistantBusy).mockReturnValue(false);
  jest.mocked(useStudioDraft).mockReturnValue(false);
  jest.mocked(useAssistantRevision).mockReturnValue(0);
  get.mockImplementation(async url => {
    if (url === path) return { items: [event], nextCursor: null };
    if (url === access) return { events: [draft], executors: [], streams: [] };
    if (url === path + '/cup') return event;
    if (url === '/v1/org/streams') return [];
    throw new Error(url);
  });
  post.mockReset().mockResolvedValue({ id: 'cup' });
  patch.mockReset().mockResolvedValue({ id: 'cup' });
  remove.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  Reflect.deleteProperty(globalThis, 'window');
  jest.useRealTimers();
});
afterAll(() => jest.restoreAllMocks());

const button = (label: string) => tree.root.findAllByType('button').find(b => b.children.join('') === label)!;
const field = (name: string) => tree.root.findByProps({ name });
const advance = async () => act(async () => { await jest.advanceTimersByTimeAsync(20); });
const text = () => JSON.stringify(tree.toJSON());
const page = (eventId?: string, step?: string) => <QueryClientProvider client={client}>
  {eventId ? <StudioEventPage params={{ eventId }} searchParams={{ step }} /> : <StudioEventsPage />}
</QueryClientProvider>;
async function render(eventId?: string, step?: string) {
  act(() => { tree = create(page(eventId, step)); });
  await advance();
  await advance();
}

it('показывает обложку прямо из списка и подставляет графику по дисциплине при ошибке', async () => {
  event = { ...draft, title: 'Кубок лиги', discipline: 'Самбо', posterUrl: '/api/v1/org/events/cup/poster' };
  await render();
  const cover = () => tree.root.findByType('img');
  expect(cover().props.src).toEqual(event.posterUrl);
  act(() => cover().props.onError());
  expect(cover().props.src).toEqual('/static/afisha-art-v1/sambo.webp');
  expect(get).not.toHaveBeenCalledWith(path + '/cup');
});

it('при отсутствии сети ждёт подключения и показывает действия организатора только после загрузки', async () => {
  onlineManager.setOnline(false);
  try {
    await render();
    expect(text()).toContain('Ждём подключения к сети');
    expect(text()).not.toContain('Загружаем турниры');
    expect(button('Создать турнир')).toBeUndefined();
    expect(button('Передать в исполнение')).toBeUndefined();
  } finally {
    act(() => onlineManager.setOnline(true));
  }
  await advance();
  expect(button('Создать турнир')).toBeDefined();
  expect(button('Передать в исполнение')).toBeDefined();
});

it('создаёт пустой черновик только по нажатию и сразу открывает событие', async () => {
  await render();
  expect(post).not.toHaveBeenCalled();
  expect(text()).toContain('Турнир без названия');
  expect(text()).not.toContain('1970');
  expect(text()).toContain('Дата уточняется');
  expect(get).not.toHaveBeenCalledWith(path + '/assistant/status');
  const createDraft = button('Создать турнир').props.onClick;
  act(() => { createDraft(); createDraft(); });
  await advance();
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(path + '/drafts');
  expect(mockRouter.push).toHaveBeenCalledWith('/dashboard/events/cup?step=1');
});

it('передаёт фильтр организации серверу, включая следующие страницы', async () => {
  const organizations = ['a', 'b'].map(id => ({ id, name: 'Школа', slug: id }));
  get.mockResolvedValueOnce({ delegated: true, organizations, items: [draft], nextCursor: null })
    .mockResolvedValueOnce({ delegated: true, organizations, items: [draft], nextCursor: 'next' })
    .mockResolvedValueOnce({ delegated: true, items: [], nextCursor: null });
  await render();
  act(() => tree.root.findByProps({ 'aria-label': 'Организация' }).props.onChange({ target: { value: 'b' } }));
  await advance();
  expect(get).toHaveBeenLastCalledWith(path + '?orgId=b');
  act(() => button('Ещё турниры').props.onClick());
  await advance();
  expect(get).toHaveBeenLastCalledWith(path + '?orgId=b&cursor=next');
});

const invitation = { id: 'cup', link: 'https://example.test/profile#executorInvitation=abc', expiresAt: '2027-01-03T13:00:00Z' };
const submitInvite = () => tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() });

it('приглашает по ссылке на новый черновик и показывает ссылку только до закрытия окна', async () => {
  await render();
  post.mockResolvedValueOnce(invitation);
  act(() => button('Передать в исполнение').props.onClick());
  await advance();
  act(() => button('Ссылка или QR').props.onClick());
  expect(button('Создать ссылку').props.disabled).toBe(true);
  expect(post).not.toHaveBeenCalled();
  act(() => field('nickname').props.onChange({ target: { value: ' Тренер ' } }));
  act(() => { submitInvite(); submitInvite(); });
  await advance();
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(path + '/executor-invitations', {
    nickname: 'Тренер', events: [], streamIds: [], createDraft: true, draftCanAssignSecretaries: false,
  });
  expect(mockRouter.push).not.toHaveBeenCalled();
  expect(tree.root.findByProps({ readOnly: true }).props.value).toBe(invitation.link);
  expect(text()).toContain('2027');
  act(() => button('Скопировать ссылку').props.onClick());
  await advance();
  expect(text()).toContain('Скопируйте ссылку вручную');
  act(() => button('Готово').props.onClick());
  expect(text()).not.toContain(invitation.link);
});

it('сохраняет ник после ошибки передачи существующего турнира и повторяет запрос для того же турнира', async () => {
  await render();
  post.mockRejectedValueOnce(new Error('Ошибка передачи')).mockResolvedValueOnce(invitation);
  act(() => button('Передать').props.onClick());
  await advance();
  act(() => button('Ссылка или QR').props.onClick());
  act(() => field('nickname').props.onChange({ target: { value: 'Тренер' } }));
  act(submitInvite);
  await advance();
  expect(text()).toContain('Ошибка передачи');
  expect(field('nickname').props.value).toBe('Тренер');
  act(submitInvite);
  await advance();
  expect(post).toHaveBeenLastCalledWith(path + '/executor-invitations', {
    events: [{ eventId: 'cup', canAssignSecretaries: false }], nickname: 'Тренер', streamIds: [],
  });
  expect(text()).toContain(invitation.link);
});

it('показывает всех исполнителей турнира, отзыв одного требует подтверждения и не затрагивает остальных', async () => {
  const active = { id: 'a', nickname: 'Тренер', pending: false, expiresAt: null, canAssignSecretaries: false };
  const pending = { id: 'b', nickname: 'Судья', pending: true, expiresAt: invitation.expiresAt, canAssignSecretaries: true };
  get.mockResolvedValueOnce({ items: [{ ...draft, executions: [active, pending] }], delegated: false, nextCursor: null })
    .mockResolvedValueOnce({ events: [draft], streams: [], executors: [active, pending].map(person => ({
      ...person, version: 1, displayName: person.nickname, accountId: person.pending ? null : 'account', streamIds: [],
      events: [{ eventId: draft.id, canAssignSecretaries: person.canAssignSecretaries }],
    })) });
  await render();
  expect(text()).toContain('Ожидает принятия · Судья');
  expect(text()).toContain('Исполнитель · Тренер');
  expect(text()).toContain('может назначать секретарей');
  act(() => button('Доступы').props.onClick());
  await advance();
  confirm.mockReturnValueOnce(false);
  act(() => button('Отозвать весь доступ').props.onClick());
  expect(remove).not.toHaveBeenCalled();
  act(() => field('executor').props.onChange({ target: { value: 'b' } }));
  act(() => button('Отменить приглашение').props.onClick());
  await advance();
  expect(remove).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledWith(access + '/b?version=1');
  expect(button('Передать')).toBeDefined();
  expect(tree.root.findAllByType('dialog')).toHaveLength(0);
});

it('добавляет турнир действующему исполнителю без замены других прав и новой ссылки', async () => {
  const previous = { eventId: 'old', canAssignSecretaries: true };
  get.mockResolvedValueOnce({ items: [draft], delegated: false, nextCursor: null })
    .mockResolvedValueOnce({ events: [draft, { ...draft, id: 'old' }], streams: [{ id: 'stream', name: 'Эфир', slug: '' }],
      executors: [{ id: 'active', nickname: 'Ирина', accountId: 'user', displayName: 'Ира', version: 8,
        events: [previous], streamIds: ['stream'] }] });
  await render();
  act(() => button('Передать').props.onClick());
  await advance();
  act(() => field('executor').props.onChange({ target: { value: 'active' } }));
  act(submitInvite);
  await advance();
  expect(patch).toHaveBeenCalledWith(access + '/active', {
    version: 8, nickname: 'Ирина', streamIds: ['stream'], events: [previous, { eventId: 'cup', canAssignSecretaries: false }],
  });
  expect(post).not.toHaveBeenCalled();
});

it('исполнителю показывает организацию, мастер и пульты без создания и передачи турниров', async () => {
  const grant = { id: 'one', nickname: 'Тренер', canAssignSecretaries: false, canUseAssistant: true, pending: false };
  get.mockResolvedValueOnce({
    items: [{ ...draft, orgName: 'Клуб борьбы', executions: [grant] }], delegated: true, nextCursor: null,
  });
  await render();
  expect(text()).toContain('Передан в исполнение · Клуб борьбы');
  expect(text()).toContain('разрешён ИИ-помощник');
  expect(button('Создать турнир')).toBeUndefined();
  expect(button('Передать в исполнение')).toBeUndefined();
  expect(button('Передать')).toBeUndefined();
  const links = tree.root.findAllByType('a').map(a => a.props.href);
  expect(links).toEqual(['/dashboard/events/cup', '/dashboard/scoreboard?eventId=cup', '/dashboard/events/cup/secretary']);
});

it('по старой ссылке открывает ручное создание без запросов на запись', async () => {
  await render('new');
  expect(button('Сохранить черновик')).toBeDefined();
  act(() => tree.root.findByProps({ 'aria-label': 'Данные турнира' }).props.onChange());
  expect(useStudioDraft).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'new', editable: false, dirty: true }));
  expect(post).not.toHaveBeenCalled();
});

it('сохраняет вручную только название и ведёт на шаг ковров без публикации', async () => {
  await render('cup');
  const data = new FormData();
  data.set('title', ' Кубок ');
  const formData = jest.spyOn(globalThis, 'FormData').mockImplementation(() => data);
  try {
    const form = tree.root.findByProps({ 'aria-label': 'Данные турнира' });
    act(() => form.props.onChange());
    await act(async () => { await form.props.onSubmit({ preventDefault: jest.fn() }); });
    await advance();
    expect(patch).toHaveBeenCalledWith(path + '/cup', expect.objectContaining({
      title: 'Кубок', startsOn: null, endsOn: null, sport: null, level: null, lat: null, lng: null,
    }));
    expect(useStudioDraft).toHaveBeenCalledWith(expect.objectContaining({ busy: true }));
    expect(useStudioDraft).toHaveBeenLastCalledWith(expect.objectContaining({ busy: false, dirty: false }));
    expect(button('Добавить ковёр')).toBeDefined();
    expect(confirm).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  } finally {
    formData.mockRestore();
  }
});

it('открывает редактирование с подписанными группами полей и без смены публикации', async () => {
  await render('cup', '1');
  const groups = tree.root.findAllByType('fieldset').map(node => node.props['aria-label']);
  expect(groups).toEqual(expect.arrayContaining(['О турнире', 'Дата и время', 'Место проведения']));
  expect(tree.root.findByProps({ name: 'city' }).props.value).toBe('');
  expect(patch).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

it('после ошибки ручного создания позволяет повторить запрос', async () => {
  await render();
  post.mockRejectedValueOnce(new Error('Ошибка сохранения'));
  act(() => button('Создать турнир').props.onClick());
  await advance();
  expect(text()).toContain('Ошибка сохранения');
  expect(mockRouter.push).not.toHaveBeenCalled();
  act(() => button('Создать турнир').props.onClick());
  await advance();
  expect(mockRouter.push).toHaveBeenCalledWith('/dashboard/events/cup?step=1');
});

it('сообщает панели о ручном создании и после ухода со страницы не перехватывает навигацию', async () => {
  let finish!: (value: { id: string }) => void;
  post.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await render();
  act(() => button('Создать турнир').props.onClick());
  await advance();
  expect(client.isMutating({ mutationKey: ['studio-create-draft'] })).toBe(1);
  act(() => tree.update(page('new')));
  finish({ id: 'cup' });
  await advance();
  expect(client.isMutating({ mutationKey: ['studio-create-draft'] })).toBe(0);
  expect(client.getQueryState(['studio-events'])?.isInvalidated).toBe(true);
  expect(mockRouter.push).not.toHaveBeenCalled();
});

it('блокирует ручное создание и сохранение, пока помощник готовит ответ', async () => {
  jest.mocked(useAssistantBusy).mockReturnValue(true);
  await render();
  expect(button('Создать турнир').props.disabled).toBe(true);
  act(() => button('Создать турнир').props.onClick());
  expect(post).not.toHaveBeenCalled();

  jest.mocked(useStudioDraft).mockReturnValue(true);
  act(() => tree.update(page('cup')));
  await advance();
  expect(button('2. Ковры').props.disabled).toBe(true);
  expect(button('Удалить турнир').props.disabled).toBe(true);
  expect(tree.root.findAllByType('fieldset')[0].props.disabled).toBe(true);
  const form = tree.root.findByProps({ 'aria-label': 'Данные турнира' });
  await act(async () => { await form.props.onSubmit({ preventDefault: jest.fn() }); });
  expect(patch).not.toHaveBeenCalled();
});

it('передаёт состояние формы панели и перечитывает черновик после изменений помощника', async () => {
  await render('cup', '1');
  expect(field('startsOn').props.defaultValue).toBe('');
  expect(tree.root.findAllByProps({ name: 'endsOn' })).toHaveLength(0);
  expect(field('level').props.defaultValue).toBe('');
  expect(text()).toContain('Турнир без названия');
  expect(useStudioDraft).toHaveBeenLastCalledWith({ id: 'cup', title: '', editable: true, dirty: false, busy: false });
  act(() => field('city').props.onChange({ target: { value: 'Сочи' } }));
  act(() => tree.root.findByProps({ 'aria-label': 'Данные турнира' }).props.onChange());
  expect(useStudioDraft).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: true }));
  event = { ...draft, title: 'Кубок Омска', city: 'Омск', timeZone: 'Asia/Omsk', sport: 'Борьба',
    datesPending: false, startsOn: '2027-01-05', endsOn: '2027-01-05', plannedStartTime: '14:00',
    venues: [{ id: 'mat', number: 1, name: null, streamId: null, quad: null }] };
  await act(async () => { await client.resetQueries({ queryKey: ['studio-event', 'cup'] }); });
  jest.mocked(useAssistantRevision).mockReturnValue(1);
  act(() => tree.update(page('cup', '1')));
  await advance();
  expect(field('title').props.defaultValue).toBe('Кубок Омска');
  expect(field('city').props.value).toBe('Омск');
  expect(field('timeZone').props.value).toBe('Asia/Omsk');
  expect(field('startsOn').props.defaultValue).toBe('2027-01-05');
  expect(field('plannedStartTime').props.defaultValue).toBe('14:00');
  expect(useStudioDraft).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Кубок Омска', dirty: false }));
  expect(get).not.toHaveBeenCalledWith(path + '/assistant/status');
});

it('после сбоя чтения обновлённого черновика повторяет только загрузку', async () => {
  await render('cup');
  get.mockRejectedValueOnce(new Error('Ошибка загрузки'));
  await act(async () => { await client.resetQueries({ queryKey: ['studio-event', 'cup'] }); });
  await advance();
  expect(text()).toContain('Не удалось загрузить турнир');
  expect(tree.root.findAllByProps({ name: 'title' })).toHaveLength(0);
  event = { ...draft, title: 'Кубок Омска' };
  act(() => button('Повторить').props.onClick());
  await advance();
  expect(field('title').props.defaultValue).toBe('Кубок Омска');
  expect(post).not.toHaveBeenCalled();
});

it('защищает правки партнёра при переходе из панели и открывает шаги по ссылкам текущего турнира', async () => {
  event = { ...draft, venues: [{ id: 'mat', number: 1, name: null, streamId: null, quad: null }] };
  await render('cup', '1');
  act(() => tree.root.findByProps({ 'aria-label': 'Партнёр турнира' }).props.onChange());
  expect(useStudioDraft).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: true }));
  confirm.mockReturnValueOnce(false);
  await act(async () => { tree.update(page('cup', '2')); });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(mockRouter.replace).toHaveBeenCalledWith('/dashboard/events/cup?step=1', { scroll: false });
  expect(button('1. Событие').props['aria-current']).toBe('step');
  expect(useStudioDraft).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: true }));

  act(() => tree.update(page('cup', '1')));
  confirm.mockReturnValueOnce(true);
  await act(async () => { tree.update(page('cup', '2')); });
  expect(button('Добавить ковёр')).toBeDefined();
  expect(useStudioDraft).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: false }));
  act(() => tree.update(page('cup', '3')));
  expect(button('Добавить вручную')).toBeDefined();
  act(() => tree.update(page('cup', '1')));
  expect(field('title')).toBeDefined();
  expect(confirm).toHaveBeenCalledTimes(2);
});

it('исполнитель редактирует черновик и ковры без доступа к удалению турнира и управлению каналами', async () => {
  event = { ...draft, delegated: true };
  get.mockImplementation(async url => url === path + '/cup' ? event : []);
  await render('cup', '1');
  expect(text()).toContain('Передан в исполнение');
  expect(button('Удалить турнир')).toBeUndefined();
  act(() => button('2. Ковры').props.onClick());
  await advance();
  expect(get).toHaveBeenCalledWith(path + '/cup/streams');
  expect(get).not.toHaveBeenCalledWith('/v1/org/streams');
  expect(button('Добавить ковёр').props.disabled).toBe(false);
});

it('в раскладке ожидающего турнира загружает только доступное публичное превью', async () => {
  event = {
    ...draft, publishedAt: '2026-12-15T10:00:00Z',
    venues: ['preview', 'blank', 'private'].map((id, i) => ({ id, streamId: id, number: i + 1, name: null, quad: null })),
  };
  get.mockImplementation(async url => url === path + '/cup' ? event : [
    { id: 'preview', isPublic: true, isLive: false, previewImagePath: 'preview.jpg' },
    { id: 'blank', isPublic: true, isLive: false, previewImagePath: null },
    { id: 'private', isPublic: false, isLive: false, previewImagePath: 'private.jpg' },
  ]);
  await render('cup', '2');
  const layout = tree.root.findAllByType('button').find(b => b.children.includes('Мультивью и табло'));
  act(() => layout!.props.onClick());
  expect(tree.root.findAllByType('img').map(img => img.props.src)).toEqual([
    '/api/v1/public/events/cup/venues/preview/thumbnail',
  ]);
});

it('для опубликованного турнира запрещает помощнику изменения', async () => {
  event = { ...draft, publishedAt: '2026-12-15T10:00:00Z' };
  await render('cup');
  act(() => button('1. Событие').props.onClick());
  expect(useStudioDraft).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'cup', editable: false }));
});

it.each(['2', '3'])('предупреждает о несохранённых изменениях на шаге %s', async step => {
  event = { ...draft, venues: [{ id: 'mat', number: 1, name: null, streamId: null, quad: null }] };
  await render('cup', step);
  act(() => tree.root.findAllByType('fieldset')[0].props.onChange());
  expect(useStudioDraft).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: true }));
  confirm.mockReturnValueOnce(false);
  act(() => button('1. Событие').props.onClick());
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(mockRouter.replace).not.toHaveBeenCalled();
});

it('из готового черновика ведёт к отдельному действию публикации', async () => {
  event = { ...draft, title: 'Кубок', secretaryEnabled: true,
    venues: [{ id: 'mat', number: 1, name: null, streamId: null, quad: null }] };
  await render('cup');
  act(() => button('1. Событие').props.onClick());
  act(() => button('К публикации').props.onClick());
  expect(button('Опубликовать премьеру').props.disabled).toBe(false);
  expect(post).not.toHaveBeenCalled();
});
