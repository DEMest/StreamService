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
jest.mock('@tanstack/react-query', () => ({ useQuery: () => ({ isPending: true }) }));
jest.mock('@phosphor-icons/react', () => ({ NavigationArrow: 'svg', ListBullets: 'svg' }));

const needsNavigator = typeof navigator === 'undefined';
beforeEach(() => {
  jest.clearAllMocks();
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
