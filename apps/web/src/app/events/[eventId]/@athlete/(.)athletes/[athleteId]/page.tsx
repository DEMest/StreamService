import { AthleteProfile } from '@/components/AthleteProfile';

export { metadata } from '../../../athletes/[athleteId]/page';

export default function AthleteDialog({ params }: { params: { eventId: string; athleteId: string } }) {
  return <AthleteProfile {...params} modal />;
}
