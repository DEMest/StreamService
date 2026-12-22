'use client';
import { useState } from 'react';
import Link from 'next/link';
import { CheckCircle } from '@phosphor-icons/react';
import { api } from '@/lib/api';
import { LEGAL } from '@/lib/legal';

export function ContactForm() {
  const [form, setForm] = useState({ org: '', name: '', email: '', phone: '', message: '' });
  const [consent, setConsent] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      // Редакцию политики шлём ту, что показана на этой странице: сервер
      // запишет её рядом с заявкой как доказательство, с чем именно согласились.
      await api.post('/v1/public/contact', { ...form, consent, consentVersion: LEGAL.version });
      setSubmitted(true);
    } catch (err) {
      setError((err as Error).message || 'Не удалось отправить заявку');
    } finally {
      setSubmitting(false);
    }
  }

  if (submitted) {
    return (
      <div role="status" className="flex flex-col items-center py-10 gap-3 text-center">
        <CheckCircle size={42} className="text-emerald-700" weight="fill" aria-hidden />
        <h3>Заявка отправлена</h3>
        <p>Мы свяжемся с вами, чтобы обсудить подключение.</p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-5">
      <label htmlFor="contact-org">
        Организация
        <input id="contact-org" autoComplete="organization" value={form.org}
          onChange={(e) => setForm((f) => ({ ...f, org: e.target.value }))}
          placeholder="Название организации" required />
      </label>
      <label htmlFor="contact-name">
        Контактное лицо
        <input id="contact-name" autoComplete="name" value={form.name}
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          placeholder="Имя и фамилия" required />
      </label>
      <label htmlFor="contact-email">
        Электронная почта
        <input type="email" id="contact-email" autoComplete="email" value={form.email}
          onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
          placeholder="email@example.com" required />
      </label>
      <label htmlFor="contact-phone">
        Телефон
        <input type="tel" id="contact-phone" autoComplete="tel" value={form.phone}
          onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
          placeholder="+7 (___) ___-__-__" />
      </label>
      <label htmlFor="contact-message" className="col-span-full">
        Сообщение
        <textarea id="contact-message" value={form.message}
          onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))}
          placeholder="Расскажите о вашем мероприятии или задайте вопрос" rows={3} />
      </label>

      {error && <div role="alert" className="col-span-full text-sm text-red-700">{error}</div>}

      <label className="col-span-full flex items-start gap-3 cursor-pointer">
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          required
          className="mt-0.5 w-5 h-5 shrink-0 cursor-pointer"
        />
        <span>
          Я согласен на обработку моих персональных данных в соответствии с{' '}
          <Link href="/legal/privacy" target="_blank" rel="noopener noreferrer">
            политикой конфиденциальности
          </Link>{' '}
          и принимаю{' '}
          <Link href="/legal/terms" target="_blank" rel="noopener noreferrer">
            пользовательское соглашение
          </Link>.
        </span>
      </label>

      <button type="submit" disabled={submitting || !consent}
        className="viewer-primary col-span-full sm:justify-self-start px-6 py-3 disabled:opacity-50 disabled:cursor-not-allowed">
        {submitting ? 'Отправляем…' : 'Отправить заявку'}
      </button>
    </form>
  );
}
