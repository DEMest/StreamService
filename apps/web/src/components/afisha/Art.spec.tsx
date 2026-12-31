import { act, create } from 'react-test-renderer';
import { Art } from './Art';

it.each([
  ['throw', '/static/afisha-art-v1/throw.webp'],
  ['clinch', '/afisha-art/clinch-v2.webp'],
] as const)('заменяет недоступное фото иллюстрацией %s, затем графикой без сетевых запросов', (art, src) => {
  const view = create(<Art art={art} photo="/poster.jpg" />);
  const photo = () => view.root.findByType('img');
  expect(photo().props.src).toBe('/poster.jpg');
  act(() => photo().props.onError());
  expect(photo().props.src).toBe(src);
  act(() => photo().props.onError());
  expect(view.root.findAllByType('img')).toHaveLength(0);
  expect(view.root.findByProps({ className: 'arena-art' })).toBeDefined();
  act(() => view.update(<Art art={art} photo="/new.jpg" />));
  expect(photo().props.src).toBe('/new.jpg');
  view.unmount();
});

it('распознаёт ошибку до гидратации и не запрашивает несуществующую картинку для универсального шаблона', () => {
  const view = create(<Art art="arena" photo="/failed.jpg" />, {
    createNodeMock: ({ type }) => (type === 'img' ? { complete: true, naturalWidth: 0 } : null),
  });
  expect(view.root.findAllByType('img')).toHaveLength(0);
  expect(view.root.findByProps({ className: 'arena-art' })).toBeDefined();
  view.unmount();
});
