# @agledger/sdk

The official TypeScript SDK for [AGLedger](https://agledger.ai): change control for AI agents. Agent memory, approvals, notifications, and audit trail: one API, one signed ledger, self-hosted.

API-key use works against an AGLedger Server 2.0 or later; OIDC cert exchange needs a Server 4.0.0 or later (against an older Server, keep the previous major release for cert exchange). For a 1.x Server, use `npm i @agledger/sdk@1.12.0`, the last release that supports it.

One runtime dependency, used only by opt-in entry points: `@agledger/verify-core` (offline chain verification in `@agledger/sdk/verify`, and the signature primitives behind `@agledger/sdk/webhooks`). The core client uses `fetch` and `node:crypto`, nothing else. TypeScript strict. Requires Node.js 24.6.0 or later, the first release that computes ML-DSA, the Server's default signing algorithm.

**Learn more**

- [agledger.ai](https://agledger.ai): what AGLedger is and who needs it
- [How it works](https://agledger.ai/how-it-works): the record, completion, and verdict lifecycle
- [Glossary](https://agledger.ai/glossary): canonical definitions of Record, Completion, SCITT Receipt, Verdict, Settlement Signal
- [Documentation](https://agledger.ai/docs): installation, integration guides, API reference

## Why AGLedger?

Enterprises deploying AI agents need to know what each agent was asked to do, what it actually did, and whether the result was accepted. Acceptance is yours to decide: a principal or its agent renders the verdict, or the Gate applies the rules you registered on the contract type. AGLedger holds the criteria, the evidence and the verdict in a signed, hash-chained ledger: the accountability record of what was agreed to, by whom, when, and the delegation of that agreement through other systems.

- Notarize what was asked and who it was delegated to (Records)
- Capture what was reported to be done (Completions)
- Capture the principal's accept/reject verdict on the result (the Gate)
- See how each agent's activity moves from one window to the next (drift)

## Vocabulary

A **Record** is a registered commitment between a principal and a performer. A **Type** is the versioned JSON Schema defining a Record's shape. A **Completion** is the performer's evidence submission. A **SCITT Receipt** is the cryptographic Merkle inclusion proof that anchors a Signed Statement into a transparency log, which is a different object from a Completion.

## Get Started

AGLedger is self-hosted. You deploy it on your own infrastructure.

1. Deploy AGLedger ([install guide](https://agledger.ai/docs/install/))
2. Get your API key from your instance
3. Install the SDK: `npm install @agledger/sdk`
4. Follow the Quick Start below

## Quick Start

A Record has two sides: the principal that asks for the work and renders the
verdict, and the performer that does it and submits the completion. Each is an
agent with its own key, so the walk-through below runs two clients.

```typescript
import { AgledgerClient } from '@agledger/sdk';

const baseUrl = process.env.AGLEDGER_API_URL!; // your AGLedger instance URL
const principal = new AgledgerClient({ apiKey: process.env.AGLEDGER_API_KEY!, baseUrl });
const performer = new AgledgerClient({ apiKey: process.env.AGLEDGER_PERFORMER_API_KEY!, baseUrl });

// Create a Record (what the agent is being asked to do). An agent key
// defaults the principal to itself; an admin key names the principal via
// `principalAgentId`.
const record = await principal.records.create({
  type: 'principal-gate-generic-v1', // a contract type you registered (or an auto-seeded sample)
  contractVersion: '1',
  platform: 'internal-etl',
  // Agent ids are uuids of agents you have provisioned, so there is no id you
  // can invent here: mint one with `POST /v1/admin/agents` and a key for it
  // with `POST /v1/admin/api-keys` using a platform key, then read it from
  // your config.
  performerAgentId: process.env.AGLEDGER_PERFORMER_AGENT_ID!,
  autoActivate: true,
  criteria: {
    // `summary` is the one field the seeded contract requires. The schema is
    // permissive (`additionalProperties: true`), so your own domain fields
    // ride alongside it.
    summary: 'Nightly warehouse export',
    output_format: 'parquet',
    row_count_min: 500_000,
  },
});

// Every Record response carries a `signedStatement` so a notarize-only caller
// can confirm the chain head without a follow-up audit-export call.
console.log(record.signedStatement?.chainPosition, record.signedStatement?.leafHash);

// The performer submits the completion (what it reports back).
const completion = await performer.completions.submit(record.id, {
  evidence: {
    // `summary` is required by the seeded completionSchema; the rest is yours.
    summary: 'Exported 512,408 rows to the nightly parquet target',
    deliverable: '/data/exports/2026-03-10.parquet',
    deliverable_type: 'file_ref',
    row_count: 512_408,
  },
});

// The Server validates the completion, then holds the Record at PROCESSING
// until the principal renders its verdict.
for (let i = 0; i < 30; i++) {
  if ((await principal.records.get(record.id)).status === 'PROCESSING') break;
  await new Promise((r) => setTimeout(r, 1000));
}

// The principal renders the verdict (in `auto` gate mode, the Gate applies the
// rules registered on the type instead). AGLedger signs it into the record.
const verdict = await principal.records.submitVerdict(record.id, {
  completionId: completion.id,
  verdict: 'accept',
});
console.log(verdict.recordStatus); // FULFILLED
```

## Configuration

```typescript
const client = new AgledgerClient({
  // A credential is required: an API key, or `bearerToken` (see
  // "OIDC workload identity" below). Pass exactly one.
  apiKey: 'your_api_key',

  // Your AGLedger instance URL. Required: every deployment is self-hosted, so
  // there is no default. Omitting it throws ConfigurationError immediately.
  baseUrl: 'https://agledger.internal.example.com',

  // Retry configuration
  maxRetries: 3,        // default: 3
  timeout: 30_000,      // default: 30s

  // Idempotency key prefix
  idempotencyKeyPrefix: 'my-app-',
});
```

Pass the URL and key to the client as options. To keep them out of source,
read them from your environment and pass them in:

```typescript
const client = new AgledgerClient({
  apiKey: process.env.AGLEDGER_API_KEY!,
  baseUrl: process.env.AGLEDGER_API_URL!,
});
```

The examples below use `client` for a client built this way.

## OIDC workload identity

An agent can authenticate with a token from your own identity provider instead
of a long-lived API key. Your operator registers the IdP once as a trusted
issuer (`client.admin.trustedIssuers.create()`, platform key); from then on the
agent exchanges an OIDC token for a short-lived AGLedger cert and presents the
cert on every request. `oidcCertCredential` does the exchange, refreshes the
cert before it expires (keeping the current cert if that refresh fails while
it is still valid), and re-exchanges once if the Server refuses the cert with
401:

```typescript
import { AgledgerClient, oidcCertCredential } from '@agledger/sdk';

const client = new AgledgerClient({
  baseUrl: process.env.AGLEDGER_API_URL!,
  bearerToken: oidcCertCredential({
    // Called on every exchange, and must return a fresh token each time: the
    // Server accepts each token id once. Here, your IdP's token endpoint.
    getOidcToken: async () => (await fetch(process.env.OIDC_TOKEN_URL!)).text(),
  }),
});

const me = await client.auth.getMe();
console.log(me.authType, me.cert?.expiresAt); // 'ephemeral_cert', the cert's expiry

// Record writes are signed by the key the cert is bound to, and the Server
// seals that signature into the chain entry.
const record = await client.records.create({
  type: 'notarize-generic-v1',
  criteria: { summary: 'Rotated the staging database credentials' },
});
console.log(record.signedStatement?.chainPosition);
```

`getOidcToken` must return a new token (a new `jti`) on every call: the
Server exchanges each token id once and refuses a repeat with 409. A source
that cannot mint on demand, such as a projected Kubernetes service-account
token read with `readFile(tokenPath, 'utf8')`, changes only when the kubelet
rotates it. When such a source hands back the token it already exchanged, the
credential keeps the current cert while that cert is valid and asks again
shortly after. Once the cert has expired, or a request made with it was
refused, a repeated token throws `OidcExchangeError` (409) saying so.

The credential generates one key pair in memory and never writes it
anywhere. The key is ECDSA P-384 unless you pass `keyAlgorithm: 'ML-DSA-87'`
or `'ML-DSA-65'`; `capabilities.agentKeyAlgorithms` on `GET /v1/conformance`
lists what the Server binds, and a FIPS-mode Server binds P-384 only. An
ML-DSA-87 key puts a 6172-character signature header and a cert of about
12 KB on every request, so check the header limits of any proxy in between. Each exchange proves possession of that key, so the cert is bound to
this process. Build one credential per process for each Server and pass it to
every client for that Server: each credential makes its own exchanges, and the
Server budgets exchanges per source address (30 a minute by default), shared by
every OIDC caller behind that address. A credential used with a second Server
throws `ConfigurationError`, since a cert is good only where it was issued. The token decides which agent the cert binds to: the trusted
issuer's `claimMapping.agent_id`, or the agent carrying the token's
`oidcIss`/`oidcSub` (set with `client.agents.update()` or in provisioning), or
auto-provisioning. `agentId` is only an assertion: when it names a different
agent, or the token binds to none, the exchange throws `OidcExchangeError`
(403 `CERT_AGENT_BINDING_MISMATCH`) whose `recoveryHint` names the binding to
make. Pass `refreshFraction` (default `0.5`) to change how far into the cert's lifetime it
re-exchanges. Concurrent requests share one exchange. A 401 is not always
about the cert (the Server also refuses an `onBehalfOf` delegation token or a
body signature with 401), so the client first checks the cert with one
`GET /v1/auth/me`: if that succeeds, the original 401 surfaces as sent. Because the credential
holds the cert's key, it signs every request body (`X-Agent-Signature` over the
SHA-256 of the exact bytes sent); the Server verifies that signature on every
authenticated route and seals it into every chain entry the request writes. A refused exchange throws `OidcExchangeError` carrying the Server's
`recoveryHint`, with the OIDC token scrubbed from anything that echoed it.

`bearerToken` also takes a plain string or a function. A function is called
before every request, retries included, and its result is sent as the bearer;
the client caches nothing. Use that form to send an admin OIDC token from your
IdP directly:

```typescript
import { AgledgerClient } from '@agledger/sdk';

const admin = new AgledgerClient({
  baseUrl: process.env.AGLEDGER_API_URL!,
  // Called before every request; the client caches nothing.
  bearerToken: async () => (await fetch(process.env.ADMIN_OIDC_TOKEN_URL!)).text(),
});
console.log((await admin.auth.getMe()).authType); // 'oidc'
```

If the operator turned on `jtiSingleUse` for that trusted issuer, the Server
accepts each admin token once per `jti`, so the function must mint a new token
on every call instead of returning a cached one. A token without a `jti` stays
reusable either way.

## Features

- **Resource-oriented client** with sub-clients (`client.records`, `client.completions`, etc.)
- **Automatic retries** with exponential backoff + jitter for 429 and 5xx errors, network errors and timeouts, and for a 408 or 409 the Server marks retryable (`REQUEST_BODY_TIMEOUT`, `IDEMPOTENCY_KEY_IN_FLIGHT`, `GATE_PASS_IN_FLIGHT`), honoring `Retry-After` up to 30 seconds (a longer ask throws the error rather than sleeping)
- **API keys or OIDC workload identity**: `oidcCertCredential` exchanges your IdP's token for a short-lived cert, refreshes it, and signs request bodies
- **Idempotency keys** auto-generated for all mutating requests, plus per-item `idempotencyKey` on bulk-create for replay-safe high-volume ingest
- **Auto-pagination** via async iterators
- **Webhook signature verification** (a separate import, `@agledger/sdk/webhooks`)
- **TypeScript-first** with full type coverage and forward-compatible enums
- **RFC 9457 problem-details** error surface: `recoveryHint` and `refreshUrl` on 422 INVALID_ACTION steer agents back to the correct corrective endpoint
- **`client.request()` escape hatch** for unmodeled or new endpoints. Pass method + path + body and get back the API response untouched

## Resources

| Resource | Description |
|----------|-------------|
| `client.records` | Create, search, count (`counts`), transition, delegate, fetch Records, submit the principal verdict (`submitVerdict`), as the performer hand a Record back (`decline`) or answer a notarized one (`performerResponse`), and work a permit (`approve`, `deny`, `revoke`, `redeem`, `getPermitEvidence`) |
| `client.completions` | Submit and manage performer evidence |
| `client.gate` | Run the gate evaluation (`evaluate`) against a Record's criteria (advisory in `principal` mode, final in `auto`) |
| `client.scitt` | SCITT/SCRAPI entries (`register`, `get`), Transparency Service key set, signed tree heads (`listCheckpoints`) and RFC 9162 consistency proofs (`getConsistencyProof`) |
| `client.predicates` | Predicate JSON Schema discovery (`list`, `get(kind)`) |
| `client.disputes` | List, file, resolve and withdraw disputes |
| `client.webhooks` | Manage webhook endpoints and deliveries |
| `client.drift` | Agent drift: what an agent did this window against the window before (`getAgent`, `listFleet`, `listAllFleet`), plus per-record history |
| `client.events` | List audit events |
| `client.schemas` | Browse, register, version, disable/enable (a Type or one version of it), and validate against Type schemas |
| `client.compliance` | Compliance exports, EU AI Act assessments, SIEM stream, bulk audit vault export (`exportAuditVault`, `exportAuditVaultAll`, and `exportAuditVaultPages` for whole pages to verify) and schema-registry chain export (`exportSchemaChain`, `exportSchemaChainPages`) |
| `client.audit` | Org-admin reads checkpoints (SCITT-style signed tree heads) |
| `client.auth` | `GET /v1/auth/me` + key rotation |
| `client.discovery` | Unauthenticated metadata: `getScopeProfiles()`, protocol conformance (`getConformance()`), `getLifecycle()`, and the Server's federation key history (`getFederationKeys()`, needs a Server 2.2 or later) |
| `client.health` | Instance health and status |
| `client.admin` | Admin operations (org + agent + API-key provisioning, ephemeral certs (`listEphemeralCerts`, `revokeAgentCerts`), the Server issuer (`getIssuer`, `announceIssuerChange`, `withdrawIssuerChange`), vault, DLQ, system health, plus `admin.records.{list, import}` and `admin.vault.{anchors, scan, signingKeys}`) |
| `client.a2a` | A2A Protocol support (AgentCard, JSON-RPC 2.0) |
| `client.capabilities` | Agent Type capability management |
| `client.federation` | Federation peer operations (peer handshake, state transitions, signals, co-sign, disputes) |
| `client.federationAdmin` | Federation server administration (peers, pause and resume, resend, DLQ entries, failed legs, what was shared with a peer, peering tokens, instance identity) |
| `client.agents` | Agent identity and references |
| `client.references` | Cross-system reference lookups (Record + agent surfaces) |
| `client.verificationKeys` | Public signing-key set for offline audit verification |

Needs AGLedger Server 4.0.0: OIDC cert exchange (`oidcCertCredential`), `records.decline` and `performerResponse`, `scitt.listCheckpoints` and `getConsistencyProof`, `schemas.disableVersion` and `enableVersion`, `compliance.exportSchemaChain`, the ephemeral-cert and issuer methods on `client.admin`, and the federation pause, resume, resend, DLQ-entry, legs and peer-records methods. A 4.0.0 Server can hold back a page of the bulk audit export; `exportAuditVaultAll` waits it out.

## Types

There are **no built-in Types**. An org owns its entire type namespace (no reserved prefixes). A Type is a versioned JSON Schema you register that defines a Record's criteria/completion shape and gate rules; the API validates each Record server-side against it.

Every new org is auto-seeded (best-effort, idempotent) with five **editable** sample Types you can use as-is, edit, rename, or delete:

| Seeded sample | Shape |
|------|-------|
| `notarize-generic-v1` | Notarize-only (the on-ramp); terminalizes at RECORDED on create, no completion phase |
| `principal-gate-generic-v1` | Completion + principal-rendered verdict (pairs with Notify webhooks) |
| `terminal-outcome-v1` | Auto-gate child of the two-record pattern (gate on `terminalState`) |
| `delegated-workflow-v1` | Delegation-chain root; notarize-only, multi-agent via `parentRecordId` |
| `work-context-v1` | Agent Work Context: notarize-only checkpoints under one root record, each superseding the last (`supersedesRecordId`), so a new session resumes from the current head |

The canonical set for your org is always `client.schemas.list()` (empty on a fresh install if the samples were deleted). Register and manage your own Types via the Schema Development Toolkit (`client.schemas.register()`, `preview()`, `import_()`, `getManifest()`, `disable()`/`enable()`). `import_()` accepts a peer's whole `getManifest()` response and sends its `manifestDigest`, so the Server refuses a manifest that does not hash to it. Needs a Server 2.2 or later.

### When two publishers offer the same Type

Importing a peer's manifest (`import_()`) can leave your org with two registrations of one `type`: theirs and your local one. That is supported, and it means a bare `type` no longer names a schema. The API refuses to guess, because the guess would change the moment the other publisher shipped a higher version:

```typescript
import { UnprocessableError } from '@agledger/sdk';

try {
  await client.records.create({ type: 'acme-po-v1', criteria: { poNumber: 'PO-1' } });
} catch (err) {
  if (err instanceof UnprocessableError && err.type === '/problems/ambiguous-publisher') {
    // err.publishers is the candidate list, e.g. ['acme-corp', 'local'].
    await client.records.create({
      type: 'acme-po-v1',
      publisher: 'acme-corp',
      criteria: { poNumber: 'PO-1' },
    });
  }
}
```

Branch on `err.type`, not on the message. Schema reads take the same pin (`client.schemas.get('acme-po-v1', { publisher: 'acme-corp' })`), and `client.schemas.list()` returns one row per (publisher, type) so you can choose before reading.

Every Record reports the binding the Server used, whether or not you pinned it:

```typescript
const record = await client.records.get(id);
record.publisher;  // 'acme-corp', or null (see below)
record.schemaUrl;  // '/v1/schemas/acme-po-v1?publisher=acme-corp'. Follow it verbatim.
```

`publisher` is `null` on Records the Server never validated against a local registration: federation-received ones (the originator ran the gate against its own registration) and ones backfilled through admin import. Read that as "ask the originator", not as "the schema is missing here".

Single-publisher orgs, which is nearly every install, never pass `publisher` and read their one label (usually `local`) back.

## Pagination

All list methods return `Page<T>`:

```typescript
// Single page
const page = await client.records.list({ status: 'ACTIVE' });
console.log(page.data);    // RecordRow[]
console.log(page.hasMore); // boolean
console.log(page.total);   // number | undefined

// Auto-pagination with async iterator
for await (const record of client.records.listAll({ status: 'ACTIVE' })) {
  console.log(record.id);
}
```

An unbounded walk runs to the end of the listing. Behind it is a 100-page
runaway guard, and hitting that guard throws `PaginationLimitError` rather than
returning a prefix that looks like the whole listing. Raise `limit` (the Server
takes up to 100) so the rows arrive in fewer pages, or bound the walk yourself:

```typescript
// An explicit bound is an intentional stop, so it ends the walk quietly.
for await (const record of client.records.listAll({ limit: 100 }, { maxPages: 20 })) {
  console.log(record.id);
}
```

### Compact reads

An agent loop that re-reads Records it has already seen in full can ask for the
compact form. `view: 'compact'` works on `records.get`, `list`, `listAll` and
`search`; the Server leaves out every top-level field whose value is null and
trims each `nextSteps` entry to `action`, `method` and `href`. The methods
return `RecordRowCompact` (or `RecordCompactPage`) for it, so a field that can
be absent is typed optional rather than `| null`:

```typescript
const compact = await client.records.get(id, { view: 'compact' });
compact.status;                   // always present
compact.deadline;                 // string | undefined: absent means it was null
compact.nextSteps?.[0]?.href;     // the call, without its description
```

Read once without `view: 'compact'` to get the step descriptions.

## Error Handling

```typescript
import { AgledgerApiError, NotFoundError, RateLimitError, UnprocessableError } from '@agledger/sdk';

try {
  // A well-formed id that names no Record. A malformed one is a 400
  // ValidationError, which is never a NotFoundError.
  await client.records.get('00000000-0000-0000-0000-000000000000');
} catch (err) {
  if (err instanceof NotFoundError) {
    console.log('Record not found');
  } else if (err instanceof RateLimitError) {
    console.log(`Rate limited. Retry after ${err.retryAfter}ms`);
  } else if (err instanceof UnprocessableError) {
    // 422 INVALID_ACTION carries machine-readable corrective guidance.
    console.log(err.recoveryHint);   // "GET /v1/records/{id} and read nextActions..."
    console.log(err.refreshUrl);     // "/v1/records/<the record id>"
    console.log(err.currentState);   // the state the Record was in
    console.log(err.allowedActions); // what it accepts right now
    console.log(err.cooldownSeconds); // on `permit_denied_recently`: how long the same request is still refused
  } else if (err instanceof AgledgerApiError) {
    console.log(err.status);           // HTTP status
    console.log(err.code);             // Machine-readable code
    console.log(err.retryable);        // Can this be retried?
    console.log(err.validationErrors); // Field-level details
  }
}
```

`err.message` is the problem body's `detail`, its one human-readable field. Branch on `err.code` (the body's `error`) or `err.type`, not on the prose.

Every class extends `AgledgerError`. A response the Server refused is an `AgledgerApiError`: `AuthenticationError`, `PermissionError`, `NotFoundError`, `ConflictError`, `ValidationError`, `UnprocessableError` or `RateLimitError`, or the base class for any other status. The rest are raised by the client: `ConnectionError`, `TimeoutError`, `ConfigurationError`, `PaginationLimitError`, `StreamHeldBackError`, `SignatureVerificationError`, `SignatureAlgorithmUnavailableError`, and `OidcExchangeError` for a refused OIDC cert exchange.

## Webhook Verification

Webhooks ship in two signing schemes, selected per subscription via `signingAlg`:

**HMAC** (`signingAlg: 'hmac'`, the default), shared-secret HMAC-SHA256:

```typescript
import { verifySignature } from '@agledger/sdk/webhooks';

// Inside your request handler. Node types a header as `string | string[] |
// undefined`, so narrow it before verifying; a missing or repeated signature
// header is a failed delivery.
const signature = req.headers['x-agledger-signature'];
const isValid =
  typeof signature === 'string' &&
  verifySignature(
    rawBody,                     // Raw request body string
    signature,                   // Signature header
    process.env.WEBHOOK_SECRET!, // Your webhook secret
  );
if (!isValid) return res.status(401).end();
```

An empty or blank secret throws `ConfigurationError` rather than verifying, so
a receiver started with `WEBHOOK_SECRET` set but empty fails loudly.

**Asymmetric** (`signingAlg` set to the RFC 9421 name of the Server's vault
key: `'ml-dsa-87'` by default, `'ecdsa-p384-sha384'` on a FIPS-mode Server,
`'ml-dsa-65'` under an ML-DSA-65 key) is RFC 9421 HTTP Message Signatures
signed with that key. The receiver holds no secret and verifies against the
Server's published public key, so it can check the Server's signature on its
own. Settlement-event subscriptions default to this when the Server has a
vault signing key. The wire `alg` is the Server's active key's, and from
Server 4.0.0 that key is ML-DSA-87, ES384 or ML-DSA-65. `verifyRfc9421`
handles each, and also the `ed25519` and `ecdsa-p256-sha256` deliveries a
Server before 4.0.0 signed.

```typescript
import { verifyRfc9421, SignatureAlgorithmUnavailableError } from '@agledger/sdk/webhooks';

// Resolve the Server's published keys once (cache them); the delivery's
// `keyid` is matched against them automatically.
const { data: keys } = await client.verificationKeys.list();

try {
  const isValid = await verifyRfc9421(
    req.headers, // must include content-digest, signature-input, signature, x-agledger-idempotency-key
    rawBody,     // raw request body string
    keys,        // or a single base64 public key string
  );
  if (!isValid) return res.status(401).end();
} catch (err) {
  // This host cannot compute the algorithm, so nothing was checked. Your
  // configuration, not the sender's: 401 would blame the wrong party.
  if (err instanceof SignatureAlgorithmUnavailableError) return res.status(500).end();
  throw err;
}
```

`verifyRfc9421` recomputes the RFC 9530 Content-Digest over the body, reconstructs
the RFC 9421 signature base, verifies the signature under the algorithm the
resolved key commits to (ML-DSA-87, ML-DSA-65, ES384, Ed25519 or ES256; the
delivery's `alg` must name that same algorithm), and enforces the
`created` replay window (default/max 300s). Given the key list, it also holds
`created` to the signing key's `[activatedAt, retiredAt]` window, with 300s
allowed at each edge, so a key retired between signing and your fetch still
verifies what it signed while active and nothing it signs afterwards.
`constructEventRfc9421` verifies and parses in one step. The SDK parses `Signature-Input` and `Signature` as
RFC 8941 structured fields itself and rebuilds the signature base from the parsed values.

If the host runtime cannot compute the key's algorithm, both functions throw
`SignatureAlgorithmUnavailableError` instead of returning `false`. The usual
causes are an active OpenSSL FIPS provider, which carries no EdDSA, and a
Node.js build without ML-DSA. This is
deliberately not a verification failure: returning `false` would make the
standard `if (!ok) return 401` reject every legitimate delivery as forged, when
the fault is in the receiver's configuration rather than the sender's
signature. Upgrade Node.js, terminate the signature on an unrestricted host, or
have the Server sign under an ES384 vault key (`ecdsa-p384-sha384`), which a
FIPS provider computes.

Note that on such a host **no** delivery can be classified, valid or forged.
The check has to run before signature verification, so a genuine forgery
throws too. Treat the exception as "nothing is known about this delivery",
never as evidence it was legitimate. Catch it explicitly: on Express 4 or plain
`http`, an unhandled rejection terminates the process under Node's default
`--unhandled-rejections=throw`.

## Offline Audit Export Verification

Verify a Record's hash-chained, signed audit export without calling the API. The
examples here use `client` from Configuration and `record` from the Quick Start.

```typescript
import { verifyExport } from '@agledger/sdk/verify';

const exportData = await client.records.getAuditExport(record.id);
const result = verifyExport(exportData, {
  // The SPKI digest of a vault key you took out of band (see below).
  trustAnchors: ['sha256:15d63684b387235c47fe3a81e3004b928f4ea535236a2c1b47465ce5fdd7ce0e'],
});

if (result.verdict === 'failed' && result.brokenAt) {
  console.error(
    `Broken at position ${result.brokenAt.position}: ${result.brokenAt.code}`,
  );
}
console.log(result.verdict); // 'trusted'; 'unanchored' without trustAnchors; 'unverifiable' or 'failed' (below)
console.log(result.keyTrust.status); // 'walked'; 'no_anchor' or 'no_anchored_signature' when unanchored
```

Read `result.verdict` (`'trusted'`, `'unanchored'`, `'unverifiable'` or
`'failed'`) rather than `result.valid` alone: a valid result with no
`trustAnchors` is `'unanchored'`, which is not a trusted verdict.

`'unverifiable'` means this host refused signature checks under an algorithm
the verifier supports (an Ed25519 signature on a host whose OpenSSL FIPS
provider is active, or an ML-DSA one on a Node.js build without ML-DSA), and
the export would be valid if the checks this host refused had verified.
The signatures this host refused were not verified, so this is not a verified result; `valid` is false and every failure is still listed,
including findings that follow from those checks
(under the Ed25519 pin of a Server that moved to ES384, the closures and
entries the walk could not reach past it), whose codes
`result.uncomputable.consequences` names. Under a pin this host computes, a
key is trusted only through signatures this host computed: a succession
with one refused half carries only the edge whose own half this host
computed, so the pinned ES384 key of a Server that moved from Ed25519 reaches
its Ed25519 history through its own half (`'unverifiable'`,
`result.uncomputable.assumed` `'data'`), while entries re-signed under
another key with a forged succession read `'failed'`. With no such pin (none, or only
one of an algorithm this host refused) the key statements this host could not
check are assumed too (`'data-and-key-statements'`), the result reads the same
for a forgery, and `unverifiableDetail` says only that the signatures this host
refused were not verified, and names the two ways out: pin the Server's current key of an algorithm this
host computes, or verify on a host that computes the algorithm. The verdict is
reserved for a
refusal the verifier establishes on this host by its own known-answer test,
which nothing in the export can change, so on a host that computes every
algorithm the verifier supports no export reads `'unverifiable'`. A check
under a key of a type this build cannot compute is asserted by the export
alone, and the verdict stays `'failed'`. On a `'failed'` result `brokenAt` is
the first failure that is not a check this host could not compute, and
`uncomputableNote(result.uncomputable)` is the line to show for those. On a Node.js older than 24.6.0 the result carries `runtime: { belowFloor: true, nodeVersion, floor }`: show `belowFloorNotice(result.runtime)` first and verify again on a current Node.js before acting on the verdict (`runtimeBelowFloor()` answers the same question before any verification). `unverifiableDetail(result.uncomputable)` (exported from
`@agledger/sdk/verify`) is the sentence to show, and the remedy is to verify
the same export on a host whose runtime computes the algorithm. Anything else
failing beside them makes the verdict `'failed'`.

```ts
import { unverifiableDetail, verifyExport } from '@agledger/sdk/verify';

const result = verifyExport(await client.records.getAuditExport(recordId));
if (result.verdict === 'unverifiable') {
  console.warn(unverifiableDetail(result.uncomputable));
}
```

Decodes canonical COSE_Sign1 envelopes (RFC 9052, tag 18), walks the hash
chain, and verifies the signature over each `Sig_structure` under the algorithm
the verification key commits to (ML-DSA, ES384, ES256 or Ed25519). `brokenAt.code` is a
canonical SCREAMING_SNAKE `FailureCode` (e.g. `CHAIN_HASH_MISMATCH`,
`CHAIN_SIGNATURE_INVALID`).

This is a thin wrapper over [`@agledger/verify-core`](https://www.npmjs.com/package/@agledger/verify-core):
the same body of logic the CLI `verify` command and the MCP `agledger_verify`
tool run, so a chain that passes here passes identically in all of them. It makes
no network calls.

### Anchoring keys

The keys an export embeds, and the ones `GET /v1/verification-keys` serves,
come from the Server's database. A chain that verifies against them is
consistent with that database, and a key written into the database alone
would pass. What a database write alone cannot produce is a signed key statement: each
key is admitted by a statement a key the Server already trusted signed, unless
the writer also holds the private half of a key you trust. Pin
the SPKI digest of a vault key you hold or took out of band (the installer
prints the first vault key's) as `trustAnchors`, and `verifyExport` walks the
statements the export carries from it:

- an entry signed by a key the walk does not reach fails
  `CHAIN_SIGNING_KEY_UNANCHORED`, and each anchored key is held to the window
  its statements sign;
- a statement that does not hold is `KEY_STATEMENT_INVALID`,
  `KEY_CLOSURE_INVALID` or `CHAIN_KEY_WINDOW_DRIFT`, listed in
  `result.keyTrust.findings`; it fails the result at position 0 when the chain
  itself is intact, and when the chain also breaks `brokenAt` is the chain
  failure;
- `distrustedKeys` takes the same entries the operator sets in the Server's
  `VAULT_DISTRUSTED_KEYS`
  (`sha256:<hex>`, optionally `@<RFC 3339 instant>`): what such a key signed
  from that instant counts for nothing, and a key statement it signed counts
  for nothing at any instant, because the write times an export carries are
  not signed. It is read only with `trustAnchors`,
  and passing it without them throws `TypeError`. A dated entry may sit beside
  a pin for the same key, as a key-compromise response uses it (the
  pin vouches for what the key signed before the instant); an entry with no
  instant beside a pin for the same key throws `TypeError`, as the Server
  refuses to start with that pair. An export accounts for nothing a distrusted
  key signed: such entries fail here, and only a full dump verified with
  `@agledger/verify` lists them as accounted for;
- an export lists a key the Server's `VAULT_DISTRUSTED_KEYS` names with
  `distrustedFrom` in `signingKeyWindows`, and where that instant is earlier
  than the retirement the key's closures sign, lists the key retired at it. A
  run not given the same `distrustedKeys` entry still fails
  `CHAIN_KEY_WINDOW_DRIFT` on that window (`KEY_CLOSURE_INVALID` where no
  closure retires the key), but the finding names the entry
  (`distrustedKeys sha256:<hex>@<distrustedFrom>`), and says so when the entry
  given carries another instant; one at an earlier instant draws no finding on
  the window and is in `result.keyTrust.notes`, though entries the key signed
  after that instant still fail. The listing is the Server's unsigned word, so
  confirm the instant with its operator before passing that entry;
- when the walk reaches an ML-DSA key, every entry an Ed25519, ES256 or ES384
  key signed is held to the history seal an ML-DSA key signed at that key's
  retirement (`exportMetadata.historySeals`): at or below the sealed position
  (`HISTORY_SEAL_EXCEEDED`), with the sealed entry the one the chain holds and
  the seal verifying under an anchored ML-DSA key (`HISTORY_SEAL_INVALID`).
  `result.historySeal` counts sealed and unsealed entries. A classical key no
  seal covers leaves its entries valid but unsealed, the verdict
  `'unanchored'`, and `historySeal.unsealedKeys` says what seals it: retire the
  key on the Server and export again. Pin the newest ML-DSA vault key: from it
  the walk reaches every key before it, unless a key was retired with `force`,
  which voids every edge out of that key: then pin the key it retired as
  well, once you have confirmed it with the Server's operator;
- a pin taken while the Server signed with Ed25519, ES256 or ES384 does not
  reach the ML-DSA key it handed over to, so that key, what it signed and the
  retirement it signed for the old key fail from the old pin alone. When the
  export verifies with the handed-over key pinned as well, nothing else is
  wrong, and the result says so: `verdict` is `'unanchored'`, `valid` stays
  false, `keyTrust.successorPins` lists the keys, and
  `pinPredatesDetail(result.keyTrust.successorPins)` (exported from
  `@agledger/sdk/verify`) is the sentence to show. The keys named come from the
  export, so confirm the Server's current pin with its operator before using
  it. Anything else wrong beside the old pin is still `'failed'`.

Without `trustAnchors`, `result.keyTrust.status` is `'no_anchor'` and
`result.optionalChecks.key_anchoring` is `'skipped_no_input'`. `valid` can
still be true; it then says the chain is intact against keys nobody pinned.
With `trustAnchors`, a run in which no signature verified under an anchored
key, as for an export of unsigned history, is `'no_anchored_signature'`, and is
no more trusted. Treat both alike as unanchored, and a chain as trusted only
when `verdict` is `'trusted'` (`valid` is true, `keyTrust.status` is `'walked'`
and `historySeal.unsealed` is 0). The export's `exportMetadata.anchoredFrom` names the Server's own
key; `keyTrust.anchoredFromPinned` says whether it is one of your anchors, and
it never counts as one.

```typescript
import { verifyExport } from '@agledger/sdk/verify';

const exp = await client.records.getAuditExport(record.id);
const keys = await client.verificationKeys.list();
const checked = verifyExport(exp, {
  publicKeys: keys.data,
  trustAnchors: ['sha256:15d63684b387235c47fe3a81e3004b928f4ea535236a2c1b47465ce5fdd7ce0e'],
  distrustedKeys: [],
});

const { status, anchoredKeyIds, unanchoredKeyIds, findings } = checked.keyTrust;
console.log(status, anchoredKeyIds, unanchoredKeyIds);
for (const f of findings) console.log(f.code, f.keyId, f.detail);
```

The export's embedded `signingPublicKeys` map is used by default. Pass
`{ publicKeys: ... }` to supply keys yourself, as the `.data` list from
`client.verificationKeys.list()` (whose `statements` are walked with the
export's) or a `{ keyId: base64Spki }` map. `result.keyProvenance` counts the
signatures checked against `supplied` vs export-`embedded` keys, which says
where a key came from, not whether it is trusted. `{ requireSuppliedKeys: true }`
refuses the export's embedded keys, and `{ requireKeyId: 'key-id' }` rejects an
export signed by an unexpected key. A malformed anchor, distrusted key or key
list throws `TypeError`, and so does a page of `GET /v1/audit-vault/export` or
`GET /v1/audit-vault/schema-chain/export`, which is not one record's audit
export: its message names the export and no verdict is reached. Verify such
pages with `verifyBulkExport` or `verifySchemaChainExport` (see
[Walks of the bulk and schema-chain exports](#walks-of-the-bulk-and-schema-chain-exports)).
To ask before verifying, `auditVaultExportKind(document)` (also from
`@agledger/sdk/verify`) returns `'bulk'`, `'schema-chain'` or `null`, and
`NOT_A_RECORD_EXPORT[kind]` is the sentence the throw carries.

Entries written under an OIDC cert also carry the agent's own signature over
the request body. Pass the cert's public key as `agentKeys` to re-check it
offline; `oidcCertCredential` exposes the key it binds every cert to:

```typescript
import { AgledgerClient, oidcCertCredential } from '@agledger/sdk';
import { verifyExport } from '@agledger/sdk/verify';

const credential = oidcCertCredential({
  getOidcToken: async () => (await fetch(process.env.OIDC_TOKEN_URL!)).text(),
});
const agent = new AgledgerClient({ baseUrl: process.env.AGLEDGER_API_URL!, bearerToken: credential });
const written = await agent.records.create({
  type: 'notarize-generic-v1',
  criteria: { summary: 'Rotated the staging database credentials' },
});

const exported = await client.records.getAuditExport(written.id);
const checked = verifyExport(exported, { agentKeys: [credential.publicKeyJwk] });
console.log(checked.agentSignatures); // { present: 1, verified: 1 }
```

Each `agentKeys` entry is the bare JWK or an entry wrapping it as
`{ publicKeyJwk: {...} }` beside its `certId`, as an agent records the key it
sent; only the JWK is read.

A sealed signature that does not verify breaks the chain with
`CHAIN_AGENT_SIGNATURE_INVALID`. Neither the export nor the Server hands out
cert keys, so without `agentKeys` the check reports `skipped_no_input` and
`agentSignatures.verified` stays 0.

A Server that peers with another seals each message it accepts from that peer
on the chain entry it writes for it (`payload.wire` on its `FEDERATION_*`
entries), as the peer signed it. Every sealed message is held to its body hash
and to its entry; pass the peer's federation key as `federationKeys`
(`{ [hubId]: key }`, the key as the peer's operator gives it) to also
re-verify the peer's signature over what it asserted, from this
export alone. `checked.federationWire` counts `present`, `verified` and `failed`, and a
sealed message that does not hold fails `CHAIN_FEDERATION_WIRE_INVALID`.
After a peer changes its federation key, give the list form
(`[{ hubId, publicKey, history }]`) the peer's key history
(`discovery.getFederationKeys()`, read from the peer) so entries sealed under
its earlier keys verify. A message signed more than 300 seconds after its key's
retirement fails unless `allowAfterRetirement: true`, which accepts it and
counts it in `federationWire.afterRetirement`.

The counts an export states about its own length are unsigned, so an export
cut from the end with them deleted passes on its own. Pass
`expectedEntryCount` with a count taken out of band (the record's entry count
from the Server, or an earlier export) and a different number of entries fails
`CHAIN_POSITION_GAP`.

### Anchor documents and compliance records

An export's checkpoint coverage fields are held to its entries and checkpoint
(`CHECKPOINT_COVERAGE_MISMATCH`, reported in `result.checkpointCoverage`), and
each acknowledgement of lost history it carries is verified from its own
envelope (`REWIND_ACKNOWLEDGEMENT_INVALID`, `result.acknowledgedRewinds`).
Two options hold it to more.

`anchorDocuments` holds the record's chain to the Server's anchor bucket. Copy
the objects under `vault-anchors/` out of the bucket and pass each as
`{ source, document, objectKey }`, with the bucket key read from its path by
`anchorObjectKeyOfPath`. Each document whose checkpoint verifies under the
export's keys, signed at or before the export's `anchorsJudgedThroughIat`, is
compared with the chain: a document above the last entry fails
`ANCHOR_CHAIN_CUT`, one whose tip is not the entry at its position
`ANCHOR_CHAIN_REWRITTEN`, and two at one position over different tips
`ANCHOR_FORK`, unless a verified acknowledgement of lost history accounts for
it. Every other document is listed as not comparable, with its reason.

`complianceRecords` takes what `compliance.getRecord()` or
`compliance.listRecords()` returns and holds each compliance record's body to
the `COMPLIANCE_ATTESTATION` entry that names it: its attestation must hash
(SHA-256 over RFC 8785) to the signed `contentHash` (`CONTENT_HASH_MISMATCH`)
and its fields must be the signed ones (`CONTENT_FIELD_DRIFT`); a compliance
record of this record that no entry names fails `CONTENT_ROW_UNSIGNED`, and a
malformed binding `CONTENT_BINDING_MALFORMED`. `result.attestations` lists each
content-bound entry with the Server's own unsigned `contentBinding` answer
beside it, outside the verdict.

```typescript
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { anchorObjectKeyOfPath, verifyExport, type AnchorDocumentInput } from '@agledger/sdk/verify';

// aws s3 cp --recursive s3://<bucket>/vault-anchors/ ./vault-anchors/
const dir = './vault-anchors';
const anchorDocuments: AnchorDocumentInput[] = readdirSync(dir, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.json'))
  .map((f) => {
    const objectKey = anchorObjectKeyOfPath(relative(dir, join(dir, f)));
    return { source: f, document: JSON.parse(readFileSync(join(dir, f), 'utf8')), ...(objectKey ? { objectKey } : {}) };
  });

const exp = await client.records.getAuditExport(recordId);
const complianceRecords = await client.compliance.listRecords(recordId);
const result = verifyExport(exp, {
  trustAnchors: ['sha256:15d63684b387235c47fe3a81e3004b928f4ea535236a2c1b47465ce5fdd7ce0e'],
  anchorDocuments,
  complianceRecords,
});

console.log(result.anchors.counts); // { agree, disagree, accounted, notComparable }
for (const v of result.anchors.verdicts) console.log(v.kind, v.position, v.detail);
for (const e of result.attestations.entries) console.log(e.body, e.detail); // 'matched' when the body is the signed one
```

### Walks of the bulk and schema-chain exports

`verifyBulkExport` verifies a walk of `GET /v1/audit-vault/export`, and
`verifySchemaChainExport` one of `GET /v1/audit-vault/schema-chain/export`:
the pages of one query, the last with a null `nextCursor`, in any order: the
functions put them in walk order. `compliance.exportAuditVaultPages()` and
`compliance.exportSchemaChainPages()` yield those pages whole, each with the
keys and key statements its entries verify under (`exportAuditVaultAll()`
yields entries alone, which verify against nothing). A held-back page is
yielded too, and its cursor resent after `retryAfterSeconds` (1 to 300; the
walk waits the whole value, and a held-back page's `heldBy` names the database
session holding it back: a `pg_dump`, or a session left idle in a
transaction). Both exports,
and the checkpoint listing below, take an org admin key (an agent key gets 403
`WRONG_STRUCTURAL_ROLE`); a platform key's bulk walk also holds the
platform-ops chain. A walk longer than 100 pages throws `PaginationLimitError`
unless you pass `maxPages`; `limit: 500`, the most the Server accepts, makes the
pages fewer. `maxPages` is also where the walk stops, and the verifier reads a walk
it cut short as incomplete.

```typescript
import { verifyBulkExport, type VerifyBulkExportResult } from '@agledger/sdk/verify';
import type { AuditVaultExportPage } from '@agledger/sdk';

const pages: AuditVaultExportPage[] = [];
for await (const page of client.compliance.exportAuditVaultPages({ from: '2026-12-01T00:00:00Z', limit: 500 }, { maxPages: 10_000 })) {
  pages.push(page);
}
const result: VerifyBulkExportResult = verifyBulkExport(pages, {
  trustAnchors: ['sha256:15d63684b387235c47fe3a81e3004b928f4ea535236a2c1b47465ce5fdd7ce0e'],
});

if (result.verdict === null) {
  console.log('The walk holds no entries: nothing was verified.');
} else {
  console.log(result.verdict, `${result.verifiedEntries}/${result.totalEntries} entries`);
  if (!result.walk.endsAtNullCursor) console.warn('Not established as complete:', result.walk.incomplete);
  for (const chain of result.chains) {
    if (chain.result.verdict !== 'trusted') {
      console.warn(chain.chainKey, chain.extent, chain.result.verdict, chain.sliceReason ?? chain.result.brokenAt?.code);
    }
  }
}
```

Each chain the walk holds is verified as `verifyExport` verifies a record
export of its entries, with the keys every page carries merged; bytes that
differ between pages under one id fail `EXPORT_PAGE_CONFLICT`. `result.chains`
gives each chain's `extent`: `'whole'` when the walk holds it from position 1
to the end of the walk, `'slice'` when it does not (a `from` filter, any `to`
bound, a filter the pages do not establish, or a walk that stops early), with
`sliceReason`. A slice's entries and
links are verified, and it reads `'unanchored'` at best. `result.walk` says
whether the pages end at a null `nextCursor` and hold together up to it
(`walk.endsAtNullCursor`), and `walk.incomplete` why not (a last page with a
`nextCursor`, a held-back last page, or a cursor that does not follow the page
before it). `walk.order` gives the index of each page as given. A walk that
does not end at a null `nextCursor` reads `'unanchored'` at best
(`result.capped`, reason `walk_not_read_to_end`). Each page from Server 4.0.0
states the cursor it was requested with (`exportMetadata.cursor`: null on the
first page, and page N's `nextCursor` on page N+1), and pages that all state it
are ordered by it, so a missing or misplaced page file shows; pages that state
none are ordered by what they hold, and `walk.notes` says so. `result.verdict` is the worst chain's, `'failed'`
on any finding on the pages themselves (`result.findings`), and `null` when the
walk holds no entries, since nothing was verified.

Each page states when the Server read it, `exportMetadata.exportDate`, and a
batched entry served on a page with no inclusion proof is judged against that
page's own read time: written within 300 seconds before it, the entry reads as
waiting for its batch head; written earlier, it fails `BATCH_UNATTESTED`. The
`exportDate` option is when the last page was read (RFC 3339), for pages that
state no read time (a Server before 4.0.0 serves those); a page that states
one is read at its own. A batched entry on a page nothing dates fails
`BATCH_UNATTESTED`, and `result.readTime.undated` lists them.
`result.readTime.source` says which source dated the walk (`'pages'`,
`'option'` or `'mixed'`), and `readTime.chains` each chain. Each page's NDJSON
text (`?format=ndjson`) is accepted in place of the parsed page; its metadata
line carries `exportDate`, `hasMore`, `cursor` and `acknowledgedRewinds`.
`result.serverStatement` is what the pages stated about themselves, unsigned and
no part of the verdict.

A schema-chain walk is also held to the org id its entries sign
(`result.orgId`) and to the checkpoint key derived from it
(`result.checkpointKey`, `schemaCheckpointKey(orgId)`), and `expectedEntryCount`
holds it to a length taken out of band:

```typescript
import { verifySchemaChainExport } from '@agledger/sdk/verify';
import type { SchemaChainExport } from '@agledger/sdk';

// An org admin key reads its own org's chain; a platform key passes { orgId }.
const schemaPages: SchemaChainExport[] = [];
for await (const page of client.compliance.exportSchemaChainPages()) schemaPages.push(page);
const schemaResult = verifySchemaChainExport(schemaPages, {
  trustAnchors: ['sha256:15d63684b387235c47fe3a81e3004b928f4ea535236a2c1b47465ce5fdd7ce0e'],
});
console.log(schemaResult.verdict, schemaResult.orgId, schemaResult.checkpointKey, schemaResult.walk.endsAtNullCursor);
```

Each chain is verified through the last position the walk holds of it, and
`chain.heldTo` says what holds it there: `'page_content'`, or
`'signed_checkpoint'` when a signed checkpoint of that position is given.
Pass the pages of `GET /v1/audit-vault/checkpoints`
(`audit.vaultCheckpoints.listPages()`) as `checkpoints`: each checkpoint filed
under a chain the walk holds is verified and held to the entry at its
position, so a different `payloadHash` fails `CHECKPOINT_HASH_MISMATCH`, and
one signed before the walk's read time above the last entry of a chain whose
tip the walk establishes fails `CHECKPOINT_ROW_MISSING`. A chain held from position 1
to a position a checkpoint signs is `'whole'` through it. `result.query` (bulk)
says which filter the pages establish, from the walk's cursors or a page's
`bulkExport.queryHash`; when none is established every chain is a slice.

```typescript
import { verifyBulkExport } from '@agledger/sdk/verify';
import type { AuditVaultExportPage, VaultCheckpointPage } from '@agledger/sdk';

const walk: AuditVaultExportPage[] = [];
for await (const page of client.compliance.exportAuditVaultPages()) walk.push(page);
const checkpoints: VaultCheckpointPage[] = [];
for await (const page of client.audit.vaultCheckpoints.listPages()) checkpoints.push(page);

const held = verifyBulkExport(walk, {
  trustAnchors: ['sha256:15d63684b387235c47fe3a81e3004b928f4ea535236a2c1b47465ce5fdd7ce0e'],
  checkpoints,
});
const bySignedCheckpoint = held.chains.filter((c) => c.heldTo.by === 'signed_checkpoint').length;
console.log(`${bySignedCheckpoint} of ${held.chains.length} chain ends held by a signed checkpoint`);
console.log(held.query.established, held.query.filter);
```

`anchorDocuments` on a walk compares each anchor document with the chain it
signs, as on `verifyExport`, judged through the walk's read time (the latest
page read time) less one second (a schema-chain walk through its checkpoint
block when it applies one). With no read time, an anchor at or below the last
entry the walk holds of its chain is judged and one above it is listed. Where
more than one failure applies to a chain, `brokenAt` names an acknowledgement
that does not verify first, then a fork, then a cut or a rewrite. On a slice, an anchor outside the run
held reads `chain_held_in_part`, and one of a chain the walk does not hold
`chain_not_held`. The acknowledgements of lost history come from the
platform-ops chain when the walk holds it whole (a walk under a platform key).
`result.anchors` gives every verdict with its `chainKey`.

A bulk page carries the acknowledgements of lost history that name a chain on
it (`exportMetadata.acknowledgedRewinds`, served to every caller), so an org
admin's walk accounts for a cut an operator acknowledged without holding the
platform-ops chain. The walk reads them itself and counts each once, beside
any given as `acknowledgements` (record exports, pages of a platform-key
walk, or `acknowledgedRewinds` items; `result.suppliedAcknowledgements`
reports them).

A listed checkpoint or anchor document of a chain the walk holds no entry of,
inside the walk's query and signed before the read time, fails
`CHECKPOINT_ROW_MISSING` or `ANCHOR_CHAIN_CUT`; one the pages cannot place
inside or outside the query leaves `result.chainSet.state` `'undecided'` and
the verdict `'unanchored'` at best (`capped`, reason `chain_set_undecided`).
The same holds for an anchor or checkpoint above the last entry held when the
read time is the pages' own, which is unsigned: pass `exportDate` (the instant
you read the export, RFC 3339) to judge it. A read time the pages state that
is earlier than an entry or checkpoint they hold fails
`EXPORT_READ_TIME_INVALID`, and an `exportDate` that is earlier throws a
`TypeError` naming the entry. `verifyExport` takes `exportDate` and
`acknowledgements` as well. `capVerdict`, `walkOrder` and `hostRefusalCause`
are exported from `@agledger/sdk/verify`.

A schema-chain row's payload is held to its signed statement: a key neither
signed nor written unsigned by the Server fails `CHAIN_PAYLOAD_BINDING_MISMATCH`,
and the unsigned ones are listed in `unsignedProjectionFields` as
`payload.<key>`.

`complianceRecords` and, on a bulk walk, `expectedEntryCount` are a record
export's: a walk throws `TypeError` on them, as on any option it does not read.

### The org-read log

Every read an org admin makes of another party's record is a leaf of a
per-org RFC 9162 Merkle tree, and the Server signs a tree head over it on a
schedule. `verifyOrgReadCheckpoint`, `verifyOrgReadProof` and
`verifyOrgReadLog` verify what `audit.orgReadsCheckpoints` returns, offline,
taking those responses as they are:

```typescript
import { verifyOrgReadCheckpoint, verifyOrgReadLog, verifyOrgReadProof } from '@agledger/sdk/verify';

const publicKeys = await client.verificationKeys.list(); // a tree head carries no key
const options = { publicKeys, trustAnchors: ['sha256:15d63684b387235c47fe3a81e3004b928f4ea535236a2c1b47465ce5fdd7ce0e'] };

const heads = await client.audit.orgReadsCheckpoints.list();
const reads = await client.audit.orgReadsCheckpoints.listReads({ limit: 200 });
const head = heads.data[0];
if (head) {
  const checked = verifyOrgReadCheckpoint(head, options);
  console.log(checked.verdict, checked.checkpoint.treeSize, checked.brokenAt?.code);

  const read = reads.data.find((r) => r.leafIndex < head.treeSize);
  if (read) {
    const proof = await client.audit.orgReadsCheckpoints.proof(head.id, read.leafIndex);
    console.log(verifyOrgReadProof(proof, head, read, options).inclusion); // 'included' or 'failed'
  }
}

const walk = verifyOrgReadLog(reads, heads, options);
console.log(walk.verdict, walk.heldTo.by, walk.heldTo.treeSize, walk.heldTo.detail);
```

- A tree head's signed claim is held to the tree size, root, org, log, key id
  and `checkpointAt` served beside it (`TENANT_CHECKPOINT_CLAIM_MISMATCH`), and
  its signature to the key `publicKeys` gives, walked from `trustAnchors` and
  placed in the key's window at `checkpointAt`.
- A proof is held to its tree head (index, tree size, root) and its audit path
  walked from the leaf to the signed root (`TENANT_READ_PROOF_INVALID`). The
  listing serves no envelope, so a row of `listReads()` places its leaf hash in
  the tree and binds no other column to a signature: `result.leaf.fieldsBound`
  is `false`. A dump's `org_admin_reads` row carries its envelope, and is
  held to it in full.
- A walk recomputes the root of every tree head the leaves reach from index 0
  (`TENANT_CHECKPOINT_ROOT_MISMATCH`). `heldTo` names the largest tree head
  that holds the leaves, and its `detail` the leaves after it that only the
  listing holds.
- A witness co-signature, the one `cosign()` stores, is verified over the
  tree head's envelope bytes under `cosignerKeys`
  (`{ [witnessKeyId]: base64Spki }`); `requireCosignature: true` fails a tree
  head without one (`TENANT_CHECKPOINT_COSIGNATURE_INVALID`).

The results read as `verifyExport`'s do: `verdict`, `brokenAt`, `findings`,
`keyTrust`, `uncomputable` and `runtime`.

## SCITT / SCRAPI

Register Signed Statements with the Transparency Service and retrieve Transparent
Statements (Signed Statement + Receipt(s)):

```typescript
const { receipt, entryId } = await client.scitt.entries.register(signedStatement);
// receipt: COSE_Sign1 Merkle inclusion proof per draft-ietf-cose-merkle-tree-proofs-18
// entryId: the entry the Server created, read from the response's Location header
// (null only if something between you and the Server removed that header)

const transparent = await client.scitt.entries.get(entryId!);
// Transparent Statement: Signed Statement with one or more Receipts embedded

const keys = await client.scitt.keys.list();
// COSE_KeySet of the Transparency Service's signing keys
```

Wire format is binary `application/cose`. The Server's own errors here are RFC
9290 CBOR problem details, which the SDK decodes: `err.message`, `err.title` and
`err.type` are the Server's, and the bytes stay on `err.rawBody`. They carry no
code (`err.code` is `'unknown'`), so branch on `err.type`. A request refused before the handler, such as a malformed entry id, is answered
in JSON and maps like any other error, `code` and `detail` included.

## Predicate Schemas

Fetch the canonical JSON Schemas for each predicate kind (record-state,
settlement-signal, vault-checkpoint, schema-event, org-read,
counter-attestation, federation-projection):

```typescript
const { data: kinds } = await client.predicates.list();
// The JSON Schema document itself ($schema, $id, properties, ...).
const schema = await client.predicates.get('settlement-signal');
```

## Attestation Export

Pull a Record's chain as a tagged COSE_Sign1 stream or as a sigstore-bundle v0.3.2
projection for Rekor / in-toto / sigstore-policy-controller ingest:

```typescript
const coseSequence = await client.records.getAttestation(recordId);
// application/cose-sequence bytes (tagged COSE_Sign1 stream)

const bundle = await client.records.getAttestationBundle(recordId);
// sigstore-bundle v0.3.2 projection
```

## Vault Checkpoints

The Server periodically writes per-record signed Merkle anchors, letting an
auditor detect removed or rewritten chain entries offline. Listing them takes an
org admin key; an agent key gets 403 `WRONG_STRUCTURAL_ROLE`:

```typescript
import { AgledgerClient } from '@agledger/sdk';

const baseUrl = process.env.AGLEDGER_API_URL!;
const recordId = process.argv[2]!; // the id of a Record

const admin = new AgledgerClient({ apiKey: process.env.AGLEDGER_ADMIN_API_KEY!, baseUrl });
const checkpoints = await admin.audit.vaultCheckpoints.list({ recordId });
```

## Permits

A permit is a Record of a Type whose lifecycle is `permit`: an action proposed
before it runs, an approver's signed decision on it, and each use of the
approval. The agent in front of the action (a gateway, a tool wrapper) creates
the permit and names the party that asked; an approver that is neither of them
approves or denies it; the creating agent redeems it just before the action
runs. Every step is a signed entry on the permit's chain. Permits need
AGLedger Server 4.2.0 or later.

```ts
import { AgledgerClient, actionDigest } from '@agledger/sdk';

const baseUrl = process.env.AGLEDGER_API_URL!;
const checker = new AgledgerClient({ apiKey: process.env.AGLEDGER_CHECKER_KEY!, baseUrl });   // scope profile agent-checker
const approver = new AgledgerClient({ apiKey: process.env.AGLEDGER_APPROVER_KEY!, baseUrl }); // scope profile agent-approver

const criteria = {
  action: 'payments.refund',
  target: 'order:4711',
  parameters: { amountMinor: 12500, currency: 'EUR' },
  reason: 'Goods returned undamaged',
};

// 1. Propose the action. `requestedBy` is the party the checker authenticated.
const permit = await checker.records.create({
  type: 'permit-generic-v1',
  requestedBy: { subject: 'user:alice@example.com', issuer: 'https://idp.example.com' },
  criteria,
});
console.log(permit.status, permit.awaitingActor); // PENDING_APPROVAL approver

// 2. The approver works its queue.
const queue = await approver.records.search({ awaitingActor: 'approver' });
await approver.records.approve(queue.data[0]!.id, 'Return confirmed by the warehouse');
// or: await approver.records.deny(id, 'Out of policy');

// 3. Just before the action runs, use the approval. `requestId` names this
//    use: sending the same one again returns the same answer (`replayed`).
const use = await checker.records.redeem(permit.id, {
  actionDigest: actionDigest(criteria),
  requestId: 'refund-4711-attempt-1',
});
console.log(use.redemptionNumber, use.redemptionsRemaining, use.status);
```

`actionDigest(criteria)` is the SHA-256, in lowercase hex, of the RFC 8785
canonical form of `criteria`, which is what the Server stores as the permit's
`actionDigest`. Compute it from the action you are about to run: a redeem whose
digest differs from the approved one is refused, so an approval covers exactly
the action the approver read. The digest is taken over what `JSON.stringify`
sends, read back from that text: a `Date` hashes as its ISO string, `NaN` and a
hole in an array as `null`, so it is the digest of the body the Server
receives. Criteria JSON cannot send (a `BigInt`, a cycle) throw a `TypeError`.
`records.search({ actionDigest, status: 'APPROVED' })`
finds an approval that already covers an action.

A permit Type declares `approval`: how long a request waits for a decision
(`pendingTtlSeconds`), how long an approval lasts (`approvedTtlSeconds`) and
how many uses it allows (`maxRedemptions`). A request or approval that runs out
of time reads `EXPIRED`. `records.revoke(id, reason)` ends a pending or approved
permit early, from the agent that created it or from an approver. `nextActions`
on a permit lists the calls its current status allows the caller.

`records.getPermitEvidence(id)` returns the whole story in one read: the exact
action, who asked, who decided and when, every use, and named checks over the
signed chain (`overall` is `consistent` when every one passed). The same
checks run offline over the permit's audit export:

```ts
import { verifyPermitEvidence } from '@agledger/sdk/verify';

const exported = await client.records.getAuditExport(permit.id);
const evidence = verifyPermitEvidence(exported, {
  trustAnchors: ['sha256:<SPKI digest of the vault key>'],
  expectedEntryCount: 3, // the entry count you hold for this record from the Server, not the export's own
});
console.log(evidence?.verdict, evidence?.status, evidence?.decision.outcome, evidence?.redemptions.length);
```

Report `evidence.verdict` for a permit: it is `failed` when any check fails,
on a chain whose signatures verify under your pin too, and the chain's verdict
otherwise (an unmet pin reads `unanchored`, with `overall: 'unproven'`).
`status` is set when the export's end is held, by `expectedEntryCount` (a
count you hold from the Server, which the export meets; the export's own
`totalEntries` is unsigned and its checkpoint is a floor), or when an entry
ended the permit (a denial, a revocation, an expiry or its last redemption). A
chain cut from its end still verifies entry by entry, so without either
`status` is `null` and `lastEntryStatus` is the last one the export holds.
Both are read from a chain that verifies and are `null` on one that does not.

An API gateway can ask the Server whether a request needs an approval before
forwarding it. Which requests it holds is the org's gate policy:
`admin.getGatePolicy()` and `admin.setGatePolicy({ routes })`, an ordered list
in which the first matching route names the permit Type its approval is asked
under. A request no route matches is forwarded with nothing recorded.

The Server refuses a UUID in a JSON body that is not lowercase. The typed
methods send identifier fields (`principalAgentId`, `ids`, `completionId` and
the like) in lowercase whatever you pass; `criteria`, `metadata` and every
other value of yours goes out as given.

## Record Lifecycle

| Status | Can move to |
|---|---|
| `CREATED` | `ACTIVE`, `PROPOSED`, `REJECTED` (the performer declined), `CANCELLED`, `EXPIRED` |
| `PROPOSED` | `CREATED` (the performer accepted), `REJECTED`, `CANCELLED`, `EXPIRED` |
| `ACTIVE` | `PROCESSING`, `REJECTED` (the performer declined), `CANCELLED`, `EXPIRED` |
| `PROCESSING` | `FULFILLED`, `FAILED`, `ACTIVE`, `CANCELLED`, `EXPIRED` |
| `FAILED` | `REVISION_REQUESTED`, `DISPUTED`, `FULFILLED`, `CANCELLED` |
| `REVISION_REQUESTED` | `PROCESSING` (resubmitted), `ACTIVE`, `REJECTED`, `CANCELLED`, `EXPIRED` |
| `FULFILLED`, `REMEDIATED` | `DISPUTED`, `FAILED` |
| `DISPUTED` | `FULFILLED`, `FAILED`, `REMEDIATED` |
| `PENDING_APPROVAL` (a permit awaiting its approver) | `APPROVED`, `DENIED`, `REVOKED`, `EXPIRED` |
| `APPROVED` | `REDEEMED` (its last use), `REVOKED`, `EXPIRED` |
| `CANCELLED`, `EXPIRED`, `REJECTED`, `RECORDED`, `REDEEMED`, `DENIED`, `REVOKED` | none |

A given Record can reach fewer of these; its own `validTransitions` is the answer for that Record.

`RECORDED` is a terminal status for notarize-only Types. Records of a Type
that did not declare a completion phase land here at create.

## API Documentation

The Server serves its OpenAPI document at `/openapi.json`. The interactive docs (Swagger UI) are at `/docs` when the operator enables them.

## Licensing

Running AGLedger in production requires a license. [Get a Developer Edition License Key](https://agledger.ai/register/), or read the terms at https://agledger.ai/license and the editions at https://agledger.ai/pricing.

## SDK License

Proprietary. Copyright (c) 2026 AGLedger LLC. All rights reserved. See [LICENSE](./LICENSE) for details.

AGLedger is a trademark of AGLedger LLC. All other trademarks are the property of their respective owners. Patent pending.
