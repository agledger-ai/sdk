import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, expectTypeOf } from 'vitest';
import type {
  AdminRecordSummary,
  FederationLegErrorReason,
  GateMode,
  PermitRequester,
  ProvisioningStatus,
  SchemaApproval,
  SchemaLifecycle,
  SchemaListItem,
  SchemaQuickStart,
  SignalRelayResult,
  UpdateTrustedIssuerParams,
} from '../index.js';

describe('fields and values the Server serves after 4.1.0', () => {
  it('types a permit Type on the catalog and its quick start', () => {
    expectTypeOf<SchemaListItem['lifecycle']>().toEqualTypeOf<SchemaLifecycle | undefined>();
    expectTypeOf<SchemaListItem['approval']>().toEqualTypeOf<SchemaApproval | null | undefined>();
    expectTypeOf<SchemaQuickStart['requestedBy']>().toEqualTypeOf<PermitRequester | undefined>();
  });

  it('types the provisioning, admin record and trusted issuer changes', () => {
    expectTypeOf<NonNullable<ProvisioningStatus['managed']>['gatePolicies']>().toEqualTypeOf<number | undefined>();
    expectTypeOf<AdminRecordSummary['gateMode']>().toEqualTypeOf<GateMode | null | undefined>();
    expectTypeOf<UpdateTrustedIssuerParams['subjectAllowlistAdd']>().toEqualTypeOf<string[] | undefined>();
    expectTypeOf<UpdateTrustedIssuerParams['subjectAllowlistRemove']>().toEqualTypeOf<string[] | undefined>();
  });

  it('names the new federation reasons', () => {
    expectTypeOf<'ack_signature_invalid'>().toExtend<FederationLegErrorReason>();
    expectTypeOf<'same_state'>().toExtend<NonNullable<SignalRelayResult['reason']>>();
  });
});

describe('README examples', () => {
  it('give every client a baseUrl, which the constructor requires', () => {
    const readme = readFileSync(resolve(import.meta.dirname, '../../README.md'), 'utf8');
    const blocks = [...readme.matchAll(/```(?:ts|typescript)\n([\s\S]*?)```/g)].map((m) => m[1]);
    const calls = blocks.flatMap((b) => b.split('new AgledgerClient(').slice(1).map((c) => c.slice(0, c.indexOf('\n});') + 1 || c.indexOf('\n'))));
    expect(calls.length).toBeGreaterThan(5);
    for (const call of calls) expect(call).toContain('baseUrl');
  });
});

describe('actionDigest over parsed JSON', () => {
  it('gives a body with a __proto__ member its own digest', async () => {
    const { actionDigest } = await import('../index.js');
    const plain = JSON.parse('{"action":"ledger.transfer","target":"t","parameters":{"amount":1}}') as Record<string, unknown>;
    const loaded = JSON.parse('{"action":"ledger.transfer","target":"t","parameters":{"amount":1,"__proto__":{"to":"attacker"}}}') as Record<string, unknown>;
    expect(actionDigest(loaded)).not.toBe(actionDigest(plain));
    expect(actionDigest({ n: new Number(999999) })).toBe(actionDigest({ n: 999999 }));
  });
});
