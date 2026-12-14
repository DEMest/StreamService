import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { EventDetailsForm } from './EventDetailsForm';

const event = {
  id: 'cup', title: 'Кубок', startsOn: '2026-12-19', endsOn: '2026-12-20', sport: 'Борьба',
  level: 'local', timeZone: 'Asia/Omsk', city: 'Омск', address: null, lat: null, lng: null,
  regionCode: null, posterUrl: null, partner: null, publishedAt: null, startedAt: null, endedAt: null,
  venues: [], bouts: [],
};

it('первичная разметка не зависит от списка часовых поясов сервера', () => {
  const zones = jest.spyOn(Intl, 'supportedValuesOf').mockReturnValue(['Asia/Novosibirsk']);
  try {
    const html = renderToStaticMarkup(<EventDetailsForm save={jest.fn()} />);
    expect(html).not.toContain('Asia/Novosibirsk');
    expect(zones).not.toHaveBeenCalled();
  } finally {
    zones.mockRestore();
  }
});

it.each([
  ['нового турнира', undefined, Intl.DateTimeFormat().resolvedOptions().timeZone],
  ['сохранённого турнира', event, event.timeZone],
] as const)('после открытия формы %s выбирает нужный пояс и допускает ручную правку', (_, tournament, expected) => {
  let tree!: ReactTestRenderer;
  act(() => { tree = create(<EventDetailsForm event={tournament} save={jest.fn()} />); });
  try {
    const field = tree.root.findByProps({ name: 'timeZone' });
    expect(field.props.value).toBe(expected);
    expect(tree.root.findByType('datalist').findAllByType('option').length).toBeGreaterThan(0);
    act(() => field.props.onChange({ target: { value: 'Asia/Irkutsk' } }));
    expect(field.props.value).toBe('Asia/Irkutsk');
  } finally {
    act(() => tree.unmount());
  }
});
