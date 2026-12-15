import type { Metadata } from 'next';
import { Header } from '@/components/Header';
import { isPhoneRequest } from '@/lib/phone-request';
import { TournamentMap } from './TournamentMap';

export const metadata: Metadata = {
  title: 'Карта турниров',
  description: 'Предстоящие, идущие и завершённые спортивные турниры на карте.',
  alternates: { canonical: '/map' },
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
