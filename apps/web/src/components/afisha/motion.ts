import { clamp } from './design';
import { pager } from './pager';

// Два холста разделены фотослоем. Координаты совпадают при любом размере и повороте.
function orbit(canvas: HTMLCanvasElement, front: boolean, w: number, h: number, color: string, wide: boolean) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.scale(dpr, dpr);
  return (time: number, lean: number, progress: number) => {
    ctx.clearRect(0, 0, w, h);
    if (progress <= 0) return;
    const a = w * 0.469,
      b = w * (0.14 + 0.018 * Math.sin(time * 1.14) + Math.abs(lean) * 0.065);
    const start = front ? 0 : Math.PI,
      end = start + Math.PI * progress;
    ctx.save();
    ctx.translate(w * 0.5, h * (wide ? 0.527 : 0.705));
    ctx.rotate((wide ? -0.36 : -0.3) + lean * 0.77 + 0.03 * Math.cos(time * 0.91));
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = w * (wide ? 0.0034 : 0.0042);
    ctx.beginPath();
    ctx.ellipse(0, 0, a, b, 0, start, end);
    ctx.stroke();
    ctx.save();
    ctx.globalAlpha = 0.54;
    ctx.lineWidth = wide ? 0.92 : 0.68;
    ctx.setLineDash([2, 4]);
    ctx.lineDashOffset = (time * 6) % 6;
    ctx.beginPath();
    ctx.ellipse(0, 0, a * 1.043, b * 1.043, 0, start, end);
    ctx.stroke();
    ctx.restore();
    const head = (time * 1.26) % (2 * Math.PI);
    for (const angle of [head, head + 2 * Math.PI]) {
      const lo = Math.max(angle - 1.42, start),
        hi = Math.min(end, angle);
      if (lo >= hi) continue;
      ctx.beginPath();
      for (const side of [1, -1]) {
        for (let i = 0; i <= 26; i++) {
          const t = side === 1 ? lo + ((hi - lo) * i) / 26 : hi - ((hi - lo) * i) / 26;
          const s = 1 + Math.pow(Math.max(0, 1 - (angle - t) / 1.42), 1.5) * 0.027 * side;
          ctx.lineTo(a * Math.cos(t) * s, b * Math.sin(t) * s);
        }
      }
      ctx.fill();
      if (angle >= start && angle <= end) {
        ctx.beginPath();
        ctx.arc(a * Math.cos(angle), b * Math.sin(angle), w * (wide ? 0.009 : 0.012), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  };
}

export function attachMotion(
  box: HTMLElement,
  signal: AbortSignal,
  initial: number,
  select: (index: number) => void,
  peek: (index: number, fraction: number | null) => void
) {
  const start = performance.now();
  const wide = matchMedia('(min-width:760px)');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let visible = true,
    w = box.offsetWidth,
    h = box.offsetHeight,
    position = initial,
    lift = 0,
    frame = 0,
    last = 0,
    armed = true;
  let mx = 0,
    my = 0,
    tx = 0,
    ty = 0,
    index = initial;
  const posters = Array.from(box.querySelectorAll<HTMLElement>('.poster')).map((el, i) => ({
    el,
    i,
    title: el.querySelector<HTMLElement>('.poster-title')!,
    lines: el.querySelectorAll<HTMLElement>('.poster-title>span'),
    sub: el.querySelector<HTMLElement>('.subject')!,
    draw: [] as ReturnType<typeof orbit>[],
  }));
  let progressWait: number | undefined;
  const size = () => {
    w = box.offsetWidth;
    h = box.offsetHeight;
    const cw = box.querySelector('canvas')?.offsetWidth || 0;
    for (const p of posters)
      p.draw = Array.from(p.el.querySelectorAll('canvas')).map((c, k) =>
        orbit(c, k === 1, cw, h, p.el.style.getPropertyValue('--angle'), wide.matches)
      );
  };
  function draw(now: number) {
    progressWait ??= box.closest('.af-home')?.previousElementSibling?.matches('.af-intro') ? 745 : 0;
    const t = reduce.matches ? 0.65 : now / 1000;
    const progress = reduce.matches ? 1 : clamp((now - start - progressWait - 95) / 560, 0, 1);
    for (const p of posters) {
      const offset = p.i - position;
      if (Math.abs(offset) < 1)
        for (const layer of p.draw) layer(t, reduce.matches ? 0 : offset + mx * 0.052, progress);
    }
  }
  function animate(now: number) {
    if (signal.aborted || !visible || document.hidden || !armed) {
      frame = 0;
      return;
    }
    const moving = Math.abs(tx - mx) + Math.abs(ty - my) > 0.001;
    if (moving) {
      mx += (tx - mx) * 0.115;
      my += (ty - my) * 0.115;
      transform(position);
    }
    if (now - last > (wide.matches ? 14 : 22) || reduce.matches) {
      draw(now);
      last = now;
    }
    frame =
      reduce.matches || (!moving && !posters.some((p) => p.draw.length && Math.abs(position - p.i) < 1))
        ? 0
        : requestAnimationFrame(animate);
  }
  const restart = () => {
    if (!frame) frame = requestAnimationFrame(animate);
  };
  function transform(pos: number) {
    for (const { el, i, title, sub, lines } of posters) {
      const delta = i - pos,
        x = reduce.matches ? 0 : delta;
      el.style.visibility = Math.abs(delta) >= 1 ? 'hidden' : 'visible';
      el.style.transform = `translate3d(${delta * 100}%,0,0)`;
      if (Math.abs(delta) > 1.05) continue;
      title.style.transform = `translate3d(${-mx * 5}px,${lift * 0.29 - my * 4}px,0) scaleY(${1 - (lift * 0.4) / Math.max(1, h)})`;
      lines[0].style.transform = `translate3d(${-w * x * 0.24}px,0,0) skewX(${-2.12 - x * 6.87}deg)`;
      if (lines[1]) lines[1].style.transform = `translate3d(${-w * x * 0.43}px,0,0) skewX(${-2.12 + x * 8.6}deg)`;
      sub.style.transform = `translate3d(${w * x * 0.13 + mx * 13}px,${lift * 0.1 + my * 9}px,0) rotate(${x * 13 - mx * 0.85}deg)`;
    }
  }
  const paint = (pos: number) => {
    position = pos;
    transform(pos);
    if (reduce.matches) draw(performance.now());
    else restart();
  };

  size();
  const snap = pager(box, signal, {
    count: posters.length,
    initial,
    paint,
    reduce,
    select(i) {
      const focused = document.activeElement?.matches('.poster');
      index = i;
      select(i);
      if (focused) posters[i].el.focus({ preventScroll: true });
    },
    hold: {
      press(fraction) {
        if (!posters[index].el.hasAttribute('data-play')) return false;
        armed = false;
        peek(index, fraction);
        return true;
      },
      move: (fraction) => peek(index, fraction),
      end() {
        armed = true;
        peek(index, null);
        restart();
      },
    },
  });
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    restart();
  });
  observer.observe(box);
  const resize = new ResizeObserver(() => {
    if (w !== box.offsetWidth || h !== box.offsetHeight) {
      size();
      paint(position);
    }
  });
  resize.observe(box);
  const reset = () => {
    tx = ty = 0;
    if (!wide.matches || reduce.matches) mx = my = 0;
    restart();
  };
  box.addEventListener(
    'pointermove',
    (ev) => {
      if (!wide.matches || ev.pointerType !== 'mouse' || reduce.matches || ev.buttons || !armed) return;
      const rect = box.getBoundingClientRect();
      tx = clamp((2 * (ev.clientX - rect.x)) / w - 1, -1, 1);
      ty = clamp((2 * (ev.clientY - rect.y)) / h - 1, -1, 1);
      restart();
    },
    { signal, passive: true }
  );
  box.addEventListener('pointerleave', reset, { signal });
  wide.addEventListener(
    'change',
    () => {
      reset();
      size();
      paint(position);
    },
    { signal }
  );
  window.addEventListener(
    'scroll',
    () => {
      const next = reduce.matches ? 0 : clamp(window.scrollY - 44, 0, h);
      if (next !== lift) {
        lift = next;
        paint(position);
      }
    },
    { signal, passive: true }
  );
  document.addEventListener('visibilitychange', restart, { signal });
  reduce.addEventListener(
    'change',
    () => {
      reset();
      lift = 0;
      paint(position);
    },
    { signal }
  );
  signal.addEventListener(
    'abort',
    () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      resize.disconnect();
    },
    { once: true }
  );
  return snap;
}
