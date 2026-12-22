'use client';

import { useLayoutEffect, useRef, type ComponentProps } from 'react';
import { ImageCropModal } from '../ImageCropModal';

// Верхний слой браузера оставляет обрезку над навигацией, даже внутри
// адаптивной колонки. При закрытии фокус возвращается к выбору файла.
export function StudioCrop(props: ComponentProps<typeof ImageCropModal>) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} aria-label={props.title ?? 'Обрезка изображения'}
    onCancel={props.onCancel} className="studio-modal studio-crop-dialog">
    <ImageCropModal {...props} />
  </dialog>;
}
