import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ContactForm } from '@/components/ContactForm';
import { InteractiveDemo } from '@/components/InteractiveDemo';
import { api } from '@/lib/api';
import { LEGAL } from '@/lib/legal';

jest.mock('next/link', () => 'a');
jest.mock('@/lib/api', () => ({ api: { post: jest.fn() } }));
jest.mock('@phosphor-icons/react', () => ({
  GridFour: 'svg', VideoCamera: 'svg', CircleNotch: 'svg', CornersOut: 'svg', CheckCircle: 'svg',
}));

let tree: ReactTestRenderer;
afterEach(() => act(() => tree.unmount()));

it('позволяет выбрать ракурс на кадре, сменить его кнопкой и вернуться ко всем камерам', () => {
  act(() => { tree = create(<InteractiveDemo />); });
  const { root } = tree;
  const select = (label: string) => act(() => root.findByProps({ 'aria-label': label }).props.onClick());
  const selected = () => root.findByProps({ 'aria-pressed': true }).props['aria-label'];
  expect(selected()).toBe('Все камеры');
  select('Развернуть камеру 3');
  expect(selected()).toBe('Камера 3');
  select('Камера 1');
  expect(selected()).toBe('Камера 1');
  select('Показать все камеры');
  expect(selected()).toBe('Все камеры');
});

it('отправляет заявку с редакцией документов, которые видел организатор', async () => {
  act(() => { tree = create(<ContactForm />); });
  const { root } = tree;
  expect(root.findAllByType('a').map(link => link.props.href)).toEqual(['/legal/privacy', '/legal/terms']);
  expect(root.findByType('button').props.disabled).toBe(true);

  const data = { org: 'Клуб', name: 'Ирина', email: 'club@example.com', phone: '', message: 'Турнир' };
  act(() => {
    for (const [field, value] of Object.entries(data)) {
      root.findByProps({ id: `contact-${field}` }).props.onChange({ target: { value } });
    }
    root.findByProps({ type: 'checkbox' }).props.onChange({ target: { checked: true } });
  });
  expect(root.findByType('button').props.disabled).toBe(false);
  await act(async () => root.findByType('form').props.onSubmit({ preventDefault: jest.fn() }));
  expect(api.post).toHaveBeenCalledWith('/v1/public/contact', {
    ...data, consent: true, consentVersion: LEGAL.version,
  });
  expect(root.findByProps({ role: 'status' }).findByType('h3').children).toContain('Заявка отправлена');
});
