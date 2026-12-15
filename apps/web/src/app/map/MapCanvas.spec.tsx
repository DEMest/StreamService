import { EventEmitter } from 'node:events';
import { tileLayer } from 'leaflet';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import StudioMap from '@/components/dashboard/tournament/StudioMap';
import MapCanvas from './MapCanvas';

const mockMap = Object.assign(new EventEmitter(), {
  attributionControl: { setPrefix: jest.fn() },
  setView() { return this; },
  fitBounds: jest.fn(), getZoom: () => 4, getCenter: jest.fn(() => ({ lat: 55, lng: 83 })),
  getBounds: () => ({ getWest: () => 82, getEast: () => 84, getSouth: () => 54, getNorth: () => 56 }),
  remove: jest.fn(),
});
jest.mock('leaflet', () => ({
  map: () => mockMap,
  tileLayer: jest.fn(() => ({ on() { return this; }, addTo: jest.fn() })),
}));
const mockQuery = jest.fn();
jest.mock('@tanstack/react-query', () => ({ useQuery: () => mockQuery() }));
jest.mock('./MapEventCard', () => ({ MapEventCard: 'section' }));
jest.mock('@phosphor-icons/react', () => ({ NavigationArrow: 'svg', ListBullets: 'svg' }));

const needsNavigator = typeof navigator === 'undefined';
beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockReturnValue({ isPending: true });
  if (needsNavigator) Object.assign(globalThis, { navigator: {} });
  Object.assign(globalThis, { ResizeObserver: class { observe() {} disconnect() {} } });
});
afterEach(() => {
  if (needsNavigator) Reflect.deleteProperty(globalThis, 'navigator');
  Reflect.deleteProperty(globalThis, 'ResizeObserver');
});

it.each([
  ['Турниры', <MapCanvas filters="" onSelect={jest.fn()} />],
  ['Студия', <StudioMap point={null} onPick={jest.fn()} />],
] as const)('%s показывает источник карты без префикса библиотеки', (_, element) => {
  let tree: ReactTestRenderer;
  act(() => { tree = create(element, { createNodeMock: () => ({}) }); });
  try {
    expect(mockMap.attributionControl.setPrefix).toHaveBeenCalledWith(false);
    expect(tileLayer).toHaveBeenCalledWith('https://tile.openstreetmap.org/{z}/{x}/{y}.png', expect.objectContaining({
      attribution: expect.stringContaining('https://www.openstreetmap.org/copyright'),
    }));
  } finally {
    act(() => tree.unmount());
  }
});

it('после ухода с карты отложенный moveend не читает центр удалённой карты', () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(<MapCanvas filters="" onSelect={jest.fn()} />, { createNodeMock: () => ({}) });
  });
  mockMap.getCenter.mockClear();
  act(() => { mockMap.emit('moveend'); });
  expect(mockMap.getCenter).toHaveBeenCalledTimes(1);
  act(() => tree.unmount());
  expect(mockMap.remove).toHaveBeenCalled();
  mockMap.emit('moveend');
  expect(mockMap.getCenter).toHaveBeenCalledTimes(1);
});

it('показывает в списке те же турниры и группы, что и на карте, сохраняя выбор на телефоне', () => {
  const onSelect = jest.fn();
  const point = { id: 'cup', title: 'Кубок Сибири', level: 'regional', status: 'live', lat: 55, lng: 82 };
  mockQuery.mockReturnValue({ data: { points: [point], clusters: [{ count: 3, lat: 52, lng: 85 }] } });
  let tree!: ReactTestRenderer;
  act(() => { tree = create(<MapCanvas filters="" onSelect={onSelect} />); });
  const list = () => tree.root.findByProps({ 'aria-label': 'Список турниров на карте' });
  const [event, group] = list().findAllByType('button');
  expect(event.findAllByType('span').some(span => span.children.includes('Кубок Сибири'))).toBe(true);
  expect(group.props['aria-label']).toBe('Приблизить группу турниров (3)');
  act(() => event.props.onClick());
  expect(onSelect).toHaveBeenCalledWith('cup');
  act(() => tree.update(<MapCanvas filters="" selected="cup" onSelect={onSelect} />));
  expect(list().findByProps({ 'aria-current': true })).toBeDefined();
  act(() => group.props.onClick());
  expect(onSelect).toHaveBeenLastCalledWith();
  act(() => tree.update(<MapCanvas filters="" phone onSelect={onSelect} />));
  expect(tree.root.findAllByProps({ 'aria-label': 'Список турниров на карте' })).toHaveLength(0);
  expect(tree.root.findByType('select').findAllByType('option')).toHaveLength(2);
  act(() => tree.unmount());
});
