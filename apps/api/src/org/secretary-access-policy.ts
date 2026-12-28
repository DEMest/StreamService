import { testAccess, testAccessSelect, type TestAccessOrg } from './studio-test-shop';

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
  secretaryProfile: true, secretaryStartedAt: true, org: { select: { secretaryUntil: true, ...testAccessSelect } },
} as const;

type SecretaryOrg = { secretaryUntil: Date | null } & TestAccessOrg;

export function secretaryUntil(org: SecretaryOrg) {
  const trial = testAccess(org, 'secretary')?.validUntil;
  return trial && (!org.secretaryUntil || trial > org.secretaryUntil) ? trial : org.secretaryUntil;
}

export function secretaryEnabled(event: {
  secretaryProfile: string | null;
  secretaryStartedAt: Date | null;
  org: SecretaryOrg;
}): boolean {
  return event.secretaryProfile === 'greco-roman-v1'
    && (!!event.secretaryStartedAt || (secretaryUntil(event.org)?.getTime() ?? 0) > Date.now());
}
