'use client';

import {
  createContext, useContext, useEffect, useLayoutEffect, useRef, useState,
  type MouseEvent, type MutableRefObject, type ReactNode,
} from 'react';

const duration = 460;
const ease = 'cubic-bezier(.28,.76,.22,1)';
const reduce = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

type Position = {
  width: number;
  left: number;
  top: number;
  height: number;
  scaleY: number;
  icons: (number | null)[];
  bar: number;
  caption?: { text: string; left: number };
};
type Slide = { from: Position; started: number };
type Frame = { group: string; path: string; selected: string; position: Position; slide?: Slide };

// Страницы и их Suspense-заглушки монтируют разные шапки. Через общий layout
// передаём только геометрию и время, без DOM старой страницы или данных сессии.
const DockHistory = createContext<MutableRefObject<Frame | undefined> | null>(null);

type HeaderMode = 'site' | 'studio';
type SwitchPosition = { mode: HeaderMode; center: number; viewport: number };
const HeaderHistory = createContext<MutableRefObject<SwitchPosition | undefined> | null>(null);

export function DockMotionProvider({ children }: { children: ReactNode }) {
  const history = useRef<Frame>();
  const lastSwitch = useRef<SwitchPosition>();
  return <DockHistory.Provider value={history}>
    <HeaderHistory.Provider value={lastSwitch}>{children}</HeaderHistory.Provider>
  </DockHistory.Provider>;
}

export function useHeaderMotion(mode: HeaderMode) {
  const ref = useRef<HTMLElement>(null);
  const history = useContext(HeaderHistory);
  useLayoutEffect(() => {
    const header = ref.current;
    if (!header || !history || !header.animate) return;
    const link = header.querySelector<HTMLElement>('[data-studio-switch]');
    const from = history.current;
    history.current = undefined;
    if (link && from && from.mode !== mode && from.viewport === window.innerWidth && !reduce()) {
      const rect = link.getBoundingClientRect();
      const dx = from.center - rect.left - rect.width / 2;
      const timing = { duration: 360, easing: ease };
      link.animate([
        { transform: `translateX(${dx}px)`, opacity: .45 },
        { transform: 'none', opacity: 1 },
      ], timing);
      header.querySelector('nav')?.animate([
        { transform: `scale(${mode === 'studio' ? 1.06 : .94})`, opacity: 0 },
        { transform: 'none', opacity: 1 },
      ], timing);
      header.querySelectorAll('.studio-account > button, .head-search, .head-saved').forEach(button => {
        button.animate([
          { transform: 'scale(.8)', opacity: 0 },
          { transform: 'none', opacity: 1 },
        ], { ...timing, delay: 60, fill: 'backwards' });
      });
    }
    return () => {
      // К моменту ухода помощник уже мог сдвинуть ссылку.
      const rect = header.querySelector('[data-studio-switch]')?.getBoundingClientRect();
      if (rect?.width) history.current = { mode, center: rect.left + rect.width / 2, viewport: window.innerWidth };
    };
  }, [history, mode]);
  return ref;
}

function measure(nav: HTMLElement): Position {
  const bar = nav.getBoundingClientRect();
  const moving = nav.hasAttribute('data-glide');
  const target = nav.querySelector('.dock-tab.active')!;
  // Плашка сжимается по вертикали. При развороте сравниваем высоты вкладок,
  // а видимый масштаб и координаты берём у движущейся плашки.
  const tab = target.getBoundingClientRect();
  const rect = moving ? nav.querySelector('.dock-marker')!.getBoundingClientRect() : tab;
  const icons = Array.from(nav.querySelectorAll('.tab-icon'), (icon) => {
    const box = icon.getBoundingClientRect();
    return box.width ? box.left - bar.left + box.width / 2 : null;
  });
  const label = !moving && icons.some((x) => x !== null) && target.querySelector('.tab-label');
  return {
    bar: bar.width, left: rect.left - bar.left, top: tab.top - bar.top,
    width: rect.width, height: tab.height, scaleY: tab.height ? rect.height / tab.height : 1, icons,
    caption: label ? { text: label.textContent ?? '', left: label.getBoundingClientRect().left - bar.left } : undefined,
  };
}

