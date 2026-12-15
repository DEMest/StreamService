import type { Metadata } from 'next';
import { Header } from '@/components/Header';
import { isPhoneRequest } from '@/lib/phone-request';
import { DEFAULT_OG_IMAGE } from '@/lib/seo';
import { TournamentMap } from './TournamentMap';

const description = 'Предстоящие, идущие и завершённые спортивные турниры на карте.';

export const metadata: Metadata = {
  title: 'Карта турниров',
  description,
  alternates: { canonical: '/map' },
  openGraph: { type: 'website', title: 'Карта турниров', description, url: '/map', images: [DEFAULT_OG_IMAGE] },
};

export default function MapPage() {
  const phone = isPhoneRequest();
  return (
    <div className="flex h-dvh flex-col pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      <Header phone={phone} />
      <TournamentMap phone={phone} />
    </div>
  );
}
