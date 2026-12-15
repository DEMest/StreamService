import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ArchiveFeed } from '@/app/archive/ArchiveFeed';
import { StreamsCatalog } from '@/app/streams/StreamsCatalog';
import OrganizationsPage from '@/app/organizations/page';

jest.mock('next/link', () => 'a');
jest.mock('framer-motion', () => ({ motion: new Proxy({}, { get: (_, tag) => tag }) }));
jest.mock('@phosphor-icons/react', () => new Proxy({}, { get: () => 'svg' }));
jest.mock('./Header', () => ({ Header: () => <header /> }));
jest.mock('./Footer', () => ({ Footer: () => <footer /> }));
jest.mock('./AdCatalogBanner', () => ({ AdCatalogBanner: () => null }));
jest.mock('./ServiceNotice', () => ({ ServiceNotice: () => null }));

it.each([<StreamsCatalog />, <OrganizationsPage />, <ArchiveFeed />])(
  'без сети и сохранённых карточек показывает ожидание подключения в %p', content => {
    const client = new QueryClient();
    let tree!: ReactTestRenderer;
    onlineManager.setOnline(false);
    try {
      act(() => { tree = create(<QueryClientProvider client={client}>{content}</QueryClientProvider>); });
      expect(tree.root.findByProps({ role: 'status' }).children).toContain('Ждём подключения к сети…');
    } finally {
      act(() => tree.unmount());
      client.clear();
      onlineManager.setOnline(true);
    }
  },
);

it.each([
  [StreamsCatalog, 'Сейчас нет активных трансляций', ['/watch/cup']],
  [OrganizationsPage, 'Организаций пока нет', ['/watch/cup', '/watch/club']],
] as const)('в каталоге %p показывает сбой, позволяет повторить и сохраняет карточки при сбое обновления',
  async (Catalog, empty, links) => {
    jest.useFakeTimers();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const get = jest.spyOn(api, 'get').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([
      { orgName: 'Кубок', orgSlug: 'cup', liveCount: 1, hasImage: false },
      { orgName: 'Клуб', orgSlug: 'club', liveCount: 0, hasImage: false },
    ]).mockRejectedValueOnce(new Error('offline'));
    let tree!: ReactTestRenderer;
    try {
      act(() => { tree = create(<QueryClientProvider client={client}><Catalog /></QueryClientProvider>); });
      const flush = () => act(async () => { await jest.advanceTimersByTimeAsync(5); });
      expect(tree.root.findByProps({ role: 'status' })).toBeDefined();
      await flush();
      expect(tree.root.findAllByProps({ children: empty })).toHaveLength(0);
      const retry = tree.root.findByProps({ role: 'alert' }).findByType('button');
      act(() => { retry.props.onClick(); });
      await flush();
      const cards = () => tree.root.findAllByType('a').map(link => link.props.href);
      expect(cards()).toEqual(links);
      await act(async () => { await client.invalidateQueries({ queryKey: ['catalog'] }); });
      await flush();
      expect(cards()).toEqual(links);
      expect(tree.root.findAllByProps({ role: 'alert' })).toHaveLength(0);
    } finally {
      act(() => tree.unmount());
      get.mockRestore();
      client.clear();
      jest.useRealTimers();
    }
  },
);
