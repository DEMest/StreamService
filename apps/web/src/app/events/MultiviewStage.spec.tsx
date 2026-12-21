import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MultiviewRoute, MultiviewStage } from './MultiviewStage';

let mockPath: string;
jest.mock('next/navigation', () => ({
  usePathname: () => mockPath,
}));
jest.mock('next/dynamic', () => jest.fn(() => 'video'));
const mockPlayer = jest.fn();
jest.mock('@/components/TournamentMultiview', () => mockPlayer());

let tree: ReactTestRenderer;
function navigate(path: string, phone = true) {
  mockPath = path;
  act(() => tree.update(<MultiviewStage>
    {path.endsWith('/multiview') ? <MultiviewRoute eventId={path.split('/')[2]} phone={phone} /> : null}
  </MultiviewStage>));
  return tree.root.findAllByType('video')[0]?.props;
}
beforeEach(() => {
  mockPath = '/events';
  act(() => { tree = create(<MultiviewStage>{null}</MultiviewStage>); });
});
afterEach(() => act(() => tree.unmount()));

it('после двух отказов модуля даёт выйти к схваткам и не закрывает ленту ошибкой мини-плеера', async () => {
  jest.useFakeTimers();
  mockPlayer.mockImplementation(() => { throw Object.assign(new Error(), { name: 'ChunkLoadError' }); });
  try {
    const load = jest.requireMock('next/dynamic').mock.calls[0][0];
    const result = load();
    await jest.advanceTimersByTimeAsync(500);
    expect(mockPlayer).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(500);
    const Fallback = await result;
    expect(mockPlayer).toHaveBeenCalledTimes(2);
    act(() => tree.update(<Fallback eventId="cup" />));
    expect(tree.root.findByType('a').props.href).toBe('/events/cup?feed=1');
    expect(tree.root.findByType('button').children).toContain('Обновить страницу');
    act(() => tree.update(<Fallback eventId="cup" mini="bouts" />));
    expect(tree.toJSON()).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

it('открывает видео только из мультивью, запоминает его до закрытия или ухода из ленты', () => {
  expect(navigate('/events/cup')).toBeUndefined();
  expect(navigate('/events/cup/multiview')).toMatchObject({ eventId: 'cup', mini: undefined });
  expect(navigate('/events/cup')?.mini).toBe('bouts');
  expect(navigate('/')?.mini).toBe('posters');
  const mini = navigate('/events');
  expect(mini?.mini).toBe('posters');
  act(() => mini.onClose());
  expect(navigate('/events')).toBeUndefined();
  navigate('/events/cup/multiview');
  expect(navigate('/events/other')).toBeUndefined();
  expect(navigate('/events')).toBeUndefined();
});

it('оставляет обычный переход на десктопе', () => {
  expect(navigate('/events/cup/multiview', false)?.eventId).toBe('cup');
  expect(navigate('/events', false)).toBeUndefined();
});

it('пока профиль открыт над карточкой, сохраняет тот же мини-плеер без звука', () => {
  navigate('/events/cup/multiview');
  navigate('/events/cup');
  expect(navigate('/events/cup/athletes/one')?.mini).toBe('bouts');
  expect(navigate('/events/cup')?.eventId).toBe('cup');
  expect(navigate('/events/other/athletes/two')).toBeUndefined();
});
