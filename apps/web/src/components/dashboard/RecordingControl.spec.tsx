import { act, create } from 'react-test-renderer';
import { RecordingControl } from './RecordingControl';

jest.mock('@phosphor-icons/react', () => ({ CaretDown: 'svg', Check: 'svg' }));

it('отличает включённую запись от идущей и не меняет режим при остановке', () => {
  const onPatch = jest.fn();
  const control = (isLive: boolean) => (
    <RecordingControl enabled isLive={isLive} mode="manual" pending={false} onPatch={onPatch} />
  );
  const view = create(control(false));
  const toggle = () => view.root.findByProps({ className: 'studio-record-toggle' });
  const status = () => view.root.findByProps({ role: 'status' });
  expect(status().children).toContain('Запись включена');
  expect(toggle().children).toContain('Выключить запись');
  expect(toggle().props['aria-pressed']).toBe(true);
  act(() => view.update(control(true)));
  expect(status().children).toContain('Идёт запись');
  expect(toggle().children).toContain('Остановить запись');
  expect(onPatch).not.toHaveBeenCalled();
  act(() => { void toggle().props.onClick(); });
  expect(onPatch).toHaveBeenCalledWith({ enabled: false });
  expect(onPatch).toHaveBeenCalledTimes(1);
  act(() => view.unmount());
});

it('запрашивает подтверждение на паузе и не отправляет повторный запрос во время сохранения', async () => {
  const confirm = jest.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  Object.assign(globalThis, { window: { confirm } });
  const onPatch = jest.fn();
  const control = (pending: boolean) => (
    <RecordingControl enabled isLive={false} paused mode="manual" pending={pending} onPatch={onPatch} />
  );
  const view = create(control(false));
  const toggle = () => view.root.findByProps({ className: 'studio-record-toggle' });
  try {
    expect(view.root.findByProps({ role: 'status' }).children).toContain('Запись на паузе');
    await act(async () => { await toggle().props.onClick(); });
    expect(onPatch).not.toHaveBeenCalled();
    await act(async () => { await toggle().props.onClick(); });
    expect(onPatch).toHaveBeenCalledWith({ enabled: false });
    act(() => view.update(control(true)));
    await act(async () => { await toggle().props.onClick(); });
    expect(onPatch).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(2);
  } finally {
    act(() => view.unmount());
    Reflect.deleteProperty(globalThis, 'window');
  }
});

it('блокирует второе нажатие до обновления pending из React Query', async () => {
  let finish!: () => void;
  const onPatch = jest.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const view = create(<RecordingControl enabled isLive mode="auto" pending={false} onPatch={onPatch} />);
  const click = view.root.findByProps({ className: 'studio-record-toggle' }).props.onClick;
  await act(async () => {
    const first = click();
    const second = click();
    expect(onPatch).toHaveBeenCalledTimes(1);
    finish();
    await Promise.all([first, second]);
  });
  act(() => view.unmount());
});
