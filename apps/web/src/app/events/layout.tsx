import type { ReactNode } from 'react';
import { Header } from '@/components/Header';
import { isPhoneRequest } from '@/lib/phone-request';
import { TournamentNavigation } from './TournamentNavigation';

export default function EventsLayout({ children }: { children: ReactNode }) {
  const phone = isPhoneRequest();
  return (
    <div className="flex h-dvh flex-col bg-surface-primary text-zinc-200
      [@media(max-height:500px)]:[&:has(main_input:focus)>nav]:hidden">
      <Header phone={phone} />
      {children}
      {phone && <TournamentNavigation />}
    </div>
  );
}
