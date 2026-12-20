import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { type Timing } from '@/lib/timing';
import { ExternalScoreboard, templateAllowed, templateFrame } from './ExternalScoreboard';

const point: Timing = {
  venueId: 'private-id', venueNumber: 1, boutId: 'bout', at: 1000, overlay: true, delayMs: 20000,
  redWarnings: 1, blueWarnings: 0, redScore: 4, blueScore: 2, redLastName: 'Кленов', blueLastName: 'Дубов',
  period: 1, clock: { remainingMs: 93000, mode: 'countdown', running: true },
};

it('отдаёт в шаблон только поля табло и часы на момент кадра', () => {
  const frame = templateFrame(point, 4000, 'Ковёр A', 'Кубок');
  expect(frame).toMatchObject({ type: 'liga-live:score', version: 1, venue: 'Ковёр A', caption: 'Кубок', clock: '01:30',
    red: { warnings: 1, score: 4, name: 'Кленов' }, blue: { score: 2, name: 'Дубов' } });
  for (const key of ['at', 'boutId', 'venueId', 'delayMs', 'remainingMs']) expect(frame).not.toHaveProperty(key);
});

it('принимает публичный шаблон без параметров или встроенный пример', () => {
  for (const url of ['https://score.example.org/league.html', '/overlays/score.html']) expect(templateAllowed(url)).toBe(true);
  for (const url of ['http://example.org/', 'javascript:alert(1)', '/admin', 'https://127.0.0.1/',
    'https://secret@example.org', 'https://a.internal', 'https://example.org/?token=x']) expect(templateAllowed(url)).toBe(false);
});

it('ждёт подтверждения текущего снимка от своего окна и восстанавливает табло при обрыве', () => {
  jest.useFakeTimers();
  const original = global.window;
  const events = new EventTarget();
  global.window = events as unknown as Window & typeof globalThis;
  const contentWindow = { postMessage: jest.fn() };
  let tree!: ReactTestRenderer;
  try {
    act(() => {
      tree = create(<ExternalScoreboard url="/overlays/score.html" frame={templateFrame(point, 4000, 'A', '')}>
        <strong>4 : 2</strong>
      </ExternalScoreboard>, { createNodeMock: () => ({ contentWindow }) });
    });
    const iframe = () => tree.root.findByType('iframe').props;
    const ack = (source: unknown, serial: number) => act(() => {
      events.dispatchEvent(Object.assign(new Event('message'), { source, data: { type: 'liga-live:rendered', serial } }));
    });
    const { serial } = contentWindow.postMessage.mock.calls.at(-1)![0];
    expect(iframe().sandbox).toBe('allow-scripts');
    ack({}, serial);
    ack(contentWindow, serial - 1);
    expect(iframe().style.visibility).toBe('hidden');
    ack(contentWindow, serial);
    expect(iframe().style.visibility).toBe('visible');
    act(() => jest.advanceTimersByTime(2700));
    expect(iframe().style.visibility).toBe('hidden');
    expect(tree.root.findByType('div').props.style.visibility).toBe('visible');
  } finally {
    act(() => tree?.unmount());
    global.window = original;
    jest.useRealTimers();
  }
});
