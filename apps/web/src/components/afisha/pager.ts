import { clamp } from './design';

type Gestures = {
  press: (fraction: number) => boolean;
  move: (fraction: number) => void;
  end: () => void;
};
type Pointer = {
  id: number;
  x: number;
  y: number;
  last: number;
  velocity: number;
  offset: number;
  rect: DOMRect;
  held?: boolean;
  axis?: boolean;
};

// Вертикальную прокрутку отдаём Safari. После удержания весь жест принадлежит просмотру.
function swipe(
  el: HTMLElement,
  signal: AbortSignal,
  {
    drag,
    finish,
    press,
    move,
    end,
  }: Gestures & {
    drag: (dx: number) => void;
    finish: (dx: number, velocity: number) => void;
  }
) {
  let touch: Pointer | null = null,
    pending: number | undefined,
    suppressUntil = 0;
  function stop(cancel: boolean) {
    clearTimeout(pending);
    if (!touch) return;
    const { held, axis, offset, velocity, last } = touch;
    touch = null;
    if (held || axis) suppressUntil = performance.now() + 400;
    if (held) end();
    else if (axis) finish(cancel ? 0 : offset, performance.now() - last < 90 && !cancel ? velocity : 0);
  }
  el.addEventListener(
    'pointerdown',
    (e) => {
      if (!e.isPrimary || e.button !== 0 || touch) return;
      suppressUntil = 0;
      const rect = el.getBoundingClientRect();
      touch = { id: e.pointerId, x: e.clientX, y: e.clientY, last: e.timeStamp, velocity: 0, offset: 0, rect };
      pending = window.setTimeout(() => {
        if (!touch || touch.axis) return;
        if (press((touch.x - rect.left) / rect.width)) {
          touch.held = true;
          el.setPointerCapture?.(touch.id);
        }
      }, 255);
    },
    { signal }
  );
  el.addEventListener(
    'pointermove',
    (e) => {
      if (!touch || e.pointerId !== touch.id) return;
      if (touch.held) {
        move((e.clientX - touch.rect.left) / touch.rect.width);
        return;
      }
      const main = e.clientX - touch.x,
        cross = e.clientY - touch.y;
      if (!touch.axis) {
        if (Math.max(Math.abs(main), Math.abs(cross)) < 7) return;
        clearTimeout(pending);
        if (Math.abs(main) < Math.abs(cross)) {
          stop(true);
          return;
        }
        touch.axis = true;
        el.setPointerCapture?.(touch.id);
      }
      const pos = main / touch.rect.width;
      const dt = e.timeStamp - touch.last;
      if (dt > 0) touch.velocity = (((pos - touch.offset) * 1000) / dt) * 0.65 + touch.velocity * 0.35;
      touch.last = e.timeStamp;
      touch.offset = pos;
      drag(pos);
    },
    { signal }
  );
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    el.addEventListener(
      name,
      (e) => {
        if (e.pointerId === touch?.id) stop(name !== 'pointerup');
      },
      { signal }
    );
  }
  el.addEventListener(
    'pointerleave',
    (e) => {
      if (e.pointerType === 'mouse' && !el.hasPointerCapture(e.pointerId)) stop(true);
    },
    { signal }
  );
  el.addEventListener(
    'click',
    (e) => {
      if (performance.now() < suppressUntil && e.detail) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    { capture: true, signal }
  );
  el.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
  el.addEventListener(
    'touchmove',
    (e) => {
      if (touch?.held && e.cancelable) e.preventDefault();
    },
    { passive: false, signal }
  );
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) stop(true);
    },
    { signal }
  );
  signal.addEventListener(
    'abort',
    () => {
      clearTimeout(pending);
      touch = null;
    },
    { once: true }
  );
}

const direction = (x: number, v: number) =>
  Math.abs(x) > 0.18 ? Math.sign(x) : Math.abs(v) > 0.58 ? Math.sign(v) : 0;
export function pager(
  el: HTMLElement,
  signal: AbortSignal,
  {
    count,
    initial,
    paint,
    select,
    hold,
    reduce,
  }: {
    count: number;
    initial: number;
    paint: (pos: number) => void;
    select: (index: number) => void;
    hold: Gestures;
    reduce: MediaQueryList;
  }
) {
  let index = initial,
    frame = 0,
    position = index;
  const apply = (p: number) => {
    position = p;
    paint(position);
  };
  function snap(to: number) {
    const next = clamp(to, 0, count - 1);
    cancelAnimationFrame(frame);
    if (next !== index) {
      index = next;
      select(index);
    }
    if (reduce.matches || position === index) {
      apply(index);
      return;
    }
    const from = position,
      t0 = performance.now();
    const step = (t: number) => {
      const x = clamp((t - t0) / 490, 0, 1);
      apply(index + (from - index) * (1 - x) ** 3 * Math.cos(2.9 * x));
      if (x < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }
  swipe(el, signal, {
    ...hold,
    drag(x) {
      cancelAnimationFrame(frame);
      const goal = index - clamp(x, -1, 1),
        bounded = clamp(goal, 0, count - 1);
      apply(bounded + (goal - bounded) * 0.19);
    },
    finish: (x, v) => snap(index - direction(x, v)),
  });
  el.addEventListener(
    'keydown',
    (e) => {
      if (e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        snap((index + (e.key === 'ArrowRight' ? 1 : -1) + count) % count);
      }
    },
    { signal }
  );
  signal.addEventListener('abort', () => cancelAnimationFrame(frame), { once: true });
  apply(index);
  return snap;
}
