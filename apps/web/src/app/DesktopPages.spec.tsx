import { create } from 'react-test-renderer';
import { Landing, HomeOverview, StreamsCatalog } from './DesktopPages';
import SearchPage from './search/page';

jest.mock('next/dynamic', () => (_: unknown, options?: { loading?: () => React.ReactNode }) =>
  () => options?.loading?.() ?? null);
jest.mock('@/components/Header', () => ({ Header: () => <header /> }));
jest.mock('@/lib/phone-request', () => ({ isPhoneRequest: () => false }));
jest.mock('@/components/SearchView', () => ({ SearchView: () => null }));

it.each([
  ['Главная', () => create(<Landing>{null}</Landing>)],
  ['Трансляции', () => create(<StreamsCatalog />)],
  ['Поиск', () => create(SearchPage().props.fallback)],
])('%s сохраняет шапку и обозначает загрузку до появления кода страницы', (_, render) => {
  const view = render();
  expect(view.root.findAllByType('header')).toHaveLength(1);
  // При смене скелетона на данные заголовок появляется только один раз.
  expect(view.root.findAllByType('h1')).toHaveLength(0);
  expect(view.root.findByType('main').findAllByProps({ role: 'status' })).toHaveLength(1);
  view.unmount();
});

it('вложенная загрузка обзора не добавляет вторую шапку или область main', () => {
  const view = create(<HomeOverview fetchedAt={0} events={{}} />);
  expect(view.root.findAllByType('header')).toHaveLength(0);
  expect(view.root.findAllByType('main')).toHaveLength(0);
  expect(view.root.findAllByProps({ role: 'status' })).toHaveLength(1);
  view.unmount();
});
