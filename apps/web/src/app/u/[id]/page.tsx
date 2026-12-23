import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PublicProfile } from './PublicProfile';

export const metadata: Metadata = {
  title: 'Профиль · ЛИГА LIVE',
  robots: { index: false, follow: false },
};

export default function ProfilePage({ params }: { params: { id: string } }) {
  if (!/^\d{15}$/.test(params.id) || params.id === '000000000000000') notFound();
  return <main className="viewer-page min-h-dvh px-5 pt-24">
    <PublicProfile id={params.id} />
  </main>;
}
