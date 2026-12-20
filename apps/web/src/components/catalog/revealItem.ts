// Двигаем только горизонтальную полосу. scrollIntoView сдвинул бы и всю
// страницу, в том числе при открытии прямой ссылки на вкладку турнира.
export function revealItem(item: HTMLElement | null) {
  const parent = item?.parentElement;
  if (!item || !parent || parent.scrollWidth <= parent.clientWidth) return;
  const outer = parent.getBoundingClientRect();
  const inner = item.getBoundingClientRect();
  if (inner.left < outer.left || inner.right > outer.right) {
    parent.scrollLeft += inner.left - outer.left - (outer.width - inner.width) / 2;
  }
}
