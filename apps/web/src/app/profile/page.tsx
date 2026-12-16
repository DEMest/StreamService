import type { Metadata } from 'next';
import Link from 'next/link';
import { Header } from '@/components/Header';
import { FeedbackButton } from '@/components/FeedbackButton';
import { isPhoneRequest } from '@/lib/phone-request';
import { LEGAL_LINKS } from '@/lib/legal';
import { ProfileAccount } from './ProfileAccount';

export const metadata: Metadata = {
  title: 'Профиль',
  robots: { index: false, follow: false },
};

const catalogue = [
  { href: '/search', label: 'Поиск' },
  { href: '/streams', label: 'Трансляции' },
  { href: '/archive', label: 'Архив' },
  { href: '/organizations', label: 'Организации' },
];

export default function ProfilePage() {
  return (
    <div className="min-h-dvh bg-surface-primary text-zinc-200">
      <Header phone={isPhoneRequest()} />
      <main className="mx-auto max-w-[540px] space-y-6 px-5 py-6">
        <div>
          <div className="mb-3 flex items-center gap-2 text-xs font-bold tracking-widest">
            <span className="h-1.5 w-7 rounded-full bg-[#f7d155]" /> ЛИГА ЛАЙВ
          </div>
          <h1 className="text-3xl font-bold text-white">Профиль</h1>
        </div>
        <ProfileAccount />
        <section>
          <h2 className="mb-3 font-semibold">Смотреть</h2>
          <div className="grid grid-cols-2 gap-2">
            {catalogue.map(({ href, label }) => (
              <Link key={href} href={href} prefetch={false}
                className="rounded-xl bg-surface-elevated px-3 py-3.5 text-center text-sm font-medium hover:bg-zinc-800">
                {label}
              </Link>
            ))}
          </div>
        </section>
        <section>
          <h2 className="mb-3 font-semibold">Помощь</h2>
          <div className="divide-y divide-white/10 rounded-2xl bg-surface-elevated">
            <FeedbackButton variant="menu" />
            <a href="/#contact" className="block px-4 py-3 text-sm">Подключить организацию</a>
            {LEGAL_LINKS.map(({ href, label }) => (
              <Link key={href} href={href} prefetch={false} className="block px-4 py-3 text-sm text-zinc-300">
                {label}
              </Link>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
