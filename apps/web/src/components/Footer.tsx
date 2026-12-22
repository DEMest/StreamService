import Link from 'next/link';
import { FOOTER_NAV_LINKS, LEGAL, LEGAL_LINKS } from '@/lib/legal';
import { Brand } from './afisha/Brand';

/**
 * Футер с правовым блоком. На страницу просмотра он намеренно не ставится:
 * там раскладка ровно в высоту экрана (h-screen / 100dvh), и любая строка внизу
 * отъедала бы высоту у видео, а в полноэкранном режиме была бы просто лишней.
 */
export function Footer({ variant = 'full', containerClassName }: {
  variant?: 'full' | 'compact';
  containerClassName?: string;
}) {
  const year = new Date().getFullYear();

  if (variant === 'compact') {
    return (
      <footer className="viewer-footer compact">
        <div className={containerClassName}>
          <span>© {year} {LEGAL.siteName}</span>
          {/* В кабинетах документы открываются на другом домене через редирект. */}
          {LEGAL_LINKS.map(({ href, label }) => <a key={href} href={href}>{label}</a>)}
        </div>
      </footer>
    );
  }

  return (
    <footer className="viewer-footer">
      <div>
        <div>
          <Link className="af footer-brand" href="/" prefetch={false} aria-label="ЛИГА LIVE · На главную">
            <Brand />
          </Link>
          <p>
            Права на трансляции и записи принадлежат организациям, которые их проводят.
            Копирование и ретрансляция без их разрешения запрещены.
          </p>
          <p>© {year} {LEGAL.siteName}. Все права защищены.</p>
        </div>

        <nav aria-label="Разделы сайта">
          <span>Разделы</span>
          {FOOTER_NAV_LINKS.map(({ href, label }) => (
            <Link key={href} href={href} prefetch={false}>{label}</Link>
          ))}
        </nav>

        <nav aria-label="Правовая информация">
          <span>Документы</span>
          {LEGAL_LINKS.map(({ href, label }) => (
            <Link key={href} href={href} prefetch={false}>{label}</Link>
          ))}
          <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>
        </nav>
      </div>
    </footer>
  );
}
