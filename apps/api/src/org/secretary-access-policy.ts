export type SecretaryActor = { orgId?: string; accountId?: string; actorId: string };

// Назначение на ковёр действует в обоих контекстах, исполнение турнира — только в личном.
export function deskExecutorSelect(actor: SecretaryActor) {
  return actor.accountId && !actor.orgId ? {
    where: { executor: { accountId: actor.accountId } },
    select: { canAssignSecretaries: true },
    take: 1,
  } : false;
}

export function deskPermissions(
  actor: SecretaryActor, orgId: string, executors?: { canAssignSecretaries: boolean }[],
) {
  const owner = actor.orgId === orgId;
  const grant = !actor.orgId && actor.accountId ? executors?.[0] : undefined;
  return { organizer: owner || !!grant, canAssignSecretaries: owner || !!grant?.canAssignSecretaries };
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
