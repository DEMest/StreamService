'use client';

import { useQuery } from '@tanstack/react-query';
import { type ReactNode } from 'react';
import { useMe } from '@/hooks/useMe';
import { api, type ApiSchemas } from '@/lib/api';
import { StudioAssistantProvider } from './StudioAssistantContext';
import { StudioAssistant } from './StudioAssistant';
import { assistantUrl, statusKey } from './useStudioChat';

function OrganizationPlugins({ orgId }: { orgId: string }) {
  const status = useQuery({
    queryKey: statusKey(orgId),
    queryFn: ({ signal }) => api.get<ApiSchemas['StudioAssistantStatusDto']>(assistantUrl + '/status', { signal }),
    refetchInterval: 60_000, retry: false, gcTime: 0,
  });
  return status.isSuccess && status.data.enabled ? <StudioAssistant orgId={orgId} /> : null;
}

export function StudioPlugins({ children }: { children: ReactNode }) {
  const me = useMe();
  return <StudioAssistantProvider>
    <div className="studio-workspace">
      {children}
      {me?.role === 'org_admin' && me.orgId && <OrganizationPlugins key={me.orgId} orgId={me.orgId} />}
    </div>
  </StudioAssistantProvider>;
}
