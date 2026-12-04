/**
 * Integration test: validate SDK response shapes against a live API.
 *
 * Calls real API endpoints and verifies the returned objects have the
 * expected shape (fields exist, correct types, pagination works).
 * Auto-skips when the API is unreachable.
 *
 * Environment:
 *   AGLEDGER_TEST_API_URL  - API base URL (default: http://localhost:3001)
 *   AGLEDGER_TEST_API_KEY  - Admin API key with standard scopes
 *   AGLEDGER_TEST_AGENT_KEY - Agent API key (optional; enables agent-side tests)
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { AgledgerClient } from '../client.js';
import { AgledgerApiError } from '../errors.js';
import { oidcCertCredential } from '../auth/oidc-cert.js';
import type { Listing, Page } from '../types.js';

const API_URL = process.env['AGLEDGER_TEST_API_URL'] || 'http://localhost:3001';
const API_KEY = process.env['AGLEDGER_TEST_API_KEY'] || '';
const AGENT_KEY = process.env['AGLEDGER_TEST_AGENT_KEY'] || '';
// Vault reads are platform-tier, above an org admin key.
const PLATFORM_KEY = process.env['AGLEDGER_PLATFORM_KEY'] || '';

async function isApiReachable(): Promise<boolean> {
  try {
    const res = await fetch(`${API_URL}/health`, { signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch {
    return false;
  }
}

describe('SDK integration: response shape validation', async () => {
  const reachable = await isApiReachable();
  if (!reachable || !API_KEY) {
    it.skip('API not reachable or AGLEDGER_TEST_API_KEY not set', () => {});
    return;
  }

  let client: AgledgerClient;
  let createdRecordId: string | undefined;
  const platformClient = (): AgledgerClient =>
    new AgledgerClient({ apiKey: PLATFORM_KEY, baseUrl: API_URL });

  beforeAll(() => {
    client = new AgledgerClient({ apiKey: API_KEY, baseUrl: API_URL });
  });

  /**
   * Resolve an agent id from whichever key we were handed. `/v1/auth/me`
   * reports the agent as `ownerId` + `ownerType: 'agent'`; an admin key owns an
   * org, so fall back to the agent key when one is configured.
   */
  // Cached: `/v1/auth/me` is rate-capped per key, and most tests need the id.
  let agentId: Promise<string | undefined> | undefined;
  function resolveAgentId(): Promise<string | undefined> {
    agentId ??= (async () => {
      const me = await client.auth.getMe();
      if (me.ownerType === 'agent') return me.ownerId;
      if (!AGENT_KEY) return undefined;
      const agentMe = await new AgledgerClient({ apiKey: AGENT_KEY, baseUrl: API_URL }).auth.getMe();
      return agentMe.ownerType === 'agent' ? agentMe.ownerId : undefined;
    })();
    return agentId;
  }

  // --- Helper: assert Page<T> shape ---
  function assertPage<T>(page: Page<T>, label: string): void {
    expect(page, `${label}: null response`).toBeDefined();
    expect(Array.isArray(page.data), `${label}: data is not an array`).toBe(true);
    expect(typeof page.hasMore, `${label}: hasMore is not boolean`).toBe('boolean');
  }

  // --- Health ---

  it('health.check() returns { status, version, timestamp }', async () => {
    const h = await client.health.check();
    expect(h.status).toBe('ok');
    expect(typeof h.version).toBe('string');
    expect(typeof h.timestamp).toBe('string');
  });

  // --- Schemas ---

  it('schemas.list() returns Page of Types', async () => {
    const page = await client.schemas.list();
    assertPage(page, 'schemas.list');
    expect(page.data.length).toBeGreaterThan(0);
  });

  it('schemas.get() returns schema with recordSchema + completionSchema', async () => {
    const schema = await client.schemas.get('notarize-generic-v1');
    expect(schema.type).toBe('notarize-generic-v1');
    expect(schema.recordSchema).toBeDefined();
    expect(schema.completionSchema).toBeDefined();
  });

  it('schemas.metaSchema() returns meta-schema object', async () => {
    const meta = await client.schemas.metaSchema();
    expect(meta).toBeDefined();
    expect(typeof meta).toBe('object');
  });

  it('schemas.blank() returns blank template', async () => {
    const template = await client.schemas.blank();
    expect(template).toBeDefined();
    expect(typeof template).toBe('object');
  });

  // --- Records ---

  it('records.search() returns Page<Record>', async () => {
    const page = await client.records.search({ limit: 5 });
    assertPage(page, 'records.search');
  });

  it('record lifecycle: create → get → cancel', async () => {
    // Create (admin must name a principal)
    // The agent id is `ownerId` when `ownerType === 'agent'`. This used to read
    // a phantom `me.agentId`, which is always undefined, so the whole test
    // silently returned here instead of exercising the create flow.
    const principalId = await resolveAgentId();
    if (!principalId) return;
    const record = await client.records.create({
      principalAgentId: principalId,
      type: 'principal-gate-generic-v1',
      contractVersion: '1',
      platform: 'integration-test',
      criteria: { summary: 'integration-test lifecycle record' },
    });
    createdRecordId = record.id;
    expect(typeof record.id).toBe('string');
    expect(record.type).toBe('principal-gate-generic-v1');
    expect(record.status).toBe('CREATED');
    expect(typeof record.createdAt).toBe('string');
    expect(record.signedStatement).toBeDefined();

    // Get
    const fetched = await client.records.get(record.id);
    expect(fetched.id).toBe(record.id);

    // Register then Activate
    await client.records.transition(record.id, 'register');
    const activated = await client.records.transition(record.id, 'activate');
    expect(activated.status).toBe('ACTIVE');

    // Cancel
    const cancelled = await client.records.cancel(record.id, 'integration test cleanup');
    expect(cancelled.status).toBe('CANCELLED');
    createdRecordId = undefined;
  });

  // A notarize-only Record has no gate and no completion phase, so the Server
  // sends its gate mode and caps as null rather than leaving them out.
  it('a notarize-only Record reads gateMode, maxRevisions and maxDisputes as null', async () => {
    const principalId = await resolveAgentId();
    if (!principalId) return;
    const record = await client.records.create({
      principalAgentId: principalId,
      type: 'notarize-generic-v1',
      criteria: { summary: 'integration-test notarize-only record' },
    });
    expect(record.status).toBe('RECORDED');
    const fetched = await client.records.get(record.id);
    expect(fetched.gateMode).toBeNull();
    expect(fetched.maxRevisions).toBeNull();
    expect(fetched.maxDisputes).toBeNull();
    expect((await client.gate.getStatus(record.id)).gateMode).toBeNull();
  });

  it('a notarize-only create carrying a gate field is refused with inapplicableFields', async () => {
    const principalId = await resolveAgentId();
    if (!principalId) return;
    const err = await client.records
      .create({
        principalAgentId: principalId,
        type: 'notarize-generic-v1',
        criteria: { summary: 'integration-test refused notarize-only record' },
        maxRevisions: 2,
      })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AgledgerApiError);
    expect((err as AgledgerApiError).inapplicableFields).toContain('maxRevisions');
  });

  it('schemas.import_() takes a getManifest() response whole, and the Server checks its digest', async () => {
    // getManifest() refuses the reserved `local` publisher, so import a fresh
    // third-party manifest first and round-trip that.
    const type = `itest-import-${Date.now()}`;
    const manifest = {
      manifestVersion: '1.0',
      publisher: 'itest',
      type,
      version: '1.0.0',
      recordSchema: { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'] },
    };
    const first = await client.schemas.import_(manifest);
    const exported = await client.schemas.getManifest(type, { publisher: 'itest' });
    expect(exported.manifestDigest).toBe(first.manifestDigest);
    const again = await client.schemas.import_(exported);
    expect(again.manifestDigest).toBe(exported.manifestDigest);
    const wrong = await client.schemas
      .import_({ ...exported, manifestDigest: 'sha256:' + '0'.repeat(64) })
      .catch((e: unknown) => e);
    expect(wrong).toBeInstanceOf(AgledgerApiError);
    expect((wrong as AgledgerApiError).status).toBe(400);
  });

  it('discovery.getFederationKeys() returns the key history document', async () => {
    const history = await client.discovery.getFederationKeys();
    expect(typeof history.statementDomain).toBe('string');
    expect(Array.isArray(history.keys)).toBe(true);
    expect(Array.isArray(history.statements)).toBe(true);
  });

  // --- Completions (agent-side) ---

  it('record + completion lifecycle: create → submit completion → get completion', async () => {
    if (!AGENT_KEY) return;
    const agentClient = new AgledgerClient({ apiKey: AGENT_KEY, baseUrl: API_URL });
    const record = await agentClient.records.create({
      type: 'principal-gate-generic-v1',
      contractVersion: '1',
      platform: 'integration-test',
      criteria: { summary: 'integration-test completion flow' },
      autoActivate: true,
    });
    createdRecordId = record.id;

    // Submit completion
    const completion = await agentClient.completions.submit(record.id, {
      evidence: { summary: 'query result', deliverableUrl: 'https://example.com/report' },
    });
    expect(typeof completion.id).toBe('string');
    expect(completion.recordId).toBe(record.id);

    // Get completion
    const fetched = await agentClient.completions.get(record.id, completion.id);
    expect(fetched.id).toBe(completion.id);

    // List completions
    const page = await agentClient.completions.list(record.id);
    assertPage(page, 'completions.list');
    expect(page.data.length).toBeGreaterThanOrEqual(1);

    try {
      await agentClient.records.cancel(record.id, 'integration test cleanup');
    } catch { /* OK: record may be in non-cancellable state */ }
    createdRecordId = undefined;
  });

  // --- Agent drift ---

  it('drift.getAgent() returns the two windows and the change', async () => {
    const agentId = await resolveAgentId();
    if (!agentId) return;
    const drift = await client.drift.getAgent(agentId);
    expect(drift.agentId).toBe(agentId);
    expect(drift.window.days).toBe(7);
    expect(typeof drift.overall.current.records).toBe('number');
    expect(typeof drift.overall.baseline.records).toBe('number');
    expect(drift.overall.change.records).toBe(drift.overall.current.records - drift.overall.baseline.records);
    expect(Array.isArray(drift.byType)).toBe(true);
  });

  it('drift.listFleet() pages the org with the window beside the rows', async () => {
    const page = await client.drift.listFleet({ limit: 5 });
    assertPage(page, 'drift.listFleet');
    expect(page.window.days).toBe(7);
  });

  it('drift.getAgentHistory() returns a Page', async () => {
    const agentId = await resolveAgentId();
    if (!agentId) return;
    const page = await client.drift.getAgentHistory(agentId, { limit: 5 });
    assertPage(page, 'drift.getAgentHistory');
  });

  // --- Verification Keys ---

  it('verificationKeys.list() returns keys', async () => {
    const result = await client.verificationKeys.list();
    expect(result).toBeDefined();
  });

  // --- Events ---

  it('events.list() returns Page of events', async () => {
    const page = await client.events.list({ since: '2026-01-01T00:00:00Z', limit: 5 });
    assertPage(page, 'events.list');
  });

  // --- Conformance ---

  it('discovery.getConformance() returns capabilities + version', async () => {
    const conf = await client.discovery.getConformance();
    expect(conf).toBeDefined();
    expect(typeof conf.version).toBe('string');
    expect(typeof conf.capabilities).toBe('object');
    expect(Array.isArray(conf.settlementSignals)).toBe(true);
  });
  // --- Declared shape vs wire shape -------------------------------------
  //
  // Four methods were typed as returning a BARE ARRAY while the API has
  // always sent a Page envelope ({data, total, hasMore, nextCursor}). The
  // type made the obvious consumer loop typecheck and then throw at runtime,
  // and no mocked test could see it because the mocks were written from the
  // same wrong assumption. These assert against the live wire.

  // Four routes send {data, total} with no cursor. The page helper used to
  // add hasMore: false and nextCursor: null to each, fields the Server never
  // sent, so these assert the envelope is the route's own.
  function assertListing<T>(list: Listing<T>, label: string): void {
    expect(Array.isArray(list.data), `${label}: data is not an array`).toBe(true);
    expect(typeof list.total, `${label}: total is not a number`).toBe('number');
    expect('hasMore' in list, `${label}: invented hasMore`).toBe(false);
    expect('nextCursor' in list, `${label}: invented nextCursor`).toBe(false);
  }

  it('discovery.getScopeProfiles() returns data and total, with no cursor', async () => {
    const list = await client.discovery.getScopeProfiles();
    assertListing(list, 'discovery.getScopeProfiles');
    expect(list.data.length).toBeGreaterThan(0);
  });

  it('admin.vault.signingKeys.list() returns data, total and signer, with no cursor', async () => {
    // The route is not paginated: it answers {data, total, signer}, and the
    // page helper used to invent hasMore/nextCursor while dropping signer.
    if (!PLATFORM_KEY) return;
    const list = await platformClient().admin.vault.signingKeys.list();
    expect(Array.isArray(list.data)).toBe(true);
    expect(typeof list.total).toBe('number');
    expect(['local', 'aws-kms']).toContain(list.signer.backend);
    expect('hasMore' in list).toBe(false);
  });

  it('admin.vault.anchors.list() requires recordId and returns data and total, with no cursor', async () => {
    if (!PLATFORM_KEY || !createdRecordId) return;
    const list = await platformClient().admin.vault.anchors.list({ recordId: createdRecordId });
    assertListing(list, 'admin.vault.anchors.list');
  });

  it('admin.listRateLimitExemptions() returns data and total, with no cursor', async () => {
    if (!PLATFORM_KEY) return;
    const list = await platformClient().admin.listRateLimitExemptions();
    assertListing(list, 'admin.listRateLimitExemptions');
  });

  it('admin.getFleetCapabilities() returns data and total, with no cursor', async () => {
    if (!PLATFORM_KEY) return;
    const list = await platformClient().admin.getFleetCapabilities();
    assertListing(list, 'admin.getFleetCapabilities');
  });

  // The SDK typed this as `{ imported: number, recordIds: string[] }` through
  // 1.7.0 while the API had always answered `{ source, count, imported[] }`.
  // Only a live call catches that: the unit test mocked the invented shape.
  it('admin.records.import() returns count + imported[], not a count and recordIds', async () => {
    if (!PLATFORM_KEY) return;
    const agentId = await resolveAgentId();
    const orgId = (await client.auth.getMe()).orgId;
    if (!agentId || !orgId) return;

    const result = await platformClient().admin.records.import({
      orgId,
      source: 'sdk-integration',
      records: [{
        principalAgentId: agentId,
        type: 'principal-gate-generic-v1',
        platform: 'sdk-integration',
        criteria: { summary: 'integration-test backfill' },
        terminalStatus: 'FULFILLED',
        createdAt: '2026-01-01T00:00:00.000Z',
        fulfilledAt: '2026-01-02T00:00:00.000Z',
      }],
    });
    expect(typeof result.count).toBe('number');
    expect(Array.isArray(result.imported)).toBe(true);
    expect(result.imported[0]).toMatchObject({
      index: expect.any(Number),
      recordId: expect.any(String),
      chainPosition: expect.any(Number),
    });
    expect(result).not.toHaveProperty('recordIds');

    // An imported Record binds a publisher; `null` is federation-only now.
    const row = await platformClient().records.get(result.imported[0]!.recordId);
    expect(row.publisher).toBeTruthy();
    expect(row.schemaUrl).toContain('publisher=');
  });

  // Through 1.11.0 `AdminApiKey` declared `id`, `environment`, `rateLimitTier`,
  // `prefix` and `scopeProfile`, none of which the listing has ever carried:
  // the key's id is `keyId`. Mocks agreed with the invented shape.
  it('admin.listApiKeys() rows carry keyId and the revocation fields, nothing invented', async () => {
    const me = await client.auth.getMe();
    const page = await client.admin.listApiKeys({ ownerId: me.ownerId, limit: 5 });
    assertPage(page, 'admin.listApiKeys');
    const row = page.data[0];
    expect(row).toBeDefined();
    expect(typeof row!.keyId).toBe('string');
    for (const phantom of ['id', 'environment', 'rateLimitTier', 'prefix']) {
      expect(row, phantom).not.toHaveProperty(phantom);
    }
    // Served again since API 2.0, null on a key minted with explicit scopes.
    expect(row).toHaveProperty('scopeProfile');
    expect(row).toHaveProperty('revokedAt');
    expect(row).toHaveProperty('rotatedFromKeyId');
  });

  it('discovery.getConformance() reports license state without a platform key', async () => {
    const conformance = await client.discovery.getConformance();
    expect(typeof conformance.license?.validity).toBe('string');
    expect(typeof conformance.license?.escalated).toBe('boolean');
  });

  // Needs a trusted issuer registered for the IdP behind the URL, with
  // `appliesTo: agent` and a way to bind the subject (auto-provisioning or a
  // claim mapping). Skipped silently otherwise, so check the timing: a real
  // exchange plus a record write takes tens of milliseconds, not one.
  it('oidcCertCredential exchanges, and the chain entry seals the body signature', async () => {
    const tokenUrl = process.env['AGLEDGER_TEST_OIDC_TOKEN_URL'];
    if (!tokenUrl) return;
    const agent = new AgledgerClient({
      baseUrl: API_URL,
      bearerToken: oidcCertCredential({ getOidcToken: async () => (await fetch(tokenUrl)).text() }),
    });
    const me = await agent.auth.getMe();
    expect(me.authType).toBe('ephemeral_cert');
    const record = await agent.records.create({
      type: 'notarize-generic-v1',
      criteria: { summary: 'sdk integration: signed by the cert key' },
    });
    const exported = await client.records.getAuditExport(record.id);
    // The entry's payload is the in-toto predicate body.
    const onBehalfOf = (exported.entries[0]!.payload as {
      on_behalf_of?: { agent_signature?: { alg?: string; content_hash?: string } };
    }).on_behalf_of;
    // The credential binds a P-384 key unless keyAlgorithm names an ML-DSA one.
    expect(onBehalfOf?.agent_signature?.alg).toBe('ES384');
    expect(onBehalfOf?.agent_signature?.content_hash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});
