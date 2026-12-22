import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/lib/api';
import StudioHelpPage from './page';

const mockPush = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }));

const get = jest.spyOn(api, 'get');
const articles = [
  { id: 'getting-started', title: 'Начало', body: 'Первый эфир' },
  { id: 'multiview', title: 'Мультивью', body: '## Сетка\n\nДобавьте ковёр' },
];
let tree: ReactTestRenderer;
let client: QueryClient;

beforeEach(() => {
  jest.useFakeTimers();
  client = new QueryClient();
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  jest.useRealTimers();
});
afterAll(() => jest.restoreAllMocks());

async function render(article?: string) {
  get.mockResolvedValue(articles);
  act(() => {
    tree = create(<QueryClientProvider client={client}><StudioHelpPage searchParams={{ article }} /></QueryClientProvider>);
  });
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
}

it('без доступа к модели можно искать инструкции по тексту', async () => {
  await render();
  expect(tree.root.findAllByType('form')).toHaveLength(0);
  const search = (value: string) => act(() => tree.root.findByType('input').props.onChange({ target: { value } }));
  search('КОВЕР');
  expect(tree.root.findByType('h3').children).toEqual(['Сетка']);
  search('нет такого слова');
  expect(tree.root.findByProps({ role: 'status' }).children.join('')).toContain('Ничего не найдено');
});

it('открывает статью по прямой ссылке и переключается на другую инструкцию', async () => {
  await render('multiview');
  expect(tree.root.findByType('h2').children).toEqual(['Мультивью']);
  act(() => tree.root.findByProps({ children: 'Начало' }).props.onClick());
  expect(tree.root.findByType('h2').children).toEqual(['Начало']);
  expect(mockPush).toHaveBeenCalledWith('/dashboard/help?article=getting-started', { scroll: false });
});

it('позволяет повторить загрузку при ошибке', async () => {
  get.mockRejectedValueOnce(new Error('Ошибка сети'));
  await render();
  expect(tree.root.findByProps({ role: 'alert' })).toBeDefined();
  act(() => tree.root.findByProps({ children: 'Повторить' }).props.onClick());
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
  expect(tree.root.findByType('h2').children).toEqual(['Начало']);
});
