'use client';

import { useEffect, useState } from 'react';
import { Check, Copy } from '@phosphor-icons/react';

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    // Старый WebKit или страница без Clipboard API.
    const before = document.activeElement;
    const field = document.createElement('textarea');
    field.value = value;
    field.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(field);
    try {
      field.focus({ preventScroll: true });
      field.select();
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      field.remove();
      if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    }
  }
}

export function CopyButton({ value, label, compact = false }: { value: string; label: string; compact?: boolean }) {
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(''), 2000);
    return () => clearTimeout(timer);
  }, [feedback]);
  useEffect(() => setFeedback(''), [value]);

  return <button type="button" className="studio-copy" title={label} aria-label={label}
    onClick={async () => setFeedback(await copyText(value) ? 'Скопировано' : 'Не удалось скопировать')}>
    {feedback === 'Скопировано' ? <Check size={18} weight="bold" /> : <Copy size={18} />}
    {!compact && 'Копировать'}
    <span role="status">{feedback}</span>
  </button>;
}
