'use client';

import { useState } from 'react';
import { api, type ApiSchemas } from '@/lib/api';
import { BackupCodes, EmailCode } from './EmailCode';
import { Recovery } from './Recovery';

type Session = ApiSchemas['SignInSessionDto'];
type Attempt = ApiSchemas['SignInChallengeDto'];

export function useSignIn(complete: (session: Session) => Promise<void>, staffOnly = false) {
  const [challenge, setChallenge] = useState<Attempt>();
  const [session, setSession] = useState<Session>();
  const [help, setHelp] = useState<'staff' | 'lost'>();
  const [isStaff, setIsStaff] = useState(staffOnly);

  async function accept(result: Session) {
    setChallenge(undefined);
    if (result.recoveryCodes?.length) setSession(result);
    else await complete(result);
  }

  async function start(body: ApiSchemas['LoginDto']) {
    setIsStaff(staffOnly || !body.login.includes('@'));
    const result = await api.post<Attempt | Session>('/v1/auth/sign-in/start', body);
    if ('challengeId' in result) setChallenge(result);
    else await accept(result);
  }

  function cancel() {
    setHelp(undefined);
    setChallenge(undefined);
  }
  function lost() { setHelp(isStaff ? 'staff' : 'lost'); }

  let step = null;
  if (help === 'staff') {
    step = <div className="space-y-3">
      <p>Для служебного входа восстановите доступ к назначенному ящику у почтового провайдера.</p>
      <button type="button" className="min-h-11 underline" onClick={cancel}>Ко входу</button>
    </div>;
  } else if (help) {
    step = <Recovery purpose="lost" cancel={cancel} />;
  } else if (session?.recoveryCodes) {
    step = <BackupCodes codes={session.recoveryCodes} done={() => {
      setSession(undefined);
      void complete(session);
    }} />;
  } else if (challenge) {
    step = (
      <EmailCode challenge={challenge} canTrust={challenge.canTrust} submitLabel="Войти" cancel={cancel} lost={lost}
        resend={() => api.post('/v1/auth/sign-in/resend', { challengeId: challenge.challengeId })}
        confirm={async (input, trust) => {
          const result = await api.post<Session>('/v1/auth/sign-in/verify', { ...input, trust });
          await accept(result);
        }} />
    );
  }
  return { start, step, lost, cancel, accept };
}
