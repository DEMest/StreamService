import type { Metadata } from 'next';
import { isPhoneRequest } from '@/lib/phone-request';
import { MultiviewRoute } from '../../MultiviewStage';

export const metadata: Metadata = {
  title: 'Мультивью турнира',
  robots: { index: false, follow: true },
};

export default function MultiviewPage({ params }: { params: { eventId: string } }) {
  return <MultiviewRoute eventId={params.eventId} phone={isPhoneRequest()} />;
}
