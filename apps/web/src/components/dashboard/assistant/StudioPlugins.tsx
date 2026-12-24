'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { useMe } from '@/hooks/useMe';
import { api, type ApiSchemas } from '@/lib/api';
import { StudioConfirmProvider } from '../StudioConfirm';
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
  const key = 'studio-assistant-open:' + orgId;
  const enabled = !!orgId && status.isSuccess && status.data.enabled;
  const open = enabled && openedFor === orgId;
  useEffect(() => {
    try { setOpenedFor(orgId && sessionStorage.getItem(key) === '1' ? orgId : undefined); }
    catch { setOpenedFor(undefined); }
  }, [key, orgId]);

  function changeOpen(next: boolean) {
    setOpenedFor(next ? orgId : undefined);
    try {
      if (next) sessionStorage.setItem(key, '1');
      else sessionStorage.removeItem(key);
    } catch { /* Переходы внутри Студии работают и без хранилища. */ }
  }

  return <StudioAssistantProvider>
    <div className="studio-workspace" data-assistant-open={open || undefined}
      data-assistant-pending={orgId && status.isPending || undefined}>
      <StudioConfirmProvider>
        {children}
        {enabled && <StudioAssistant key={orgId} orgId={orgId} open={open} onOpenChange={changeOpen} />}
      </StudioConfirmProvider>
    </div>
  </StudioAssistantProvider>;
}
