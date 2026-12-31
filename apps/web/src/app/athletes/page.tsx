import type { Metadata } from 'next';
import { AthletesCatalog } from './AthletesCatalog';

export const metadata: Metadata = {
  title: 'Спортсмены',
  description: 'Участники турниров, их спортивные достижения, результаты и записи схваток.',
  alternates: { canonical: '/athletes' },
};

export default function AthletesPage() {
  return <AthletesCatalog />;
}
