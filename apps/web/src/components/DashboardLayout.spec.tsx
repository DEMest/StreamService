import { act, create } from 'react-test-renderer';
import { DashboardLayout } from './DashboardLayout';
import { DockMotionProvider } from './afisha/useDockMotion';

let mockPath: string;
let mockMe: object | undefined;
jest.mock('next/link', () => 'a');
jest.mock('next/navigation', () => ({ usePathname: () => mockPath, useRouter: () => ({}) }));
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
jest.mock('@/hooks/useMe', () => ({ useMeQuery: () => ({ isSuccess: !!mockMe, data: mockMe }) }));
jest.mock('./Footer', () => ({ Footer: 'footer' }));

function render(path: string, me?: object) {
  mockPath = path;
  mockMe = me;
  const { root } = create(<DockMotionProvider><DashboardLayout>Студия</DashboardLayout></DockMotionProvider>);
  const tabs = root.findAllByProps({ className: 'af-dock' }).flatMap(dock => dock.findAllByType('a'));
  return { root, links: tabs.map(link => link.props.href), active: tabs.find(tab => tab.props['aria-current'])?.props.href };
}

it('у организатора одно меню с переходом от канала к списку и от пультов к турнирам', () => {
  const org = { role: 'org_admin', orgSlug: 'club' };
  const page = render('/dashboard/streams/b', org);
  expect(page.root.findAllByType('nav')).toHaveLength(1);
  expect(page.links).toEqual(['/dashboard', '/dashboard/events', '/dashboard/access', '/dashboard/help']);
  expect(page.active).toBe('/dashboard');
  expect(render('/dashboard/events/cup/secretary', org).active).toBe('/dashboard/events');
  expect(render('/dashboard/scoreboard', org).active).toBe('/dashboard/events');
  expect(render('/dashboard/access', org).active).toBe('/dashboard/access');
  expect(render('/dashboard/help', org).active).toBe('/dashboard/help');
});

it('на пульте назначенного секретаря нет ссылок организатора', () => {
  const path = '/dashboard/events/cup/secretary';
  const page = render(path, { role: 'account', account: {} });
  expect(page.links).toEqual([path, '/profile']);
  expect(page.active).toBe(path);
});

it.each([
  [true, false, '/dashboard/events', ['/dashboard/events', '/profile']],
  [false, true, '/dashboard/channels', ['/dashboard/channels', '/profile']],
  [true, true, '/dashboard/channels', ['/dashboard/events', '/dashboard/channels']],
] as const)('учитывает отдельно доступ к турнирам (%s) и трансляциям (%s)', (hasDelegatedEvents, hasDelegatedStreams, path, links) => {
  const page = render(path, { role: 'account', account: { hasDelegatedEvents, hasDelegatedStreams } });
  expect(page.links).toEqual(links);
  expect(page.active).toBe(path);
});

it('не раскрывает инструменты до проверки профиля', () => {
  expect(render('/dashboard').links).toEqual([]);
  expect(render('/dashboard/events', { role: 'account', account: { hasDelegatedEvents: true, needsConsent: true } }).links).toEqual([]);
  expect(render('/dashboard', { role: 'org_admin', account: { needsContextSelection: true } }).links).toEqual([]);
});

it('показывает в меню профиля страницу организации и доступные обложки', () => {
  const page = render('/dashboard', { role: 'org_admin', orgSlug: 'club' });
  const button = page.root.findByProps({ 'aria-label': 'Меню профиля' });
  act(() => button.props.onClick());
  const links = page.root.findByProps({ id: 'studio-account-menu' }).findAllByType('a').map(link => link.props.href);
  expect(links).toEqual(['/profile', '/watch/club', '/more?tab=covers', '/more']);
  act(() => button.props.onClick());
});

it('откладывает подсказку на день только у выбранной организации, доступ из меню остаётся', () => {
  const values = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: values.get.bind(values), setItem: values.set.bind(values) } });
  const org = (id: string, action = 'bind') => ({
    role: 'org_admin', orgId: id, organizationSecurity: { orgId: id, name: 'Школа', action },
  });
  const label = 'Аккаунт организации уязвим';
  const page = (me: object) => {
    mockMe = me;
    mockPath = '/dashboard';
    let view!: ReturnType<typeof create>;
    act(() => { view = create(<DockMotionProvider><DashboardLayout>Студия</DashboardLayout></DockMotionProvider>); });
    return view.root;
  };
  const notices = (root: ReturnType<typeof page>) => root.findAllByProps({ 'aria-label': label });
  jest.useFakeTimers();
  try {
    const first = page(org('one'));
    expect(notices(first)).toHaveLength(1);
    act(() => first.findAllByType('button').find(node => node.children.includes('Напомнить завтра'))!.props.onClick());
    expect(notices(first)).toHaveLength(0);
    act(() => first.findByProps({ 'aria-label': 'Меню профиля' }).props.onClick());
    expect(first.findAllByProps({ href: '/profile#organization-security' })).not.toHaveLength(0);
    expect(notices(page(org('one')))).toHaveLength(0);
    expect(notices(page(org('two')))).toHaveLength(1);
    expect(notices(page(org('two', 'protected')))).toHaveLength(0);
    expect(notices(page({ ...org('two'), role: 'account' }))).toHaveLength(0);
  } finally {
    Reflect.deleteProperty(globalThis, 'localStorage');
    jest.useRealTimers();
  }
});
