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

it('предпросмотр показывает 16 каналов и даёт переставить соседние страницы без потери порядка', async () => {
  const sources = Array.from({ length: 17 }, (_, i) => ({ id: String(i + 1), name: 'Эфир ' + (i + 1), live: true }));
  act(() => { tree = create(<LayoutEditor items={sources} refresh={refresh} />); });
  act(() => button('Общий вид организации').props.onClick());
  const preview = () => tree.root.findAllByType('button').filter(b => b.props.draggable);
  expect(preview()).toHaveLength(16);
  expect(preview()[15].props['aria-label']).toBe('Позиция 16 · Эфир 16');
  act(() => preview()[15].props.onClick());
  act(() => tree.root.findByProps({ 'aria-label': 'Следующие камеры' }).props.onClick());
  expect(preview()).toHaveLength(1);
  expect(preview()[0].props['aria-label']).toBe('Позиция 17 · Эфир 17');
  act(() => preview()[0].props.onClick());
  await act(async () => button('Применить для зрителей').props.onClick());
  expect(api.put).toHaveBeenCalledWith('/v1/org/overview-layout', {
    preset: 'grid', order: [...sources.slice(0, 15).map(s => s.id), '17', '16'],
  });
});

it('в Студии четверти одного кадра остаются рядом, даже когда приоритеты ковров перемешаны', () => {
  const sources = [
    { ...items[0], streamId: 'quad', quad: 4 },
    { id: 'c', name: 'В', streamId: 'single' },
    { ...items[1], streamId: 'quad', quad: 1 },
  ];
  act(() => { tree = create(<LayoutEditor eventId="cup" items={sources} refresh={refresh} />); });
  act(() => button('Мультивью и табло').props.onClick());
  const position = (name: string) => tree.root.findByProps({ 'aria-label': name }).props.style;
  const first = position('Позиция 1 · А');
  const second = position('Позиция 2 · В');
  const third = position('Позиция 3 · Б');
  expect(parseFloat(first.width) * 2).toBeCloseTo(parseFloat(second.width));
  expect(parseFloat(first.left)).toBeGreaterThan(parseFloat(third.left));
  expect(parseFloat(first.top)).toBeGreaterThan(parseFloat(third.top));
});
