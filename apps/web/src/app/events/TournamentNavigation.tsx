'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Icon } from '@/components/afisha/Icon';
import { FeedbackModal } from '@/components/FeedbackModal';

const siteLinks = [
  ['/', 'Главная'],
  ['/events', 'Турниры'],
  ['/streams', 'Трансляции'],
  ['/archive', 'Архив'],
  ['/map', 'Карта турниров'],
  ['/athletes', 'Спортсмены'],
  ['/organizations', 'Организации'],
  ['/faq', 'Вопросы и ответы'],
  ['/search', 'Поиск'],
];

export function TournamentNavigation({ profile }: { profile?: string }) {
  const router = useRouter();
  const client = useQueryClient();
  const menu = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const node = menu.current;
    if (!node || !open) return;
    function outside(event: Event) {
      if (event.target instanceof Node && !node?.contains(event.target)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
        node?.querySelector('summary')?.focus();
      }
    }
    document.addEventListener('keydown', escape);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);

  async function logout() {
    setBusy(true);
    setFailed(false);
    try {
      await api.post('/v1/auth/logout', {});
      client.clear();
      router.push('/login');
    } catch {
      setBusy(false);
      setFailed(true);
    }
  }

  return <>
    <details className="studio-account admin-menu" ref={menu} open={open}
      onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Ещё <Icon name="down" size={16} /></summary>
      <nav className="studio-popup" aria-label="Меню кабинета">
        {profile ? <Link prefetch={false} href={profile} aria-label="Профиль"><Icon name="user" />Профиль</Link>
          : <Link prefetch={false} href="/login">Войти</Link>}
        <button type="button" onClick={() => { setOpen(false); setFeedback(true); }}>
          <Icon name="edit" />Обратная связь
        </button>
        {profile && <button type="button" className="studio-logout" disabled={busy} onClick={logout}>
          <Icon name="left" />Выйти
        </button>}
        {failed && <p role="alert">Не удалось выйти. Попробуйте ещё раз.</p>}
        {/* Публичные разделы открываются через редирект на основной домен. */}
        <strong>На сайте</strong>
        {siteLinks.map(([href, label]) => <a key={href} href={href}>{label}</a>)}
      </nav>
    </details>
    {feedback && <FeedbackModal onClose={() => {
      setFeedback(false);
      menu.current?.querySelector('summary')?.focus({ preventScroll: true });
    }} />}
  </>;
}
