import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ArchiveFeed } from '@/app/archive/ArchiveFeed';
import { StreamsCatalog } from '@/app/streams/StreamsCatalog';
import OrganizationsPage from '@/app/organizations/page';

let mockDesktop = true;
let mockPhone = false;
jest.mock('@/lib/phone-request', () => ({ isPhoneRequest: () => mockPhone }));
jest.mock('./catalog/useCatalog', () => ({ useCatalogDesktop: (phone: boolean) => mockDesktop && !phone }));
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

it('находит запись по организации, открывает прежний URL и сбрасывает пустую выдачу', () => {
  const client = new QueryClient();
  const first = {
    id: 'one', title: 'Финал', startedAt: '2026-03-04T10:00:00Z', endedAt: null, description: null,
    orgSlug: 'club', orgName: 'Клуб «Сокол»', streamSlug: 'mat', streamName: 'Ковёр', hasPreview: true,
    recording: { id: 'r1', status: 'ready', duration: 3680, fileSize: null },
  };
  const second = { ...first, id: 'two', orgSlug: 'cup', orgName: 'Кубок', streamSlug: '' };
  let tree!: ReactTestRenderer;
  try {
    act(() => { tree = create(<QueryClientProvider client={client}>
      <ArchiveFeed initialItems={[first, second]} />
    </QueryClientProvider>); });
    const search = (value: string) => act(() => tree.root.findByProps({ type: 'search' }).props.onChange({ target: { value } }));
    const links = () => tree.root.findAllByType('a').map(link => link.props.href);
    search('  СОКОЛ  ');
    expect(links()).toEqual(['/watch/club/mat/archive?broadcast=one']);
    const preview = tree.root.findByType('img');
    expect(preview.props.src).toContain('/orgs/club/streams/mat/broadcasts/one/preview');
    act(() => preview.props.onError());
    expect(tree.root.findAllByType('img')).toHaveLength(0);
    expect(links()).toHaveLength(1);
    search('Ничего похожего');
    expect(links()).toHaveLength(0);
    act(() => tree.root.findByProps({ role: 'status' }).findByType('button').props.onClick());
    expect(links()).toEqual(['/watch/club/mat/archive?broadcast=one', '/watch/cup/archive?broadcast=two']);
  } finally {
    act(() => tree.unmount());
    client.clear();
  }
});

it('при отсутствии эфиров на десктопе даёт готовую запись из архива без признака прямого эфира', () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['catalog'], [{ orgSlug: 'cup', orgName: 'Кубок', liveCount: 0, hasImage: false }]);
  const item = { orgSlug: 'cup', orgName: 'Кубок', streamSlug: 'mat', title: 'Финал', hasPreview: true };
  client.setQueryData(['global-archive'], [
    { ...item, id: 'later', recording: { status: 'processing' } },
    { ...item, id: 'final', recording: { status: 'ready' } },
  ]);
  let tree!: ReactTestRenderer;
  try {
    act(() => { tree = create(<QueryClientProvider client={client}><StreamsCatalog /></QueryClientProvider>); });
    expect(tree.root.findByProps({ children: 'Сейчас нет активных трансляций' })).toBeDefined();
    expect(tree.root.findByProps({ href: '/watch/cup/mat/archive?broadcast=final' })).toBeDefined();
    expect(tree.root.findAllByProps({ 'data-status': 'broadcasting' })).toHaveLength(0);
    expect(tree.root.findAllByProps({ href: '/watch/cup' })).toHaveLength(0);
    mockDesktop = false;
    act(() => tree.update(<QueryClientProvider client={client}><StreamsCatalog /></QueryClientProvider>));
    expect(tree.root.findAllByType('a').map(link => link.props.href)).toEqual(['/archive']);
  } finally {
    mockDesktop = true;
    act(() => tree.unmount());
    client.clear();
  }
});

it('в общем архиве не выдаёт сбой обработки за продолжающуюся подготовку', () => {
  const client = new QueryClient();
  const item = {
    id: 'one', title: 'Финал', startedAt: '2026-03-04T10:00:00Z', endedAt: null, description: null,
    orgSlug: 'club', orgName: 'Клуб', streamSlug: 'mat', streamName: 'Ковёр', hasPreview: false,
    recording: { id: 'recording', status: 'failed', duration: null, fileSize: null },
  };
  let tree!: ReactTestRenderer;
  try {
    act(() => { tree = create(<QueryClientProvider client={client}>
      <ArchiveFeed initialItems={[item]} />
    </QueryClientProvider>); });
    expect(tree.root.findByProps({ className: 'catalog-stamp' }).children).toContain('Запись недоступна');
    expect(tree.root.findAllByProps({ className: 'catalog-play' })).toHaveLength(0);
    expect(JSON.stringify(tree.toJSON())).not.toContain('Подготовка');
  } finally {
    act(() => tree.unmount());
    client.clear();
  }
});

it('для телефона выбирает узкую разметку организаций до измерения окна', () => {
  const client = new QueryClient();
  let tree!: ReactTestRenderer;
  mockPhone = true;
  try {
    act(() => { tree = create(<QueryClientProvider client={client}><OrganizationsPage /></QueryClientProvider>); });
    expect(tree.root.findByType('main').props.className).not.toContain('liga-catalog');
  } finally {
    mockPhone = false;
    act(() => tree.unmount());
    client.clear();
  }
});
