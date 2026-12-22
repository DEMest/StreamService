import type { ApiSchemas } from '@/lib/api';
import { homeForRole } from '@/lib/sections';

export function studioHref(me?: ApiSchemas['CurrentUserDto']) {
  if (!me || me.account?.needsConsent || me.account?.needsContextSelection) return;
  if (me.role === 'org_admin') return homeForRole(me.role);
  if (me.role === 'account' && me.account?.hasDelegatedEvents) return '/dashboard/events';
  if (me.role === 'account' && me.account?.hasDelegatedStreams) return '/dashboard/channels';
}
