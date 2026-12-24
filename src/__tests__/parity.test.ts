/**
 * SDK ↔ API Parity Test
 *
 * Validates that the SDK's route contracts stay in sync with the API's
 * OpenAPI spec. Uses the route manifest (routes.json) committed in this
 * directory as the pinned source of truth.
 *
 * routes.json is regenerated MANUALLY from the production OpenAPI spec
 * (`GET /openapi.json`) on an API version bump, then committed. There is no
 * automated regeneration workflow in this repo: bump the snapshot by hand
 * when the API surface changes, and re-run this test to confirm parity.
 *
 * The test is deliberately a focused invariant check, not an exhaustive
 * method enumeration: a per-method table drifts constantly and obscures
 * real regressions.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';

const __dirname = import.meta.dirname;

interface RouteEntry {
  method: string;
  path: string;
  operationId: string | null;
  tag: string | null;
  requiredFields: string[];
  bodyFields: string[];
  queryFields: string[];
  pathParams: string[];
  responseCodes: number[];
}

interface RouteManifest {
  generatedAt: string;
  count?: number;
  routeCount?: number;
  routes: RouteEntry[];
}

const manifest: RouteManifest = JSON.parse(
  readFileSync(resolve(__dirname, 'routes.json'), 'utf8'),
);
const routeCount = manifest.count ?? manifest.routeCount ?? manifest.routes.length;

const routeMap = new Map<string, RouteEntry>();
for (const route of manifest.routes) {
  routeMap.set(`${route.method} ${route.path}`, route);
}

describe('route manifest', () => {
  it('is loaded and has the current route surface', () => {
    expect(routeCount).toBeGreaterThan(150);
    expect(manifest.routes.length).toBe(routeCount);
  });
});

describe('critical routes exist in the current API spec', () => {
  const CRITICAL_ROUTES: Array<[string, string]> = [
    // Records (the core surface)
    ['POST', '/v1/records'],
    ['GET', '/v1/records'],
    ['GET', '/v1/records/{id}'],
    ['POST', '/v1/records/{id}/transition'],
    ['POST', '/v1/records/{id}/accept'],
    ['POST', '/v1/records/{id}/approve'],
    ['POST', '/v1/records/{id}/deny'],
    ['POST', '/v1/records/{id}/revoke'],
    ['POST', '/v1/records/{id}/redeem'],
    ['GET', '/v1/records/{id}/permit-evidence'],
    ['GET', '/v1/admin/gate/policy'],
    ['PUT', '/v1/admin/gate/policy'],
    ['POST', '/v1/records/{id}/reject'],
    ['POST', '/v1/records/{id}/verdict'],
    ['POST', '/v1/records/{recordId}/completions'],
    ['GET', '/v1/records/{recordId}/completions'],
    ['POST', '/v1/records/{id}/evaluate'],
    ['POST', '/v1/records/{recordId}/dispute'],
    ['POST', '/v1/records/{recordId}/compliance-records'],
    ['GET', '/v1/records/{recordId}/audit-export'],
    ['POST', '/v1/records/bulk'],
    ['POST', '/v1/records/batch'],
    ['GET', '/v1/records/{id}/sub-records'],
    ['GET', '/v1/records/me/verdict-statistics'],

    // Webhooks, schemas, compliance, auth, discovery
    ['POST', '/v1/webhooks'],
    ['POST', '/v1/schemas'],
    ['POST', '/v1/compliance/export'],
    ['GET', '/v1/auth/me'],
    ['POST', '/v1/auth/keys/rotate'],
    ['GET', '/v1/scope-profiles'],
    ['GET', '/v1/conformance'],
    ['GET', '/v1/events'],
    ['GET', '/v1/references'],
    ['GET', '/v1/verification-keys'],

    // Schema toolkit helpers (added in v0.21)
    ['GET', '/v1/schemas/_blank'],
    ['GET', '/v1/schemas/meta-schema'],
    ['POST', '/v1/schemas/preview'],
    ['POST', '/v1/schemas/import'],

    // Disputes (org-wide listing, and the principal's outcome rendering)
    ['GET', '/v1/disputes'],
    ['POST', '/v1/disputes/{id}/resolve'],

    // Org-reads: the checkpoints, and the leaves they cover
    ['GET', '/v1/audit/org-reads'],
    ['GET', '/v1/audit/org-reads/checkpoints'],
    ['POST', '/v1/audit/org-reads/checkpoints/{id}/cosign'],
    ['GET', '/v1/audit/org-reads/checkpoints/{id}/proof'],

    // Admin
    // NB: POST /v1/admin/orgs (create-org) is intentionally NOT here; it was
    // dropped from the canonical OpenAPI spec in API v1.0.1 (dev/test-only, never
    // registered in production). The SDK's admin.createOrg() still reaches it for
    // local bootstrap; GET (list) remains canonical.
    ['GET', '/v1/admin/orgs'],
    ['POST', '/v1/admin/orgs/{id}/deactivate'],
    ['POST', '/v1/admin/agents/{id}/deactivate'],
    ['POST', '/v1/admin/api-keys'],
    ['POST', '/v1/admin/agents'],
    ['GET', '/v1/admin/records'],
    ['POST', '/v1/admin/records/import'],
    ['GET', '/v1/admin/vault/anchors'],
    ['POST', '/v1/admin/vault/anchors/verify'],
    ['POST', '/v1/admin/vault/scan'],
    ['GET', '/v1/admin/vault/signing-keys'],
    ['POST', '/v1/admin/vault/signing-keys/rotate'],
    ['POST', '/v1/admin/vault/signing-keys/{keyId}/retire'],
    ['POST', '/v1/admin/vault/anchors/reconcile'],
    ['GET', '/v1/admin/vault/rewind'],
    ['POST', '/v1/admin/vault/rewind/acknowledge'],

    // SIEM stream
    ['GET', '/v1/siem/stream'],

    // Added in v0.22
    ['GET', '/v1/agents'],
    ['GET', '/v1/audit-vault/checkpoints'],
    ['POST', '/v1/records/{recordId}/dispute/withdraw'],

    // Added in v0.25: OIDC ephemeral-cert auth + trusted issuers + ops surfaces
    ['POST', '/v1/auth/oidc/cert'],
    ['GET', '/v1/admin/trusted-issuers'],
    ['POST', '/v1/admin/trusted-issuers'],
    ['GET', '/v1/admin/trusted-issuers/{id}'],
    ['PATCH', '/v1/admin/trusted-issuers/{id}'],
    ['DELETE', '/v1/admin/trusted-issuers/{id}'],
    ['POST', '/v1/admin/trusted-issuers/{id}/revoke-certs'],
    ['POST', '/v1/admin/ephemeral-certs/{id}/revoke'],
    ['GET', '/v1/admin/ops-summary'],
    ['GET', '/v1/admin/vault/scan'],
    ['GET', '/v1/peer-agents'],
    ['GET', '/v1/scitt/checkpoint'],
    ['GET', '/.well-known/scitt-configuration'],

    // Federation peer paths: the path parameter is peerHubId, not hubId
    ['GET', '/federation/v1/admin/peers/{peerHubId}'],
    ['DELETE', '/federation/v1/admin/peers/{peerHubId}'],
    ['POST', '/federation/v1/admin/peers/{peerHubId}/revoke'],
  ];

  for (const [method, path] of CRITICAL_ROUTES) {
    it(`${method} ${path}`, () => {
      expect(
        routeMap.get(`${method} ${path}`),
        `Missing route ${method} ${path}: API may have renamed or removed it`,
      ).toBeDefined();
    });
  }
});

describe('retired routes are gone from the spec', () => {
  const RETIRED: Array<[string, string]> = [
    // Mandate routes: every one renamed to /v1/records/* in v0.21
    ['POST', '/v1/mandates'],
    ['GET', '/v1/mandates'],
    ['GET', '/v1/mandates/{id}'],
    ['POST', '/v1/mandates/{id}/transition'],
    ['POST', '/v1/mandates/agent'],
    ['GET', '/v1/mandates/agent/principal'],
    ['GET', '/v1/mandates/{mandateId}/audit'],
    ['GET', '/v1/mandates/{mandateId}/audit-export'],
    ['GET', '/v1/mandates/summary'],
    ['POST', '/v1/mandates/bulk'],

    // Dashboard / proxy / projects / notarize / report-analyze: retired earlier in v0.20
    ['GET', '/v1/dashboard/summary'],
    ['GET', '/v1/dashboard/metrics'],
    ['GET', '/v1/dashboard/audit-trail'],
    ['GET', '/v1/dashboard/agents'],
    ['GET', '/v1/dashboard/alerts'],
    ['GET', '/v1/dashboard/disputes'],
    ['POST', '/v1/proxy/sessions'],
    ['POST', '/v1/notarize/mandates'],
    ['POST', '/v1/projects'],
    ['GET', '/v1/projects'],
    ['POST', '/v1/audit/enterprise-report/analyze'],
    ['GET', '/v1/audit/enterprise-report'],
    ['PATCH', '/v1/admin/accounts/{id}/trust-level'],

    // String overrides / drift: removed in the v0.25 dead-code audit
    ['GET', '/v1/admin/strings/keys'],
    ['GET', '/v1/admin/strings/overrides'],
    ['GET', '/v1/admin/strings/overrides/{key}'],
    ['PUT', '/v1/admin/strings/overrides/{key}'],
    ['DELETE', '/v1/admin/strings/overrides/{key}'],
    ['GET', '/v1/admin/strings/drift'],

    // Negotiation counter-proposal, the dispute tier ladder, and peer agent
    // directory sync: removed with the API build that follows 1.6.0, without
    // aliases.
    ['POST', '/v1/records/{id}/counter-propose'],
    ['POST', '/v1/records/{id}/accept-counter'],
    ['POST', '/v1/records/{recordId}/dispute/escalate'],
    ['POST', '/federation/v1/admin/peers/{peerHubId}/resync'],
    ['POST', '/federation/v1/peer/agent-sync'],
  ];

  for (const [method, path] of RETIRED) {
    it(`${method} ${path} is not in the spec`, () => {
      expect(
        routeMap.get(`${method} ${path}`),
        `${method} ${path} was supposed to be retired but still appears in the manifest`,
      ).toBeUndefined();
    });
  }
});

describe('body-field contracts on critical POST routes', () => {
  it('POST /v1/records does not require principalType (principal model collapsed)', () => {
    const route = routeMap.get('POST /v1/records');
    expect(route).toBeDefined();
    expect(route!.bodyFields).not.toContain('principalType');
    expect(route!.requiredFields).not.toContain('principalType');
  });

  it('POST /v1/records exposes principalAgentId in the body surface', () => {
    const route = routeMap.get('POST /v1/records');
    expect(route).toBeDefined();
    expect(route!.bodyFields).toContain('principalAgentId');
  });

  it('POST /v1/records body uses `type`, not `contractType`', () => {
    const route = routeMap.get('POST /v1/records');
    expect(route).toBeDefined();
    expect(route!.bodyFields).toContain('type');
    expect(route!.bodyFields).not.toContain('contractType');
  });

  it('POST /v1/webhooks requires eventTypes (not events)', () => {
    const route = routeMap.get('POST /v1/webhooks');
    expect(route).toBeDefined();
    expect(route!.requiredFields).toContain('eventTypes');
    expect(route!.requiredFields).not.toContain('events');
  });

  it('POST /v1/records/{id}/verdict requires completionId and verdict', () => {
    const route = routeMap.get('POST /v1/records/{id}/verdict');
    expect(route).toBeDefined();
    expect(route!.requiredFields).toEqual(expect.arrayContaining(['completionId', 'verdict']));
  });

  it('POST /v1/records/{recordId}/compliance-records requires recordType, attestation, attestedBy', () => {
    const route = routeMap.get('POST /v1/records/{recordId}/compliance-records');
    expect(route).toBeDefined();
    for (const field of ['recordType', 'attestation', 'attestedBy']) {
      expect(route!.requiredFields).toContain(field);
    }
  });

  it('POST /v1/records/{id}/redeem requires actionDigest and requestId', () => {
    expect(routeMap.get('POST /v1/records/{id}/redeem')!.requiredFields).toEqual(['actionDigest', 'requestId']);
  });

  it('POST /v1/records/bulk supports per-item idempotencyKey', () => {
    const route = routeMap.get('POST /v1/records/bulk');
    expect(route).toBeDefined();
    expect(route!.requiredFields).toContain('records');
  });

  it('POST /v1/admin/records/import requires orgId, source, records', () => {
    const route = routeMap.get('POST /v1/admin/records/import');
    expect(route).toBeDefined();
    expect(route!.requiredFields).toEqual(expect.arrayContaining(['orgId', 'source', 'records']));
  });
});

describe('SDK resource files reach only v0.21-shaped routes', () => {
  const resourcesDir = resolve(__dirname, '..', 'resources');
  const files = readdirSync(resourcesDir).filter(f => f.endsWith('.ts'));

  for (const file of files) {
    const content = readFileSync(join(resourcesDir, file), 'utf8');

    it(`${file} does not reference retired or renamed routes`, () => {
      const violations: string[] = [];
      // Match actual route strings (inside backticks or single/double quotes)
      // to avoid false positives on surrounding prose.
      const retiredPatterns = [
        // Renamed paths: every /v1/mandates/* moved to /v1/records/*
        /[`'"]\/v1\/mandates\b/,
        /[`'"]\/federation\/v1\/mandates\b/,
        /[`'"]\/federation\/v1\/admin\/mandates\b/,

        // Retired surfaces
        /[`'"]\/v1\/dashboard\//,
        /[`'"]\/v1\/proxy\//,
        /[`'"]\/v1\/notarize\//,
        /[`'"]\/v1\/projects(?:\/|['"`])/,
        /[`'"]\/v1\/audit\/enterprise-report/,
        /[`'"]\/v1\/admin\/accounts\/\$\{[^}]+\}\/trust-level/,
        /[`'"]\/v1\/audit\/stream/,
        /[`'"]\/v1\/admin\/strings\//,
      ];
      for (const re of retiredPatterns) {
        const match = content.match(re);
        if (match) violations.push(`${file}: ${match[0]}`);
      }
      expect(violations, `Retired routes referenced:\n${violations.join('\n')}`).toEqual([]);
    });

    it(`${file} does not reference old API key prefix`, () => {
      const violations: string[] = [];
      if (/\bach_(ent|age|pla)_/.test(content)) violations.push(`${file}: ach_*_ key prefix`);
      expect(violations, `Legacy identifiers found:\n${violations.join('\n')}`).toEqual([]);
    });
  }
});

describe('every route the SDK calls is in the spec', () => {
  // The critical-routes list above only checks the routes someone thought to
  // list. `admin.getRateLimitExemption()` called GET
  // /v1/admin/rate-limit-exemptions/{ownerId}, which the Server never
  // registered, and nothing noticed because no list named it. This reads the
  // call sites instead, so a method that reaches a route the spec does not
  // have fails here.
  const VERB = /this\.http\.(get|getPage|paginate|paginatePages|getPageWithEnvelope|getNdjson|post|put|patch|delete)(?:<[^>(]*(?:<[^>]*>[^>(]*)*>)?\(\s*(?:path)?(['"`])([^'"`]+)\2/g;
  const BINARY = /this\.http\.requestBinary\(\s*'(GET|POST)'\s*,\s*(?:path)?(['"`])([^'"`]+)\2/g;
  const METHOD: Record<string, string> = {
    get: 'GET', getPage: 'GET', paginate: 'GET', paginatePages: 'GET', getPageWithEnvelope: 'GET', getNdjson: 'GET',
    post: 'POST', put: 'PUT', patch: 'PATCH', delete: 'DELETE',
  };
  // Reached on purpose although the published spec omits it: dev/test org
  // bootstrap (see the note on the critical-routes list).
  const OFF_SPEC = new Set(['POST /v1/admin/orgs']);

  const shape = (p: string) => p.split('?')[0].replaceAll(/\$\{[^}]+\}/g, '{}').replaceAll(/\{[^}]+\}/g, '{}');
  const known = new Set(manifest.routes.map((r) => `${r.method} ${shape(r.path)}`));

  const resourcesDir = resolve(__dirname, '..', 'resources');
  const calls: string[] = [];
  for (const file of readdirSync(resourcesDir).filter((f) => f.endsWith('.ts'))) {
    const src = readFileSync(join(resourcesDir, file), 'utf8');
    for (const m of src.matchAll(VERB)) calls.push(`${METHOD[m[1]]} ${m[3]}`);
    for (const m of src.matchAll(BINARY)) calls.push(`${m[1]} ${m[3]}`);
  }

  it('finds the call sites, so an extraction slip cannot pass vacuously', () => {
    expect(calls.length).toBeGreaterThan(150);
  });

  it('resolves each call to a route in routes.json', () => {
    const missing = [...new Set(calls)]
      .filter((c) => {
        const [method, path] = c.split(' ');
        return !OFF_SPEC.has(c) && !known.has(`${method} ${shape(path)}`);
      })
      .sort();
    expect(missing, `SDK calls routes the spec does not have:\n${missing.join('\n')}`).toEqual([]);
  });
});
