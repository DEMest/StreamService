import { create } from 'react-test-renderer';
import { DashboardLayout } from './DashboardLayout';

jest.mock('next/link', () => 'a');
jest.mock('./Header', () => ({ Header: 'header' }));
jest.mock('./Footer', () => ({ Footer: 'footer' }));

it('ведёт из турнира к его табло и обозначает текущий раздел', () => {
  const { root } = create(<DashboardLayout section="events" eventId="cup-2">Кубок</DashboardLayout>);
  expect(root.findByProps({ 'aria-current': 'page' }).props.href).toBe('/dashboard/events');
  expect(root.findByProps({ href: '/dashboard/scoreboard?eventId=cup-2' })).toBeDefined();
  expect(root.findByProps({ href: '/dashboard' })).toBeDefined();
});

it('не добавляет ссылки организатора на общий пульт секретаря', () => {
  expect(create(<DashboardLayout>Секретарь</DashboardLayout>).root.findAllByType('a')).toHaveLength(0);
});
