import type { Metadata } from 'next';
import { TournamentFeed } from './TournamentFeed';

export const metadata: Metadata = {
  title: 'Турниры',
  description: 'Афиши спортивных турниров, текущие схватки и архив турниров.',
  alternates: { canonical: '/events' },
};

export default function EventsPage() {
  return <TournamentFeed />;
}
