import { create } from 'react-test-renderer';
import { DashboardLayout } from './DashboardLayout';

jest.mock('next/link', () => 'a');
jest.mock('./Header', () => ({ Header: 'header' }));
jest.mock('./Footer', () => ({ Footer: 'footer' }));

it('показывает организатору каналы, турниры, доступы и справку', () => {
  const { root } = create(<DashboardLayout section="events">Кубок</DashboardLayout>);
  expect(root.findByProps({ 'aria-current': 'page' }).props.href).toBe('/dashboard/events');
  expect(root.findAllByType('a').map(link => link.props.href)).toEqual([
    '/dashboard', '/dashboard/events', '/dashboard/access', '/dashboard/help',
  ]);
});

it('не добавляет ссылки организатора на общий пульт секретаря', () => {
  expect(create(<DashboardLayout>Секретарь</DashboardLayout>).root.findAllByType('a')).toHaveLength(0);
});

it('показывает исполнителю только турниры', () => {
  const { root } = create(<DashboardLayout section="events" delegated>Кубок</DashboardLayout>);
  expect(root.findAllByType('a').map(link => link.props.href)).toEqual(['/dashboard/events']);
});

it('показывает исполнителю с правами на трансляции обе вкладки без управления доступами', () => {
  const { root } = create(<DashboardLayout section="channels" delegated hasDelegatedStreams>Эфир</DashboardLayout>);
  expect(root.findAllByType('a').map(link => link.props.href)).toEqual(['/dashboard/events', '/dashboard/channels']);
  expect(root.findByProps({ 'aria-current': 'page' }).props.href).toBe('/dashboard/channels');
});
