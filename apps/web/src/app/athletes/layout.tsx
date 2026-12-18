import type { ReactNode } from 'react';
import { Header } from '@/components/Header';
import { isPhoneRequest } from '@/lib/phone-request';
import { TournamentNavigation } from '../events/TournamentNavigation';
import { AthleteScreen } from './AthleteScreen';

export default function AthletesLayout({ children }: { children: ReactNode }) {
  const phone = isPhoneRequest();
  return <div className="flex h-dvh flex-col bg-surface-primary text-zinc-200 pt-[env(safe-area-inset-top)]">
    {!phone && <Header phone={false} />}
    <AthleteScreen phone={phone}>{children}</AthleteScreen>
    {phone && <TournamentNavigation />}
  </div>;
}
