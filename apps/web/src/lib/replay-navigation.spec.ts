import type { MouseEvent } from 'react';
import { rememberReplay, markReplayEntry, returnFromReplay } from './replay-navigation';

const live = 'https://test.local/events/cup/multiview';
const clip = 'https://test.local/events/cup?boutId=one&from=multiview';
function click(href: string, metaKey = false) {
  return { currentTarget: { href }, button: 0, metaKey, preventDefault: jest.fn() } as unknown as MouseEvent<HTMLAnchorElement>;
}

beforeEach(() => {
  const history = {
    state: { __NA: true },
    replaceState: (state: { __NA: boolean }) => { history.state = state; },
    back: jest.fn(),
  };
  Object.assign(globalThis, { window: { location: { href: live }, history } });
});
afterEach(() => { Reflect.deleteProperty(globalThis, 'window'); });

it('вернётся на исходную страницу без её дублирования, только для открытой отсюда схватки', () => {
  rememberReplay(click(clip));
  window.location.href = clip;
  markReplayEntry();
  expect(window.history.state.__NA).toBe(true);
  returnFromReplay(click(live, true));
  returnFromReplay(click(live + '-another'));
  expect(window.history.back).not.toHaveBeenCalled();
  const link = click(live);
  returnFromReplay(link);
  expect(link.preventDefault).toHaveBeenCalled();
  expect(window.history.back).toHaveBeenCalledTimes(1);
});

it('по прямой ссылке и в новой вкладке обычная ссылка на эфир остаётся рабочей', () => {
  rememberReplay(click(clip, true));
  window.location.href = clip;
  markReplayEntry();
  const link = click(live);
  returnFromReplay(link);
  expect(link.preventDefault).not.toHaveBeenCalled();
  expect(window.history.back).not.toHaveBeenCalled();
});
