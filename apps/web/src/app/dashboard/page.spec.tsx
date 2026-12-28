import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/lib/api';
import DashboardPage from './page';

jest.mock('@/components/Header', () => ({ Header: 'header' }));
jest.mock('@/components/Footer', () => ({ Footer: 'footer' }));
jest.mock('@/components/dashboard/StorageCard', () => ({ StorageCard: 'section' }));
jest.mock('@/components/ImageCropModal', () => ({ ImageCropModal: 'section' }));
jest.mock('next/link', () => 'a');
jest.mock('@phosphor-icons/react', () => ({
  Gear: 'svg', HardDrives: 'svg', MagnifyingGlass: 'svg', Stack: 'svg', Plus: 'svg', ArrowRight: 'svg', DotsThreeVertical: 'svg',
  LockSimple: 'svg', VideoCamera: 'svg', Trash: 'svg', X: 'svg', PencilSimple: 'svg', Warning: 'svg',
}));

it('показывает пробную оплату только для тестовой организации и проверяет результат до подключения', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const org = { id: 'org', slug: 'arena', name: 'Зал' };
  client.setQueryData(['org-profile'], org);
  client.setQueryData(['org-streams-list'], []);
  const post = jest.spyOn(api, 'post');
  const assign = jest.fn();
  Object.assign(globalThis, { window: { location: { assign, hash: '' } } });
  const state = {
    amountRub: 10, secretaryDays: 30, assistantConfigured: false,
    products: [{ product: 'assistant', status: 'succeeded' }, { product: 'secretary', status: 'pending' }],
  };
  const path = '/v1/org/test-payments';
  let tree!: ReactTestRenderer;
  const text = () => JSON.stringify(tree.toJSON());
  const advance = async () => act(async () => { await jest.advanceTimersByTimeAsync(50); });
  jest.useFakeTimers();
  try {
    act(() => { tree = create(<QueryClientProvider client={client}><DashboardPage /></QueryClientProvider>,
      { createNodeMock: () => ({}) }); });
    expect(text()).not.toContain('ЮKassa');
    expect(post).not.toHaveBeenCalled();
    post.mockResolvedValueOnce(state);
    act(() => { client.setQueryData(['org-profile'], { ...org, testPaymentsEnabled: true }); });
    await advance();
    expect(text()).toContain('ЮKassa');
    expect(text()).toContain('Проверяем подключения');
    await advance();
    expect(text()).toContain('Модель не настроена');
    expect(post.mock.calls[0][0]).toBe(path + '/check');
    const url = 'https://yoomoney.ru/checkout/payments/test';
    post.mockResolvedValueOnce({ confirmationUrl: url });
    act(() => tree.root.findByProps({ children: 'Продолжить оплату' }).props.onClick());
    await advance();
    expect(post).toHaveBeenLastCalledWith(path, { product: 'secretary', expectedOrgId: org.id });
    expect(assign).toHaveBeenCalledWith(url);
    expect(text()).not.toContain('Включить профиль');
    post.mockResolvedValueOnce({ ...state, products: [
      { product: 'secretary', status: 'succeeded', validUntil: '2027-01-21T00:00:00Z' },
    ] });
    act(() => tree.root.findByProps({ children: 'Проверить оплату' }).props.onClick());
    await advance();
    expect(text()).toContain('Включить профиль');
    expect(text()).toContain('20.01.2027');
  } finally {
    act(() => tree.unmount());
    client.clear();
    post.mockRestore();
    Reflect.deleteProperty(globalThis, 'window');
    jest.useRealTimers();
  }
});

it('приостановленная загрузка каналов сообщает об ожидании сети', () => {
  const client = new QueryClient();
  let tree: ReactTestRenderer | undefined;
  onlineManager.setOnline(false);
  try {
    act(() => { tree = create(<QueryClientProvider client={client}><DashboardPage /></QueryClientProvider>); });
    const text = JSON.stringify(tree!.toJSON());
    expect(text).toContain('Ждём подключения к сети');
    expect(text).not.toContain('Загружаем каналы');
    expect(text).not.toContain('Стримы не настроены');
  } finally {
    act(() => tree?.unmount());
    client.clear();
    onlineManager.setOnline(true);
  }
});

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

