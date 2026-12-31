import type { Metadata } from 'next';
import Link from 'next/link';
import { FeedbackButton } from '@/components/FeedbackButton';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { LegalBlocks } from '@/components/LegalDocument';
import { FaqHashOpener } from '@/components/FaqHashOpener';
import { LEGAL } from '@/lib/legal';
import { faqItems } from '@/lib/legal-content/faq';

export const metadata: Metadata = {
  title: 'Вопросы и ответы',
  description:
    'Ответы зрителям Liga Live: почему тормозит видео, как переключать камеры, где найти запись матча.',
  alternates: { canonical: '/faq' },
  openGraph: {
    // Обязателен для Telegram — см. пояснение в app/streams/layout.tsx.
    type: 'website',
    title: 'Вопросы и ответы — Liga Live',
    description: 'Почему тормозит видео, как переключать камеры и где найти запись матча.',
    url: '/faq',
  },
};

export default function FaqPage() {
  return (
    <div className="viewer-page min-h-dvh flex flex-col">
      <Header />
      <FaqHashOpener />

      <main className="viewer-document viewer-faq flex-1">
        <div>
          <header>
            <h1>Вопросы и ответы</h1>
            <p>Как настроить качество видео, переключить камеру и найти запись матча.</p>
          </header>

          <div className="document-body">
            <div>
              {faqItems.map((item) => (
                <details key={item.id} id={item.id} className="scroll-mt-20">
                  <summary>{item.question}</summary>
                  <div><LegalBlocks blocks={item.answer} /></div>
                </details>
              ))}
            </div>

            <section>
              <h2>Не нашли ответ?</h2>
              <p>Опишите проблему. К сообщению мы приложим адрес страницы и данные браузера.</p>
              <FeedbackButton variant="panel" />
              <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>
              <Link href="/legal/terms" prefetch={false}>Пользовательское соглашение</Link>
              <Link href="/legal/privacy" prefetch={false}>Политика конфиденциальности</Link>
            </section>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
