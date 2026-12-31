import type { Metadata } from 'next';
import { AthleteProfile } from '@/components/AthleteProfile';

export const metadata: Metadata = {
  title: 'Спортсмен',
  robots: { index: false, follow: false },
};

export default function AthletePage({ params }: { params: { eventId: string; athleteId: string } }) {
  return <AthleteProfile {...params} />;
}
