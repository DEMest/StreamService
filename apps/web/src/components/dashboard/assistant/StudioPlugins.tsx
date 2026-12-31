'use client';

import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { useMe } from '@/hooks/useMe';
import { api, type ApiSchemas } from '@/lib/api';
import { StudioConfirmProvider } from '../StudioConfirm';
import { PluginContext } from './StudioPluginTools';
import { StudioAssistantProvider } from './StudioAssistantContext';
import { StudioAssistant } from './StudioAssistant';
import { assistantUrl, assignmentKey, chatScope, statusKey, tournamentUrl, type Assignment } from './useStudioSessions';

type Status = ApiSchemas['StudioAssistantStatusDto'] & { assignment?: Assignment };

export function StudioPlugins({ children }: { children: ReactNode }) {
  const me = useMe();
  const path = usePathname();
  const owner = me?.role === 'org_admin' ? me.orgId : undefined;
  const accountId = me?.role === 'account' ? me.accountId ?? me.sub : undefined;
  const eventId = path.match(/^\/dashboard\/events\/([A-Za-z0-9_-]+)$/)?.[1];
  const personal = accountId && eventId && eventId !== 'new' ? assignmentKey(accountId, eventId) : undefined;
  const status = useQuery<Status>({
    queryKey: statusKey(owner ?? personal ?? ''),
    queryFn: async ({ signal }) => {
      if (!personal || !eventId) return api.get<Status>(assistantUrl + '/status', { signal });
      const access = await api.get<Assignment>(tournamentUrl(eventId) + '/status', { signal });
      if (access.accountId !== accountId || access.eventId !== eventId || !access.executorId) return { enabled: false };
      const { enabled, validUntil, answerLimit, answersRemaining } = access;
      return { enabled, validUntil, answerLimit, answersRemaining, assignment: access };
    },
    enabled: !!(owner || personal), refetchInterval: personal ? 30_000 : 60_000, retry: false, gcTime: 0,
  });
  const assignment = personal && status.isSuccess && status.data.enabled ? status.data.assignment : undefined;
  const orgId = owner ?? assignment?.orgId;
  const scope = orgId && chatScope(orgId, assignment);
  const [openedFor, setOpenedFor] = useState<string>();
  const open = !!scope && openedFor === scope;
  const shop = owner && status.isSuccess && status.data.testPaymentsEnabled
    ? { orgId: owner, organization: me?.organizationSecurity?.name || me?.orgSlug } : undefined;
  const key = 'studio-assistant-open:' + scope;
  const changeOpen = useCallback((next: boolean) => {
    setOpenedFor(next ? scope : undefined);
    try {
      if (next) sessionStorage.setItem(key, '1');
      else sessionStorage.removeItem(key);
    } catch { /* Переходы внутри Студии работают и без хранилища. */ }
  }, [key, scope]);

  useEffect(() => {
    if (!scope) return;
    // Якорь от ЮKassa только открывает чат. Доступ подтверждает сервер.
    function fromHash() {
      if (!owner || window.location?.hash !== '#studio-assistant') return false;
      changeOpen(true);
      window.history?.replaceState(window.history.state, '', window.location.pathname + window.location.search);
      return true;
    }
    if (!fromHash()) {
      try { changeOpen(window.location?.hash !== '#board-payment' && sessionStorage.getItem(key) === '1'); }
      catch { setOpenedFor(undefined); }
    }
    window.addEventListener?.('hashchange', fromHash);
    return () => window.removeEventListener?.('hashchange', fromHash);
  }, [owner, scope, key, changeOpen]);

  return <StudioAssistantProvider>
    <div className="studio-workspace" data-assistant-open={open || undefined}>
      <StudioConfirmProvider>
        <PluginContext.Provider value={orgId ? { open, show: () => changeOpen(true), shop } : null}>
          {children}
          {orgId && <StudioAssistant key={scope} orgId={orgId} assignment={assignment}
            open={open} onClose={() => changeOpen(false)} status={status.isSuccess ? status.data : undefined}
            retryStatus={status.isError ? () => void status.refetch() : undefined} />}
        </PluginContext.Provider>
      </StudioConfirmProvider>
    </div>
  </StudioAssistantProvider>;
}
