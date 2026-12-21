import { act, create } from 'react-test-renderer';
import { TournamentControls } from './TournamentControls';

jest.mock('next/link', () => 'a');
jest.mock('@phosphor-icons/react', () => ({ ArrowLeft: 'svg', MagnifyingGlass: 'svg', SlidersHorizontal: 'svg', X: 'svg' }));

it('отправляет вес и фамилию вместе только по кнопке «Показать»', () => {
  const onFilters = jest.fn();
  const tree = create(
    <TournamentControls ready mode="live" search="" filters={{}} onFilters={onFilters}
      onSearch={jest.fn()} onMode={jest.fn()} />,
  );
  act(() => tree.root.findByProps({ 'aria-controls': 'tournament-filters' }).props.onClick());
  function fill(name: string, value: string) {
    const label = tree.root.findAllByType('label').find(node => node.findAllByType('span')[0]?.children[0] === name);
    act(() => label!.findByType('input').props.onChange({ target: { value } }));
  }
  fill('Весовая категория', 'до 42 кг');
  fill('Фамилия спортсмена', ' Иванов ');
  expect(onFilters).not.toHaveBeenCalled();
  expect(tree.root.findByProps({ type: 'submit' }).children).toEqual(['Показать']);
  act(() => tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() }));
  expect(onFilters).toHaveBeenCalledTimes(1);
  expect(onFilters).toHaveBeenCalledWith({ weightClass: 'до 42 кг', lastName: 'Иванов' });
  expect(tree.root.findAllByType('form')).toHaveLength(0);
  tree.unmount();
});
