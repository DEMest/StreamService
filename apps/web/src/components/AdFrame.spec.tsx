import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { sendAdEvent } from '@/lib/ad-events';
import { AdBanner } from './AdBanner';
import { AdCatalogBanner } from './AdCatalogBanner';

jest.mock('@/lib/ad-events', () => ({ sendAdEvent: jest.fn() }));
jest.mock('@/hooks/useAdsGate', () => ({
  useAdsGate: () => ({
    isOrgOrSuperadmin: false,
    ads: [{
      id: 'one', title: 'Кубок', targetUrl: 'https://example.org/cup',
      watchImageUrl: '/watch.png', catalogImageUrl: '/catalog.png',
    }],
  }),
}));

describe.each(['catalog', 'watch'] as const)('реклама в %s', placement => {
  let tree: ReactTestRenderer;
  const click = (label: string) => {
    const button = tree.root.findAllByType('button').find(node =>
      node.props['aria-label'] === label || node.children.includes(label));
    act(() => button!.props.onClick({ stopPropagation: jest.fn() }));
  };

  beforeEach(() => {
    jest.useFakeTimers();
    act(() => {
      tree = create(placement === 'catalog' ? <AdCatalogBanner /> : <AdBanner isFullscreen={false} />);
    });
    act(() => jest.advanceTimersByTime(8000));
  });

  afterEach(() => {
    act(() => tree.unmount());
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('заменяет ссылку на опрос и учитывает только выбранную причину закрытия', () => {
    expect(tree.root.findByType('a').props.href).toBe('https://example.org/cup');
    click('Скрыть рекламу');
    expect(tree.root.findAllByType('a')).toHaveLength(0);
    click('Не по теме');
    act(() => jest.advanceTimersByTime(15000));
    expect(tree.toJSON()).toBeNull();
    expect(jest.mocked(sendAdEvent).mock.calls).toEqual([
      ['one', placement, 'impression', null],
      ['one', placement, 'dismiss_reason', 'Не по теме'],
    ]);
  });

  it('разрешает закрыть опрос без ответа', () => {
    click('Скрыть рекламу');
    click('Закрыть опрос');
    expect(tree.toJSON()).toBeNull();
    expect(sendAdEvent).toHaveBeenLastCalledWith('one', placement, 'dismiss_no_reason', null);
  });
});
