import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import DashboardPage from './page';

jest.mock('@/components/DashboardLayout', () => ({ DashboardLayout: 'main' }));
jest.mock('@/components/dashboard/StorageCard', () => ({ StorageCard: 'section' }));
jest.mock('@/components/ImageCropModal', () => ({ ImageCropModal: 'section' }));
jest.mock('next/link', () => 'a');
jest.mock('@phosphor-icons/react', () => ({
  Gear: 'svg', Stack: 'svg', Plus: 'svg', ArrowRight: 'svg', DotsThreeVertical: 'svg',
  LockSimple: 'svg', VideoCamera: 'svg', Trash: 'svg', X: 'svg',
}));

it('фильтрует каналы по названию, адресу и эфиру, без ссылки для приватной трансляции', () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['org-profile'], { id: 'org', slug: 'arena', name: 'Зал' });
  client.setQueryData(['org-streams-list'], [
    { id: '1', name: 'Зал А', slug: 'alpha', isLive: true, isPublic: true },
    { id: '2', name: 'Зал Б', slug: 'beta', isLive: true, isPublic: false },
    { id: '3', name: 'Зал В', slug: 'gamma', isLive: false, isPublic: true },
  ]);
  let tree!: ReactTestRenderer;
  act(() => { tree = create(<QueryClientProvider client={client}><DashboardPage /></QueryClientProvider>); });
  const links = () => tree.root.findAllByType('a').map(link => link.props.href as string);
  const search = (value: string) => act(() => tree.root.findByProps({ type: 'search' }).props.onChange({ target: { value } }));
  try {
    expect(links().filter(href => href.startsWith('/watch/'))).toEqual(['/watch/arena/alpha']);
    search('  ЗАЛ Б ');
    expect(links().filter(href => href.startsWith('/dashboard/streams/'))).toEqual(['/dashboard/streams/2']);
    search('/gamma');
    expect(links()).toContain('/dashboard/streams/3');
    act(() => tree.root.findByProps({ 'aria-label': 'Только в эфире' }).props.onClick());
    expect(links()).not.toContain('/dashboard/streams/3');
    search('');
    expect(links().filter(href => href.startsWith('/dashboard/streams/'))).toHaveLength(2);
  } finally {
    act(() => tree.unmount());
    client.clear();
  }
});
