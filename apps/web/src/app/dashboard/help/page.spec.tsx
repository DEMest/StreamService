import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/lib/api';
import StudioHelpPage from './page';

jest.mock('next/link', () => 'a');
jest.mock('@/components/DashboardLayout', () => ({ DashboardLayout: 'main' }));

const get = jest.spyOn(api, 'get');
const post = jest.spyOn(api, 'post');
const articles = [
  { id: 'getting-started', title: 'Начало', body: 'Первый эфир' },
  { id: 'multiview', title: 'Мультивью', body: '## Сетка\n\nДобавьте ковёр' },
];
let tree: ReactTestRenderer;
let client: QueryClient;

beforeEach(() => {
  jest.useFakeTimers();
  client = new QueryClient();
  post.mockReset().mockResolvedValue({ answer: 'Выберите поток.', sources: ['multiview'] });
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  jest.useRealTimers();
});
afterAll(() => jest.restoreAllMocks());

async function render(enabled: boolean) {
  get.mockResolvedValue({ enabled, articles });
  act(() => {
    tree = create(<QueryClientProvider client={client}><StudioHelpPage /></QueryClientProvider>);
  });
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
}

async function ask(value: string) {
  act(() => tree.root.findByType('textarea').props.onChange({ target: { value } }));
  await act(async () => { tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() }); });
}

it('без доступа к модели можно искать инструкции по тексту', async () => {
  await render(false);
  expect(tree.root.findAllByType('form')).toHaveLength(0);
  const search = (value: string) => act(() => tree.root.findByType('input').props.onChange({ target: { value } }));
  search('КОВЕР');
  expect(tree.root.findByType('h3').children).toEqual(['Сетка']);
  search('нет такого слова');
  expect(tree.root.findByProps({ role: 'status' }).children.join('')).toContain('Ничего не найдено');
  expect(post).not.toHaveBeenCalled();
});

it('открывает статью из ответа, ограничивает и сбрасывает контекст консультации', async () => {
  await render(true);
  await ask('Первый эфир');
  await ask('Мультивью');
  await ask('Без турнира');
  await ask('Как подключить?');
  const path = '/v1/org/events/assistant/consult';
  expect(post).toHaveBeenLastCalledWith(path, { prompt: 'Как подключить?', previous: ['Мультивью', 'Без турнира'] });
  const result = tree.root.findByProps({ 'aria-live': 'polite' });
  act(() => result.findByType('button').props.onClick());
  expect(tree.root.findByType('article').findByType('h2').children).toEqual(['Мультивью']);
  act(() => tree.root.findByProps({ children: 'Новый разговор' }).props.onClick());
  await ask('Архив');
  expect(post).toHaveBeenLastCalledWith(path, { prompt: 'Архив', previous: [] });
});

it('при сбое консультации сохраняет вопрос и доступ к статьям', async () => {
  await render(true);
  post.mockRejectedValueOnce(new Error('Ошибка сети'));
  await ask('Где запись?');
  expect(tree.root.findByProps({ role: 'alert' }).children).toEqual(['Ошибка сети']);
  expect(tree.root.findByType('textarea').props.value).toBe('Где запись?');
  expect(tree.root.findByType('article').props.hidden).toBe(false);
});
