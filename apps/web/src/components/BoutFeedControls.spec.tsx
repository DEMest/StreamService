import { environmentManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api } from '@/lib/api';
import { BoutFeedControls } from './BoutFeedControls';

jest.mock('@phosphor-icons/react', () => new Proxy({}, { get: () => 'svg' }));

const athletes = [
  { id: 'one', lastName: 'Иванов', firstName: 'Илья', school: 'Смена', birthYear: 2011 },
  { id: 'two', lastName: 'Иванов', firstName: 'Ян', school: 'Сибирь', birthYear: 2010 },
];
const onChange = jest.fn();
const blur = jest.fn();
let tree: ReactTestRenderer;
let client: QueryClient;

function suggestions() {
  return tree.root.findAllByProps({ 'aria-label': 'Подсказки по фамилии' })[0]?.findAllByType('button') ?? [];
}

function leaveForm() {
  act(() => tree.root.findByType('form').props.onBlur({
    currentTarget: { contains: () => false }, relatedTarget: null,
  }));
}

beforeEach(async () => {
  jest.useFakeTimers();
  environmentManager.setIsServer(() => false);
  Object.assign(globalThis, { window: globalThis });
  client = new QueryClient();
  jest.spyOn(api, 'get').mockResolvedValue(athletes);
  act(() => {
    tree = create(
      <QueryClientProvider client={client}>
        <BoutFeedControls eventUrl="/v1/public/events/cup" venues={[]} filters={{ venueNumber: '2' }}
          viewingResults={false} onChange={onChange} onShowResults={jest.fn()} />
      </QueryClientProvider>,
      { createNodeMock: ({ type }) => type === 'input' ? { blur } : null },
    );
  });
  act(() => tree.root.findByType('input').props.onChange({ currentTarget: { value: 'Иван' } }));
  await act(async () => { await jest.advanceTimersByTimeAsync(200); });
  await act(async () => { await jest.advanceTimersByTimeAsync(20); });
  expect(suggestions()).toHaveLength(2);
});

afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  environmentManager.setIsServer(() => true);
  jest.restoreAllMocks();
  jest.clearAllMocks();
  jest.useRealTimers();
});

it('в WebKit касание однофамильца сохраняет подсказку до click и выбирает конкретного спортсмена', () => {
  const preventDefault = jest.fn();
  act(() => suggestions()[1].props.onMouseDown?.({ button: 0, preventDefault }));
  // WebKit снимает фокус с поля до click, не передавая фокус кнопке.
  if (!preventDefault.mock.calls.length) leaveForm();
  act(() => suggestions()[1]?.props.onClick());
  expect(onChange).toHaveBeenCalledWith({ venueNumber: '2', q: 'Иванов', athleteId: 'two' }, true);
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(suggestions()).toHaveLength(0);
  expect(blur).toHaveBeenCalledTimes(1);
});

it('подтверждает выбор с клавиатуры без нажатия мыши', () => {
  act(() => suggestions()[0].props.onClick());
  expect(onChange).toHaveBeenCalledWith({ venueNumber: '2', q: 'Иванов', athleteId: 'one' }, true);
});

it('при уходе из формы закрывает список без выбора', () => {
  leaveForm();
  expect(suggestions()).toHaveLength(0);
  expect(onChange).not.toHaveBeenCalled();
});
