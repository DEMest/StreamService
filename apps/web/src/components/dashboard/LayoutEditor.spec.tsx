import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api } from '@/lib/api';
import { LayoutEditor } from './LayoutEditor';

jest.mock('@/lib/api', () => ({ api: { put: jest.fn() } }));

const items = [{ id: 'a', name: 'А' }, { id: 'b', name: 'Б' }];
const refresh = jest.fn(async () => {});
let tree: ReactTestRenderer;
const button = (text: string) => tree.root.findAllByType('button').find(b => b.children.includes(text))!;
const select = (name: string, value: string) =>
  tree.root.findByProps({ 'aria-label': name }).props.onChange({ target: { value } });

afterEach(() => {
  act(() => tree.unmount());
  jest.clearAllMocks();
});

it('тап по двум плиткам меняет места, настройки счёта остаются у своего ковра', async () => {
  act(() => { tree = create(<LayoutEditor eventId="cup" items={items} refresh={refresh} />); });
  act(() => button('Мультивью и табло').props.onClick());
  const scoreSlots = tree.root.findAllByType('strong').map(n => n.children.join(''));
  expect(JSON.stringify(tree.toJSON())).not.toContain('Панель выбранного ковра');
  expect(JSON.stringify(tree.toJSON())).toContain('Чат турнира');
  expect(scoreSlots).toContain('— : —');
  expect(scoreSlots.some(text => /\d\s*:\s*\d/.test(text))).toBe(false);
  act(() => select('Табло · А', 'overlayBottom'));
  act(() => tree.root.findByProps({ 'aria-label': 'Позиция 1 · А' }).props.onClick());
  act(() => tree.root.findByProps({ 'aria-label': 'Позиция 2 · Б' }).props.onClick());
  act(() => button('Главный слева').props.onClick());
  expect(api.put).not.toHaveBeenCalled();
  await act(async () => button('Применить для зрителей').props.onClick());
  expect(api.put).toHaveBeenCalledWith('/v1/org/events/cup/multiview-layout', {
    preset: 'lead', panel: 'right', tiles: [{ id: 'b', score: 'below' }, { id: 'a', score: 'overlayBottom' }],
  });
  expect(refresh).toHaveBeenCalled();
});

it('общий вид восстанавливает приоритет каналов и хранит свой порядок', async () => {
  act(() => { tree = create(<LayoutEditor items={items} refresh={refresh} layout={{ preset: 'row', order: ['b', 'a'] }} />); });
  act(() => button('Общий вид организации').props.onClick());
  act(() => tree.root.findByProps({ 'aria-label': 'Выше · А' }).props.onClick());
  await act(async () => button('Применить для зрителей').props.onClick());
  expect(api.put).toHaveBeenCalledWith('/v1/org/overview-layout', { preset: 'row', order: ['a', 'b'] });
});
