'use client';
import { useEffect, useRef, useState } from 'react';
import { ChatCircle, X } from '@phosphor-icons/react';

interface Props {
  onConfirm: (nickname: string) => void;
  onCancel?: () => void;
}

export function NicknameModal({ onConfirm, onCancel }: Props) {
  const [value, setValue] = useState('');

  // Чат может сам быть открытым dialog или находиться под фиксированной навигацией.
  const panel = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = panel.current;
    if (!node) return;
    node.showModal();
    node.querySelector('input')?.focus();
    return () => node.close();
  }, []);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const name = value.trim();
    if (name) onConfirm(name);
  }

  return (
    <dialog
      ref={panel}
      aria-label="Никнейм в чате"
      className="viewer-dialog fixed inset-0 m-0 h-full w-full max-h-none max-w-none border-0 p-0 backdrop:bg-transparent backdrop-blur-sm open:flex items-center justify-center"
      onCancel={event => { event.preventDefault(); onCancel?.(); }}
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
      onClick={event => { if (event.target === event.currentTarget) onCancel?.(); }}
    >
      <form
        onSubmit={handleSubmit}
        className="viewer-form nickname-form relative p-6 flex flex-col gap-4 w-96 max-lg:w-full"
      >
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            aria-label="Закрыть"
            className="absolute top-2 right-2 size-11 flex items-center justify-center rounded-full transition-colors"
          >
            <X size={20} aria-hidden />
          </button>
        )}
        <div className="flex items-center gap-2.5 pr-8">
          <ChatCircle size={22} className="shrink-0" weight="fill" aria-hidden />
          <h2>Введите никнейм для чата</h2>
        </div>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          maxLength={32}
          aria-label="Ваш никнейм"
          placeholder="Ваш никнейм"
          className="px-4 py-3 transition-colors"
          required
        />
        <button
          type="submit"
          className="viewer-primary py-2.5 transition-colors active:scale-[0.98]"
        >
          Войти в чат
        </button>
      </form>
    </dialog>
  );
}
