import { PanelHeader } from '@/components/PanelHeader';
import { ProfileAccount } from '@/app/profile/ProfileAccount';

export default function PanelProfile() {
  return (
    <div className="viewer-page min-h-dvh">
      <PanelHeader />
      <main className="viewer-profile mx-auto !max-w-xl !grid-cols-1">
        <div className="profile-heading"><h1>Профиль</h1></div>
        <ProfileAccount panel />
      </main>
    </div>
  );
}
