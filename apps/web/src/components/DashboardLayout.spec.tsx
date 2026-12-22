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
