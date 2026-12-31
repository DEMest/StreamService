import { EventEmitter } from 'node:events';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { io } from 'socket.io-client';
import { Chat } from './Chat';
import { NicknameModal } from './NicknameModal';

jest.mock('socket.io-client', () => ({ io: jest.fn() }));
jest.mock('@phosphor-icons/react', () => ({
  ChatCircle: 'svg', PaperPlaneRight: 'svg', Lock: 'svg', X: 'svg',
}));

// Сервер присылает историю без streamId, иногда уже после перехода на другой ковёр.
class ChatSocket extends EventEmitter {
  connected = false;
  emit = jest.fn(() => true);
  connect = jest.fn(() => {
    this.connected = true;
    super.emit('connect');
  });
  disconnect = jest.fn(() => {
    this.connected = false;
    super.emit('disconnect');
  });
  receive(event: string, data?: unknown) {
    act(() => { super.emit(event, data); });
  }
}

let tree: ReactTestRenderer;
let sockets: ChatSocket[];
let list: { scrollTop: number; scrollHeight: number };
const first = { orgSlug: 'cup', streamSlug: 'a', authorName: 'Автор' };
const message = { id: '1', nickname: 'Гость', content: 'Ковёр А', createdAt: new Date().toISOString() };
const input = () => tree.root.findByType('input').props;
function submit() {
  act(() => { tree.root.findByType('form').props.onSubmit({ preventDefault() {} }); });
}

beforeEach(() => {
  sockets = [];
  (io as jest.Mock).mockImplementation((_: string, options) => {
    const socket = new ChatSocket();
    sockets.push(socket);
    if (options.autoConnect !== false) socket.connect();
    return socket;
  });
  list = { scrollTop: 0, scrollHeight: 0 };
  act(() => {
    tree = create(<Chat {...first} />, {
      createNodeMock: ({ props }) => props.className?.includes('chat-messages') ? list : null,
    });
  });
});

afterEach(() => {
  act(() => tree.unmount());
  Reflect.deleteProperty(globalThis, 'localStorage');
});

it('при получении истории и нового сообщения прокручивает только список чата', () => {
  list.scrollHeight = 570;
  sockets[0].receive('history', [message]);
  expect(list.scrollTop).toBe(570);
  list.scrollHeight = 625;
  sockets[0].receive('message', { ...message, id: '2' });
  expect(list.scrollTop).toBe(625);
});

it('передаёт турнир при входе и изолирует черновик при смене турнира на том же канале', () => {
  act(() => { tree.update(<Chat {...first} eventId="cup-1" />); });
  const socket = sockets[1];
  expect(socket.emit).toHaveBeenCalledWith('join', expect.objectContaining({ eventId: 'cup-1', streamSlug: 'a' }));
  socket.receive('history', [message]);
  act(() => { input().onChange({ target: { value: 'Старый черновик' } }); });
  act(() => { tree.update(<Chat {...first} eventId="cup-2" />); });
  expect(socket.disconnect).toHaveBeenCalled();
  expect(input().value).toBe('');
  expect(JSON.stringify(tree.toJSON())).not.toContain('Ковёр А');
});

it('при смене ковра сразу убирает историю и черновик, не принимает запоздалые ответы', () => {
  const [a] = sockets;
  a.receive('history', [message]);
  act(() => { input().onChange({ target: { value: 'Старый черновик' } }); });
  act(() => { tree.update(<Chat {...first} streamSlug="b" />); });
  expect(input().value).toBe('');
  expect(JSON.stringify(tree.toJSON())).not.toContain('Ковёр А');
  expect(a.disconnect).toHaveBeenCalledTimes(1);
  const b = sockets[1];
  b.receive('history', []);
  a.receive('history', [message]);
  a.receive('message', message);
  expect(JSON.stringify(tree.toJSON())).not.toContain('Ковёр А');
  act(() => tree.unmount());
  expect(b.disconnect).toHaveBeenCalledTimes(1);
});

