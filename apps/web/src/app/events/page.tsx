import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Турниры',
  description: 'Афиши спортивных турниров, текущие схватки и архив турниров.',
  alternates: { canonical: '/events' },
};

export const dynamic = 'force-dynamic';

export { renderTournamentFeed as default } from './renderTournamentFeed';
