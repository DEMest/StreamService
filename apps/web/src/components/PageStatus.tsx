import type { ReactNode } from 'react';
import { Brand } from './afisha/Brand';

export function PageStatus({ children }: { children: ReactNode }) {
  return (
    <main className="af page-status">
      <a href="/events" aria-label="ЛИГА LIVE"><Brand /></a>
      {children}
    </main>
  );
}
