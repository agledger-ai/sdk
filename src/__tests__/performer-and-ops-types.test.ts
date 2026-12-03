import { describe, it, expect, expectTypeOf } from 'vitest';
import type {
  AccountProfile,
  AdminEphemeralCert,
  BackupHealth,
  EventType,
  FederationPeer,
  OpsSummary,
  OrgAdminRead,
  PerformerResponseKind,
  RecordIntegrity,
  RecordRow,
  RecordRowCompact,
  RecordSchemaBinding,
  ScopeProfileList,
  SchemaDiffChange,
  SchemaVersionDetail,
  WebhookEventType,
  Webhook,
  RecordStatus,
} from '../types.js';
import { Scopes, ScopeProfiles, ScopeImplications } from '../scopes.js';

describe('performer decline and response', () => {
  it('a Record reads both as optional and nullable', () => {
    expectTypeOf<RecordRow['performerDecline']>().toEqualTypeOf<
      { declinedFrom: RecordStatus; reason: string | null; declinedAt: string } | null | undefined
    >();
    expectTypeOf<RecordRow['performerResponse']>().toEqualTypeOf<
      { response: PerformerResponseKind; statement: string | null; respondedAt: string } | null | undefined
    >();
    expectTypeOf<NonNullable<RecordRowCompact['performerDecline']>['reason']>().toEqualTypeOf<string | null>();
  });

  it('integrity carries the content and schema bindings as required', () => {
    expectTypeOf<RecordIntegrity['contentBinding']>().toEqualTypeOf<{ verified: number; unbound: number }>();
    expectTypeOf<RecordIntegrity['schemaBinding']>().toEqualTypeOf<RecordSchemaBinding>();
  });

  it('the three new event types are accepted for subscription and query', () => {
    for (const t of ['record.declined', 'record.federation_declined', 'record.performer_responded'] as const) {
      expectTypeOf(t).toExtend<WebhookEventType>();
      expectTypeOf(t).toExtend<EventType>();
    }
  });
});

describe('operations and identity shapes', () => {
  it('reads what the Server now serves', () => {
    expectTypeOf<OrgAdminRead['callerKeyId']>().toEqualTypeOf<string | null>();
    expectTypeOf<OpsSummary['backup']>().toEqualTypeOf<BackupHealth>();
    expectTypeOf<OpsSummary['secretRotation']['apiKeys']['active']>().toEqualTypeOf<number | null>();
    expectTypeOf<OpsSummary['webhooks']['ownerDeactivated']>().toEqualTypeOf<number>();
    expectTypeOf<FederationPeer['pausedBy']>().toEqualTypeOf<
      { keyId: string; role: string; oidcIss?: string; oidcSub?: string } | null
    >();
    expectTypeOf<Webhook['ownerDeactivated']>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<SchemaVersionDetail['versionDisabled']>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<SchemaDiffChange['breaksBackward']>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<AccountProfile['impliedScopes']>().toEqualTypeOf<string[] | undefined>();
    expectTypeOf<ScopeProfileList['scopeImplications']>().toEqualTypeOf<Array<{ scope: string; implies: string[] }>>();
    expectTypeOf<AdminEphemeralCert['status']>().toEqualTypeOf<'active' | 'expired' | 'revoked'>();
  });

  it('agents:manage implies agents:self, and agent-full holds it', () => {
    expect(ScopeImplications[Scopes.AGENTS_MANAGE]).toEqual([Scopes.AGENTS_SELF]);
    expect(ScopeProfiles['agent-full']!.scopes).toContain(Scopes.AGENTS_SELF);
    expect(ScopeProfiles['admin-standard']!.scopes).not.toContain(Scopes.AGENTS_SELF);
  });
});
