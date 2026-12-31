import type { Metadata } from 'next';
import { catalogRouteId } from '@/lib/catalog';
import { GlobalAthlete } from './GlobalAthlete';

// Профили, в том числе детские, открываются по ссылке. В поисковики их не отправляем.
export const metadata: Metadata = { title: 'Профиль спортсмена', robots: { index: false, follow: false } };

export default function AthletePage({ params }: { params: { athleteId: string } }) {
  return <GlobalAthlete athleteId={catalogRouteId(params.athleteId)} />;
}