it('даёт старому каналу без названия и slug понятное меню и сохраняет ссылку на эфир организации', () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['org-profile'], { id: 'org', slug: 'arena', name: 'Зал' });
  client.setQueryData(['org-streams-list'], [
    { id: 'old', name: '', slug: '', isLive: true, isPublic: true },
  ]);
  let tree!: ReactTestRenderer;
  act(() => { tree = create(<QueryClientProvider client={client}><DashboardPage /></QueryClientProvider>); });
  try {
    expect(tree.root.findByProps({ 'aria-label': 'Меню канала · Основной поток' }).props['aria-expanded']).toBe(false);
    expect(tree.root.findByProps({ 'aria-label': 'Открыть · Основной поток' }).props.href).toBe('/dashboard/streams/old');
    expect(tree.root.findByProps({ 'aria-label': 'Смотреть эфир · Основной поток' }).props.href).toBe('/watch/arena');
    act(() => tree.root.findByProps({ type: 'search' }).props.onChange({ target: { value: 'основной' } }));
    expect(tree.root.findByProps({ href: '/dashboard/streams/old' })).toBeDefined();
  } finally {
    act(() => tree.unmount());
    client.clear();
  }
});

it('различает запись, паузу и отсутствие сигнала, блокирует удаление при возобновлении эфира', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['org-profile'], { id: 'org', slug: 'arena', name: 'Зал' });
  const channels = [
    { id: '1', name: 'Ковёр 1', slug: 'one', isLive: true, recordingEnabled: true },
    { id: '2', name: 'Ковёр 2', slug: 'two', isLive: false, recordingEnabled: true,
      recordingMode: 'manual', currentBroadcastId: 'session' },
    { id: '3', name: 'Ковёр 3', slug: 'three', isLive: false, recordingEnabled: true, recordingMode: 'manual' },
  ];
  client.setQueryData(['org-streams-list'], channels);
  let tree!: ReactTestRenderer;
  const open = (number: number) => act(() => {
    tree.root.findByProps({ 'aria-label': 'Меню канала · Ковёр ' + number }).props.onClick({
      currentTarget: { focus: jest.fn() },
    });
  });
  const remove = () => tree.root.findAllByType('button').find(button =>
    button.children.some(label => typeof label === 'string' && label.trim() === 'Удалить'))!;
  try {
    act(() => { tree = create(<QueryClientProvider client={client}><DashboardPage /></QueryClientProvider>); });
    expect(tree.root.findByProps({ 'data-recording': 'active' }).children).toContain('Идёт запись');
    expect(tree.root.findByProps({ 'data-recording': 'paused' }).children).toContain('Запись на паузе');
    expect(JSON.stringify(tree.toJSON())).toContain('Запись включена');
    open(1);
    expect(remove().props.disabled).toBe(true);
    open(2);
    expect(remove().props.disabled).toBe(true);
    open(3);
    expect(remove().props.disabled).toBe(false);
    act(() => remove().props.onClick());
    expect(tree.root.findByType('dialog').props['aria-label']).toBe('Удалить канал?');
    await act(async () => {
      client.setQueryData(['org-streams-list'], channels.map(item => ({ ...item, isLive: true })));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(remove().props.disabled).toBe(true);
  } finally {
    act(() => tree.unmount());
    client.clear();
  }
});

it('не отправляет пустой, числовой, слишком длинный и занятый адрес', () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['org-profile'], { id: 'org', slug: 'arena', name: 'Зал' });
  client.setQueryData(['org-streams-list'], [{ id: '1', name: 'Зал А', slug: 'mat-1' }]);
  let tree!: ReactTestRenderer;
  try {
    act(() => { tree = create(<QueryClientProvider client={client}><DashboardPage /></QueryClientProvider>); });
    act(() => tree.root.findAllByType('button').find(button => button.children.includes('Новый канал'))!.props.onClick());
    const change = (value: string) => {
      act(() => tree.root.findByProps({ id: 'stream-slug' }).props.onChange({ target: { value } }));
      return tree.root.findByProps({ type: 'submit' }).props.disabled;
    };
    for (const address of ['', '001', '1-2', 'mat--2', 'a'.repeat(33), ' MAT-1 ']) expect(change(address)).toBe(true);
    expect(change('mat-2')).toBe(false);
  } finally {
    act(() => tree.unmount());
    client.clear();
  }
});
