import { Suspense, type ReactNode } from 'react';
import { TournamentLoading } from '@/components/catalog/ViewerLoading';
import { Header } from '@/components/Header';

export default function EventsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="events-screen flex h-dvh flex-col bg-white">
      <Header />
      <Suspense fallback={<TournamentLoading />}>{children}</Suspense>
    </div>
  );
}
