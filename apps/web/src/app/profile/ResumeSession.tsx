'use client';

import { useEffect, useRef, useState } from 'react';
import { api, type Confirmation } from '@/lib/api';
import { primary, secondary } from './AccountAccess';
import { EmailCode, failure, type Challenge } from './EmailCode';

export default function ResumeSession({ complete }: Confirmation) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [challenge, setChallenge] = useState<Challenge>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  async function request() {
    setBusy(true);
    setError('');
    try { setChallenge(await api.post<Challenge>('/v1/auth/devices/recheck', {})); }
    catch (reason) { setError(failure(reason)); }
    finally { setBusy(false); }
  }
  return (
    <dialog ref={dialog} aria-label="Подтверждение входа" className="viewer-page m-auto w-[min(94vw,28rem)] rounded-3xl backdrop:bg-black/40"
      onCancel={event => { event.preventDefault(); complete(false); }}>
      <div className="viewer-form profile-account space-y-4">
        {challenge ? <EmailCode challenge={challenge}
          resend={() => api.post('/v1/auth/devices/resend-check', { challengeId: challenge.challengeId })}
          cancel={() => setChallenge(undefined)}
          confirm={async input => { await api.post('/v1/auth/devices/resume', input); complete(true); }} />
        : <>
          <h2 className="profile-form-title">Подтвердите вход</h2>
          <p className="text-sm">С последней проверки прошло 30 дней. Запросите код, чтобы продолжить работу на этой странице.</p>
          {error && <p role="alert" className="text-sm">{error}</p>}
          <button type="button" className={primary} disabled={busy} onClick={request}>{busy ? 'Отправляем…' : 'Получить код'}</button>
          <button type="button" className={secondary} onClick={() => complete(false)}>Позже</button>
        </>}
      </div>
    </dialog>
  );
}
