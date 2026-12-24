import { useRef, type TouchEvent } from 'react';

// Направление вправо +1, влево −1. Вертикальная прокрутка и масштабирование остаются браузеру.
export function useHorizontalSwipe(
  canStart: (target: Element, x: number) => boolean,
  onSwipe: (direction: number, x: number, event: TouchEvent) => void,
  distance = 55,
) {
  const swipe = useRef<{ clientX: number; clientY: number }>();
  return {
    onTouchStart(event: TouchEvent) {
      const first = event.touches[0];
      swipe.current = event.touches.length === 1 && canStart(event.target as Element, first.clientX)
        ? first : undefined;
    },
    onTouchCancel() { swipe.current = undefined; },
    onTouchEnd(event: TouchEvent) {
      const start = swipe.current;
      swipe.current = undefined;
      if (!start || event.defaultPrevented || event.touches.length || event.changedTouches.length !== 1) return;
      const point = event.changedTouches[0];
      const dx = point.clientX - start.clientX;
      const dy = point.clientY - start.clientY;
      if (Math.abs(dx) < distance || Math.abs(dx) <= Math.abs(dy) * 1.5) return;
      onSwipe(Math.sign(dx), start.clientX, event);
    },
  };
}

export function useSwipeTurn(turn: (direction: number) => void) {
  return useHorizontalSwipe(
    target => !target?.closest('.player-controls, button, input, select, textarea'),
    (direction, _, event) => {
      event.preventDefault();
      turn(direction);
    },
    45,
  );
}
