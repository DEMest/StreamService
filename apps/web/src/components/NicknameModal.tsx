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
        className="viewer-form nickname-form relative rounded-xl p-6 flex flex-col gap-4 w-80 max-lg:w-full"
      >
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            aria-label="Закрыть"
            className="absolute top-2 right-2 text-zinc-500 hover:text-zinc-200 bg-transparent border-none w-8 h-8 flex items-center justify-center rounded-md cursor-pointer transition-colors"
          >
            <X size={16} />
          </button>
        )}
        <div className="flex items-center gap-2.5 max-lg:pr-10">
          <ChatCircle size={20} className="text-brand" weight="fill" />
          <h2 className="text-base font-semibold text-zinc-100">Введите никнейм для чата</h2>
        </div>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          maxLength={32}
          aria-label="Ваш никнейм"
          placeholder="Ваш никнейм"
          className="px-3 py-2.5 bg-surface-primary border border-zinc-700 rounded-lg text-sm text-zinc-200 placeholder:text-zinc-600 focus:border-brand focus:ring-1 focus:ring-brand/30 outline-none transition-colors"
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
