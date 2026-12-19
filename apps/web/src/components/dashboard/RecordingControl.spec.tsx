import { act, create } from 'react-test-renderer';
import { RecordingControl } from './RecordingControl';

jest.mock('@phosphor-icons/react', () => ({ CaretDown: 'svg', Check: 'svg' }));

it('отличает включённую запись от идущей и не меняет режим при остановке', () => {
  const onPatch = jest.fn();
  const control = (isLive: boolean) => (
    <RecordingControl enabled isLive={isLive} mode="manual" pending={false} onPatch={onPatch} />
  );
  const view = create(control(false));
  const toggle = () => view.root.findAllByType('button')[0];
  expect(toggle().children).toContain('Запись вкл.');
  expect(toggle().props['aria-pressed']).toBe(true);
  act(() => view.update(control(true)));
  expect(toggle().children).toContain('Идёт запись');
  expect(onPatch).not.toHaveBeenCalled();
  act(() => toggle().props.onClick());
  expect(onPatch).toHaveBeenCalledWith({ enabled: false });
  expect(onPatch).toHaveBeenCalledTimes(1);
  act(() => view.unmount());
});
