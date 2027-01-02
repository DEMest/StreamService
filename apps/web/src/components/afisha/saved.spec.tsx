import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Bookmark, SavedProvider } from './saved';

const get = jest.spyOn(api, 'get');
const put = jest.spyOn(api, 'put');
let client: QueryClient;
let tree: ReactTestRenderer;
beforeEach(() => {
  Object.assign(globalThis, { window: new EventTarget() });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity } } });
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  Reflect.deleteProperty(globalThis, 'window');
  get.mockReset();
  put.mockReset();
});
afterAll(() => { get.mockRestore(); put.mockRestore(); });

it('показывает закладку с другого устройства и удаляет её только у текущего зрителя', async () => {
  client.setQueryData(['me'], { account: { id: 'one' } });
  client.setQueryData(['event-favorites', 'one'], { viewer: 'one', items: [{ id: 'cup' }] });
  client.setQueryData(['event-favorites', 'two'], { viewer: 'two', items: [{ id: 'other' }] });
  put.mockResolvedValue({ viewer: 'one', items: [] });
  await act(async () => {
    tree = create(<QueryClientProvider client={client}><SavedProvider>
      <Bookmark id="e-cup" /><Bookmark id="e-other" />
    </SavedProvider></QueryClientProvider>);
  });
  const button = (n: number) => tree.root.findAllByType('button')[n];
  expect(button(0).props['aria-pressed']).toBe(true);
  await act(async () => { button(0).props.onClick(); });
  expect(put).toHaveBeenCalledWith('/v1/me/event-favorites', { viewer: 'one', add: [], remove: ['cup'] });
  await act(async () => {
    client.setQueryData(['me'], { account: { id: 'two' } });
    await new Promise(resolve => setTimeout(resolve, 10));
  });
  expect(button(0).props['aria-pressed']).toBe(false);
  expect(button(1).props['aria-pressed']).toBe(true);
});
