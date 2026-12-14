import type { ReactNode } from 'react';

export default function EventLayout({ children, athlete }: { children: ReactNode; athlete: ReactNode }) {
  return <>{children}{athlete}</>;
}
