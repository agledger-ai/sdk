/**
 * API key scope constants and scope profiles.
 *
 * Mirrors the scope definitions the AGLedger API declares.
 * Keep this file in lockstep with the API; the SDK enum must be a strict
 * subset (or equal set) of the API's scope list.
 */

/** Role a key is bound to. Admin = org-wide governance, agent = operational. */
export type ApiKeyRole = 'admin' | 'agent' | 'platform';

/**
 * What a key is owned BY, which is not the same set as what it can DO.
 * An admin key is owned by an org, so `role: 'admin'` pairs with
 * `ownerType: 'org'`; there is no `'admin'` owner and no `'org'` role.
 * The two fields have different types so that the ordinary admin-key create
 * (`ownerType: 'org'`) compiles and `ownerType: 'admin'`, which the Server
 * rejects, does not.
 */
export type KeyOwnerType = 'org' | 'agent' | 'platform';

export const Scopes = {
  // Record lifecycle
  RECORDS_READ: 'records:read',
  RECORDS_WRITE: 'records:write',

  // Completions
  COMPLETIONS_READ: 'completions:read',
  COMPLETIONS_WRITE: 'completions:write',

  // Permits. `permits:approve` decides a permit (approve, deny, revoke);
  // `permits:redeem` lets the agent that created one use it.
  PERMITS_APPROVE: 'permits:approve',
  PERMITS_REDEEM: 'permits:redeem',

  // Webhooks
  WEBHOOKS_READ: 'webhooks:read',
  WEBHOOKS_MANAGE: 'webhooks:manage',

  // Audit & compliance
  AUDIT_READ: 'audit:read',
  COMPLIANCE_READ: 'compliance:read',
  COMPLIANCE_WRITE: 'compliance:write',

  // Agents
  AGENTS_READ: 'agents:read',
  // Writes the caller's own agent row: its descriptive fields, external
  // references and capability declaration. `agents:manage` implies it
  // (see `ScopeImplications`).
  AGENTS_SELF: 'agents:self',
  AGENTS_MANAGE: 'agents:manage',

  // Disputes. `disputes:read` views a dispute; `disputes:write` opens one,
  // adds evidence, withdraws and resolves.
  DISPUTES_READ: 'disputes:read',
  DISPUTES_WRITE: 'disputes:write',

  // Events & drift
  EVENTS_READ: 'events:read',
  DRIFT_READ: 'drift:read',

  // Schemas
  SCHEMAS_READ: 'schemas:read',
  SCHEMAS_WRITE: 'schemas:write',
  SCHEMAS_ADMIN: 'schemas:admin',

  // Administration
  ADMIN_KEYS: 'admin:keys',
  ADMIN_SYSTEM: 'admin:system',
  ADMIN_BACKFILL: 'admin:backfill',
} as const;

export type Scope = (typeof Scopes)[keyof typeof Scopes];

/**
 * Scopes a held scope carries with it (`scopeImplications` on
 * `GET /v1/scope-profiles`). A key holding the key of an entry holds every
 * scope it lists on every scope check, though its stored list does not name
 * them.
 */
export const ScopeImplications: Readonly<Partial<Record<Scope, readonly Scope[]>>> = {
  [Scopes.AGENTS_MANAGE]: [Scopes.AGENTS_SELF],
};

/** Scope profile definition (mirrors an entry of the Server's scope profiles). */
export interface ScopeProfile {
  name: string;
  description: string;
  /** Roles permitted to use this profile. */
  allowedRoles: readonly ApiKeyRole[];
  scopes: readonly Scope[];
}

/**
 * Pre-defined scope profiles: one-to-one with the Server's scope profiles (`GET /v1/scope-profiles`).
 *
 * Admin profiles require role='admin'; agent profiles require role='agent'.
 * Platform keys bypass scope profiles entirely.
 */
