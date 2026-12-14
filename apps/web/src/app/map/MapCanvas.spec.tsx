import { EventEmitter } from 'node:events';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import MapCanvas from './MapCanvas';

const mockMap = Object.assign(new EventEmitter(), {
  fitBounds: jest.fn(), getZoom: () => 4, getCenter: jest.fn(() => ({ lat: 55, lng: 83 })),
  getBounds: () => ({ getWest: () => 82, getEast: () => 84, getSouth: () => 54, getNorth: () => 56 }),
  remove: jest.fn(),
});
jest.mock('leaflet', () => ({
  map: () => mockMap,
  tileLayer: () => ({ on() { return this; }, addTo: jest.fn() }),
}));
jest.mock('@tanstack/react-query', () => ({ useQuery: () => ({ isPending: true }) }));
jest.mock('@phosphor-icons/react', () => ({ NavigationArrow: 'svg', ListBullets: 'svg' }));

it('после ухода с карты отложенный moveend не читает центр удалённой карты', () => {
  const needsNavigator = typeof navigator === 'undefined';
  if (needsNavigator) Object.assign(globalThis, { navigator: {} });
  Object.assign(globalThis, { ResizeObserver: class { observe() {} disconnect() {} } });
  let tree: ReactTestRenderer;
  try {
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
  } finally {
    if (needsNavigator) Reflect.deleteProperty(globalThis, 'navigator');
    Reflect.deleteProperty(globalThis, 'ResizeObserver');
  }
});
