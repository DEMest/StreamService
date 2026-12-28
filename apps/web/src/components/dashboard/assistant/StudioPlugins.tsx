'use client';

import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useMe } from '@/hooks/useMe';
import { api, type ApiSchemas } from '@/lib/api';
import { StudioConfirmProvider } from '../StudioConfirm';
import { PluginContext } from './StudioPluginTools';
import { StudioAssistantProvider } from './StudioAssistantContext';
import { StudioAssistant } from './StudioAssistant';
import { assistantUrl, statusKey } from './useStudioSessions';

export function StudioPlugins({ children }: { children: ReactNode }) {
  const me = useMe();
  const orgId = me?.role === 'org_admin' ? me.orgId : undefined;
  const status = useQuery({
    queryKey: statusKey(orgId ?? ''),
    queryFn: ({ signal }) => api.get<ApiSchemas['StudioAssistantStatusDto']>(assistantUrl + '/status', { signal }),
    enabled: !!orgId, refetchInterval: 60_000, retry: false, gcTime: 0,
  });
  const [openedFor, setOpenedFor] = useState<string>();
  const open = !!orgId && openedFor === orgId;
  const shop = orgId && status.isSuccess && status.data.testPaymentsEnabled
    ? { orgId, organization: me?.organizationSecurity?.name || me?.orgSlug } : undefined;
  const key = 'studio-assistant-open:' + orgId;
  const changeOpen = useCallback((next: boolean) => {
    setOpenedFor(next ? orgId : undefined);
    try {
      if (next) sessionStorage.setItem(key, '1');
      else sessionStorage.removeItem(key);
    } catch { /* Переходы внутри Студии работают и без хранилища. */ }
  }, [key, orgId]);

  useEffect(() => {
    if (!orgId) return;
    // Якорь от ЮKassa только открывает чат. Доступ подтверждает сервер.
    function fromHash() {
      if (window.location?.hash !== '#studio-assistant') return false;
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
  }, [orgId, key, changeOpen]);

  return <StudioAssistantProvider>
    <div className="studio-workspace" data-assistant-open={open || undefined}>
      <StudioConfirmProvider>
        <PluginContext.Provider value={orgId ? { open, show: () => changeOpen(true), shop } : null}>
          {children}
          {orgId && <StudioAssistant key={orgId} orgId={orgId}
            open={open} onClose={() => changeOpen(false)} status={status.isSuccess ? status.data : undefined}
            retryStatus={status.isError ? () => void status.refetch() : undefined} />}
        </PluginContext.Provider>
      </StudioConfirmProvider>
    </div>
  </StudioAssistantProvider>;
}