export const ScopeProfiles: Record<string, ScopeProfile> = {
  'admin-observer': {
    name: 'admin-observer',
    description: 'Read-only admin; audit, compliance, events, disputes, drift, schemas, webhooks, records, completions',
    allowedRoles: ['admin'],
    scopes: [
      Scopes.AUDIT_READ,
      Scopes.COMPLIANCE_READ,
      Scopes.EVENTS_READ,
      Scopes.DISPUTES_READ,
      Scopes.DRIFT_READ,
      Scopes.SCHEMAS_READ,
      Scopes.WEBHOOKS_READ,
      Scopes.RECORDS_READ,
      Scopes.COMPLETIONS_READ,
    ],
  },
  'admin-standard': {
    name: 'admin-standard',
    description:
      'Default admin for an org: manages agents, webhooks, API keys and the org\'s own Types, acts on any record in the org, ' +
      'and reads audit and compliance data. Cannot manage platform-level Types or other orgs; use admin-schema for ' +
      'platform-level Type authority. It holds permits:approve and permits:redeem so that it can mint approver and ' +
      'checker keys; permits:approve also lets the admin key itself deny and revoke any permit in the org, but not ' +
      'approve one: an admin key carries no identity to compare with the party that asked, so an approval takes an ' +
      'agent-approver key or an admin OIDC bearer; and permits:redeem gives it nothing to call, because only the ' +
      'agent that created a permit redeems it.',
    allowedRoles: ['admin'],
    scopes: [
      Scopes.AUDIT_READ,
      Scopes.COMPLIANCE_READ,
      Scopes.COMPLIANCE_WRITE,
      Scopes.EVENTS_READ,
      Scopes.DISPUTES_READ,
      Scopes.DISPUTES_WRITE,
      Scopes.DRIFT_READ,
      Scopes.SCHEMAS_READ,
      Scopes.SCHEMAS_WRITE,
      Scopes.WEBHOOKS_READ,
      Scopes.WEBHOOKS_MANAGE,
      Scopes.AGENTS_READ,
      Scopes.AGENTS_MANAGE,
      Scopes.ADMIN_KEYS,
      Scopes.ADMIN_SYSTEM,
      Scopes.RECORDS_READ,
      Scopes.RECORDS_WRITE,
      Scopes.COMPLETIONS_READ,
      Scopes.COMPLETIONS_WRITE,
      Scopes.PERMITS_APPROVE,
      Scopes.PERMITS_REDEEM,
    ],
  },
  'admin-iac': {
    name: 'admin-iac',
    description:
      'Infrastructure provisioning for a pipeline: manages agents, webhooks and API keys, and registers and manages ' +
      'the org\'s own Types, including testing a payload against a Type. Cannot reach platform-level Types or other orgs.',
    allowedRoles: ['admin'],
    // A pipeline reconciles: it reads what exists before it writes, so each
    // manage scope travels with its read.
    scopes: [
      Scopes.ADMIN_KEYS,
      Scopes.AGENTS_READ,
      Scopes.AGENTS_MANAGE,
      Scopes.WEBHOOKS_READ,
      Scopes.WEBHOOKS_MANAGE,
      Scopes.SCHEMAS_READ,
      Scopes.SCHEMAS_WRITE,
    ],
  },
  'admin-schema': {
    name: 'admin-schema',
    description:
      'Type registry management: create, version, disable and enable Types, including platform-level Types. ' +
      'For operators who manage the Type catalogue and need nothing else.',
    allowedRoles: ['admin'],
    scopes: [Scopes.SCHEMAS_READ, Scopes.SCHEMAS_WRITE, Scopes.SCHEMAS_ADMIN],
  },
  'agent-full': {
    name: 'agent-full',
    description:
      'Full agent; record lifecycle, completions, disputes, events, schemas, self-audit of own records, ' +
      'self-introspection of own drift, and writes to its own agent row (agentClass, ownerRef, orgUnit, ' +
      'description, agentCardUrl; external references; capability declaration; never the oidcIss/oidcSub binding)',
    allowedRoles: ['agent'],
    scopes: [
      Scopes.RECORDS_READ,
      Scopes.RECORDS_WRITE,
      Scopes.COMPLETIONS_READ,
      Scopes.COMPLETIONS_WRITE,
      Scopes.AGENTS_READ,
      Scopes.AGENTS_SELF,
      Scopes.DISPUTES_READ,
      Scopes.DISPUTES_WRITE,
      Scopes.EVENTS_READ,
      Scopes.SCHEMAS_READ,
      Scopes.AUDIT_READ,
      Scopes.COMPLIANCE_READ,
      Scopes.DRIFT_READ,
    ],
  },
  'agent-readonly': {
    name: 'agent-readonly',
    description: 'Read-only agent; view own records, completions, and audit trail',
    allowedRoles: ['agent'],
    scopes: [Scopes.RECORDS_READ, Scopes.COMPLETIONS_READ, Scopes.AUDIT_READ, Scopes.COMPLIANCE_READ],
  },
  'agent-performer-only': {
    name: 'agent-performer-only',
    description:
      'Performer agent; can deliver completions, read records, and self-audit, but cannot be principal of new records. ' +
      'It does not carry records:write, so it cannot accept or reject a proposal (POST /v1/records/{id}/accept or /reject): ' +
      'it performs records that reach it already ACTIVE (autoActivate, or activated by the principal). ' +
      'A performer that must consent to proposals needs agent-full, or custom scopes that add records:write.',
    allowedRoles: ['agent'],
    scopes: [
      Scopes.RECORDS_READ,
      Scopes.COMPLETIONS_READ,
      Scopes.COMPLETIONS_WRITE,
      Scopes.SCHEMAS_READ,
      Scopes.AUDIT_READ,
      Scopes.COMPLIANCE_READ,
    ],
  },
  'agent-approver': {
    name: 'agent-approver',
    description:
      'Approver; reads and lists the permits of its org (GET /v1/records/search?awaitingActor=approver is its queue, ' +
      'or ListTasks over A2A with the filter `awaitingActor = "approver"`) and approves, denies or revokes them, over ' +
      'REST or A2A. It is party to none of them, and reads no record that is not a permit. It cannot approve a permit ' +
      'its own agent created or asked for. Each permit it opens is logged as a read by a non-party.',
    allowedRoles: ['agent'],
    scopes: [Scopes.RECORDS_READ, Scopes.PERMITS_APPROVE],
  },
  'agent-checker': {
    name: 'agent-checker',
    description:
      'Checker in front of an action, such as a gateway; creates a permit for each action a requester proposes, reads ' +
      'and searches the records it created, redeems an approved permit just before the action runs, and revokes one ' +
      'it no longer needs. It cannot approve.',
    allowedRoles: ['agent'],
    scopes: [Scopes.RECORDS_READ, Scopes.RECORDS_WRITE, Scopes.PERMITS_REDEEM],
  },
};

/** Union of the 9 known profile names, open-ended for forward compatibility. */
export type ScopeProfileName =
  | 'admin-observer'
  | 'admin-standard'
  | 'admin-iac'
  | 'admin-schema'
  | 'agent-full'
  | 'agent-readonly'
  | 'agent-performer-only'
  | 'agent-approver'
  | 'agent-checker'
  | (string & {});
