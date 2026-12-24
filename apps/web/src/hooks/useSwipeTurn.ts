import { useRef, type TouchEvent } from 'react';

// Превью и открытая запись переворачиваются одним жестом. Начало на шкале
// и кнопках оставляем плееру, вертикальную прокрутку и масштабирование — браузеру.
export function useSwipeTurn(turn: (direction: number) => void) {
  const swipe = useRef<{ clientX: number; clientY: number }>();
  return {
    onTouchStart(event: TouchEvent) {
      swipe.current = event.touches.length === 1 &&
        !(event.target as Element)?.closest('.player-controls, button, input, select, textarea')
        ? event.touches[0] : undefined;
    },
    onTouchCancel() { swipe.current = undefined; },
    onTouchEnd(event: TouchEvent) {
      const start = swipe.current;
      swipe.current = undefined;
      if (!start || event.touches.length || event.changedTouches.length !== 1) return;
      const point = event.changedTouches[0];
      const dx = point.clientX - start.clientX;
      const dy = point.clientY - start.clientY;
      if (Math.abs(dx) < 45 || Math.abs(dx) <= Math.abs(dy) * 1.5) return;
      event.preventDefault();
      turn(Math.sign(dx));
    },
  };
}
