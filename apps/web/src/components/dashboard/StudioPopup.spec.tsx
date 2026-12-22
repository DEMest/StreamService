import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { StudioPopup } from './StudioPopup';

it('сохраняет меню при потере фокуса в Safari и закрывает при переходе наружу или по Escape', () => {
  const close = jest.fn();
  const events = new EventTarget();
  const focus = jest.fn();
  const trigger = { current: { focus, contains: () => false, getBoundingClientRect: () => ({ top: 640, bottom: 684 }) } };
  const panel = {
    contains: jest.fn().mockReturnValue(true), toggleAttribute: jest.fn(), scrollIntoView: jest.fn(), offsetHeight: 140,
  };
  Object.assign(globalThis, { document: Object.assign(events, { querySelector: () => null }), Node: EventTarget, innerHeight: 720 });
  let tree: ReactTestRenderer | undefined;
  try {
    act(() => {
      tree = create(<StudioPopup trigger={trigger as unknown as { current: HTMLButtonElement }} close={close}>
        <button>Переименовать</button>
      </StudioPopup>, { createNodeMock: () => panel });
    });
    expect(panel.toggleAttribute).toHaveBeenCalledWith('data-above', true);
    events.dispatchEvent(new Event('focusout'));
    events.dispatchEvent(new Event('pointerdown'));
    expect(close).not.toHaveBeenCalled();
    panel.contains.mockReturnValue(false);
    events.dispatchEvent(new Event('focusin'));
    events.dispatchEvent(new Event('pointerdown'));
    expect(close).toHaveBeenCalledTimes(2);
    expect(focus).not.toHaveBeenCalled();
    events.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
    expect(close).toHaveBeenCalledTimes(3);
    expect(focus).toHaveBeenCalledTimes(1);
    act(() => tree?.unmount());
    tree = undefined;
    events.dispatchEvent(new Event('pointerdown'));
    expect(close).toHaveBeenCalledTimes(3);
  } finally {
    act(() => tree?.unmount());
    for (const key of ['document', 'Node', 'innerHeight']) Reflect.deleteProperty(globalThis, key);
  }
});
