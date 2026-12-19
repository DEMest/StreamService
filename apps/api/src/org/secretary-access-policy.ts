export type SecretaryActor = { orgId?: string; accountId?: string; actorId: string };

// Назначение на ковёр действует в обоих контекстах, исполнение турнира — только в личном.
export function managesDesk(actor: SecretaryActor, orgId: string, executorAccountId: string | null) {
  return actor.orgId ? actor.orgId === orgId : !!actor.accountId && actor.accountId === executorAccountId;
}

export const secretarySelect = {
  secretaryProfile: true, secretaryStartedAt: true, org: { select: { secretaryUntil: true } },
} as const;

export function secretaryEnabled(event: {
  secretaryProfile: string | null;
  secretaryStartedAt: Date | null;
  org: { secretaryUntil: Date | null };
}): boolean {
  return event.secretaryProfile === 'greco-roman-v1'
    && (!!event.secretaryStartedAt || (event.org.secretaryUntil?.getTime() ?? 0) > Date.now());
}
