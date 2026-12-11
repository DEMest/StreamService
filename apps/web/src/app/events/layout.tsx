import type { ReactNode } from 'react';
import { Header } from '@/components/Header';

export default function EventsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-dvh flex-col bg-surface-primary text-zinc-200">
      <Header />
      {children}
    </div>
  );
}