function glide(nav: HTMLElement, from: Position, to: Position, elapsed: number) {
  const marker = nav.querySelector<HTMLElement>('.dock-marker')!;
  const timing = { duration, delay: -elapsed, easing: ease };
  const middle = (from.width + to.width) / 2;
  const stretch = Math.min(24, Math.abs(to.left - from.left) * .16);
  const markerFrame = (x: number, width: number, y = 1) => ({
    transform: `translate3d(${x}px,0,0) scaleY(${y})`, width: `${width}px`,
  });

  nav.setAttribute('data-glide', '');
  marker.style.top = `${to.top}px`;
  marker.style.height = `${to.height}px`;
  const slide = marker.animate([
    markerFrame(from.left, from.width, from.scaleY),
    markerFrame((from.left + to.left - stretch) / 2, middle + stretch, .91),
    markerFrame(to.left, to.width),
  ], { ...timing, fill: 'both' });
  const animations = [slide];
  if (from.caption) {
    const old = nav.querySelector<HTMLElement>('.dock-outgoing')!;
    old.dataset.label = from.caption.text;
    old.toggleAttribute('data-icon', !from.icons.includes(null));
    old.style.left = `${from.caption.left}px`;
    animations.push(old.animate([
      { opacity: 1, transform: 'scale(1)' },
      { opacity: 0, transform: 'scale(.76)' },
    ], { duration: 100, delay: -elapsed, easing: ease }));
  }
  let shift = 0;
  nav.querySelectorAll<HTMLElement>('.tab-icon').forEach((icon, index) => {
    const x = from.icons[index], target = to.icons[index];
    if (target == null) return;
    const active = icon.parentElement?.classList.contains('active');
    if (x === target && !active) return;
    const offset = (x ?? target) - target;
    if (active) shift = offset;
    animations.push(icon.animate(x == null ? [
      { opacity: 0 }, { opacity: 0, offset: .36 }, { opacity: 1 },
    ] : [
      { transform: `translateX(${offset}px) scale(${active ? .86 : 1})` },
      { transform: 'none' },
    ], timing));
  });

  const label = nav.querySelector<HTMLElement>('.dock-tab.active .tab-label')!;
  // Подпись движется вместе со значком и раскрывается в освободившемся месте.
  animations.push(label.animate(to.caption ? [
    { opacity: 0, transform: `translateX(${shift}px)`, clipPath: 'inset(0 100% 0 0)' },
    { opacity: 0, offset: .55 },
    { opacity: 1, offset: .84 },
    { opacity: 1, transform: 'none', clipPath: 'inset(0 0% 0 0)' },
  ] : [
    { transform: 'none' }, { transform: 'translateY(-2px)' }, { transform: 'none' },
  ], timing));

  // При повороте нужны новые координаты. Появление адресной строки iOS
  // меняет только высоту и не должно прерывать переход.
  const width = window.innerWidth;
  const resize = () => {
    if (window.innerWidth !== width) finish();
  };
  function finish() {
    window.removeEventListener('resize', resize);
    slide.onfinish = null;
    animations.forEach((animation) => animation.cancel());
    nav.removeAttribute('data-glide');
  }
  window.addEventListener('resize', resize);
  slide.onfinish = finish;
  return finish;
}

export function useDockMotion(path: string, active: string, group = '') {
  const nav = useRef<HTMLElement>(null);
  const history = useContext(DockHistory);
  const [pending, setPending] = useState<{ group: string; path: string; href: string }>();
  const selected = pending?.path === path && pending.group === group ? pending.href : active;

  function select(event: MouseEvent<HTMLAnchorElement>, href: string) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey ||
        event.altKey || !nav.current || !history?.current || href === selected || reduce()) return;
    // Повторное нажатие во время движения продолжаем с видимой позиции.
    history.current.position = measure(nav.current);
    setPending({ group, path, href });
  }

  useEffect(() => {
    if (!pending) return;
    if (pending.path !== path || pending.group !== group) {
      setPending(undefined);
      return;
    }
    // Link сам отвечает за переход. Если его отменили, возвращаем выделение к URL.
    const timer = setTimeout(() => setPending(undefined), 2500);
    return () => clearTimeout(timer);
  }, [path, group, pending]);

  useLayoutEffect(() => {
    const node = nav.current;
    if (!node || !history || !node.animate || reduce()) {
      if (history) history.current = undefined;
      return;
    }
    // При смене профиля у вкладок другой состав и геометрия.
    const previous = history.current?.group === group ? history.current : undefined;
    const position = measure(node);
    const now = performance.now();
    const slide = previous && previous.selected !== selected
      ? { from: previous.position, started: now } : previous?.slide;
    const loading = node.closest('[data-route-loading]');
    const page = loading && previous ? previous.path : path;
    history.current = { group, path: page, selected, position, slide };
    node.closest('header')?.toggleAttribute('data-section-enter', !!previous && previous.path !== page && page === active);
    if (!slide || now - slide.started >= duration || !position.width || !slide.from.width ||
        Math.abs(slide.from.bar - position.bar) > 1 || slide.from.height !== position.height) return;
    return glide(node, slide.from, position, now - slide.started);
  }, [history, group, selected, path, active]);

  return { nav, selected, select };
}