it('отправляет только после истории текущего join, в том числе при переподключении', () => {
  const [socket] = sockets;
  expect(socket.emit).toHaveBeenCalledWith('join', { orgSlug: 'cup', streamSlug: 'a' });
  expect(tree.root.findByType('button').props.disabled).toBe(true);
  act(() => { input().onChange({ target: { value: 'Привет' } }); });
  submit();
  expect(socket.emit).toHaveBeenCalledTimes(1);
  socket.receive('history', []);
  act(() => { socket.disconnect(); socket.connect(); });
  submit();
  expect(socket.emit).toHaveBeenCalledTimes(2);
  expect(socket.emit).toHaveBeenLastCalledWith('join', expect.objectContaining({ streamSlug: 'a' }));
  socket.receive('history', []);
  submit();
  expect(socket.emit).toHaveBeenLastCalledWith('message', expect.objectContaining({ content: 'Привет' }));
  expect(input().value).toBe('');
});

it('проверяет приватную ссылку заново при смене доступа и обновляет обработчики watch без переподключения', () => {
  const onAccessChanged = jest.fn();
  const onViewersChange = jest.fn();
  act(() => { tree.update(<Chat {...first} previewKey="private" />); });
  const socket = sockets[1];
  expect(socket.emit).toHaveBeenCalledWith('join', { orgSlug: 'cup', streamSlug: 'a', key: 'private' });
  act(() => {
    tree.update(<Chat {...first} previewKey="private" onViewersChange={onViewersChange} onAccessChanged={onAccessChanged} />);
  });
  socket.receive('viewers', 3);
  expect(onViewersChange).toHaveBeenCalledWith(3);
  socket.receive('history', [message]);
  socket.receive('access_changed');
  expect(onAccessChanged).toHaveBeenCalledTimes(1);
  expect(socket.disconnect).toHaveBeenCalledTimes(1);
  socket.receive('history', [message]);
  expect(JSON.stringify(tree.toJSON())).not.toContain('Ковёр А');
  const retry = sockets[2];
  expect(retry.emit).toHaveBeenCalledWith('join', expect.objectContaining({ key: 'private' }));
  retry.receive('error', { message: 'Stream not found' });
  expect(tree.root.findByType('button').props.disabled).toBe(true);
});

it('позволяет ввести ник отдельно от сообщения и вернуться к черновику без отправки', () => {
  act(() => tree.update(<Chat orgSlug="cup" streamSlug="guest" />));
  const socket = sockets[1];
  socket.receive('history', []);
  act(() => input().onChange({ target: { value: 'Черновик' } }));
  submit();
  const nickname = tree.root.findByProps({ 'aria-label': 'Ваш никнейм' });
  act(() => nickname.props.onChange({ target: { value: 'Анна' } }));
  expect(nickname.props.value).toBe('Анна');
  expect(tree.root.findByProps({ 'aria-label': 'Сообщение в чат' }).props.value).toBe('Черновик');
  act(() => tree.root.findByProps({ 'aria-label': 'Закрыть' }).props.onClick());
  expect(input().value).toBe('Черновик');
  expect(socket.emit).toHaveBeenCalledTimes(1);
});

it('не ставит анонимное сообщение в очередь при обрыве связи в окне никнейма', () => {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: { getItem: () => null, setItem: jest.fn() },
  });
  act(() => { tree.update(<Chat orgSlug="cup" streamSlug="b" />); });
  const socket = sockets[1];
  socket.receive('history', []);
  act(() => { input().onChange({ target: { value: 'Черновик' } }); });
  submit();
  act(() => { socket.disconnect(); });
  act(() => { tree.root.findByType(NicknameModal).props.onConfirm('Гость'); });
  expect(socket.emit).toHaveBeenCalledTimes(1);
  expect(input().value).toBe('Черновик');
  act(() => { socket.connect(); });
  socket.receive('history', []);
  expect(socket.emit).toHaveBeenCalledTimes(2);
  submit();
  expect(socket.emit).toHaveBeenLastCalledWith('message', { content: 'Черновик', nickname: 'Гость' });
});

it('разрешает выбрать имя и писать в открытый чат при недоступном хранилище', () => {
  const denied = () => { throw new Error('denied'); };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: denied, setItem: denied } });
  act(() => tree.update(<Chat orgSlug="cup" streamSlug="guest" />));
  const socket = sockets[1];
  socket.receive('history', []);
  act(() => input().onChange({ target: { value: 'Проверка' } }));
  submit();
  act(() => tree.root.findByType(NicknameModal).props.onConfirm('Гость'));
  expect(socket.emit).toHaveBeenLastCalledWith('message', { content: 'Проверка', nickname: 'Гость' });
});
