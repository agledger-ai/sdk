import type { AgledgerClientOptions, RateLimitInfo, RequestOptions } from './types.js';
import { ESCAPE_HATCH, HttpClient } from './http.js';
import { RecordsResource } from './resources/records.js';
import { CompletionsResource } from './resources/completions.js';
import { GateResource } from './resources/gate.js';
import { DisputesResource } from './resources/disputes.js';
import { WebhooksResource } from './resources/webhooks.js';
import { DriftResource } from './resources/drift.js';
import { EventsResource } from './resources/events.js';
import { SchemasResource } from './resources/schemas.js';
import { ComplianceResource } from './resources/compliance.js';
import { HealthResource } from './resources/health.js';
import { AdminResource } from './resources/admin.js';
import { A2aResource } from './resources/a2a.js';
import { CapabilitiesResource } from './resources/capabilities.js';
import { FederationResource } from './resources/federation.js';
import { FederationAdminResource } from './resources/federation-admin.js';
import { AgentsResource } from './resources/agents.js';
import { ReferencesResource } from './resources/references.js';
import { VerificationKeysResource } from './resources/verification-keys.js';
import { AuthResource } from './resources/auth.js';
import { DiscoveryResource } from './resources/discovery.js';
import { AuditResource } from './resources/audit.js';
import { ScittResource } from './resources/scitt.js';
import { PredicatesResource } from './resources/predicates.js';

export class AgledgerClient {
  private readonly http: HttpClient;

  readonly records: RecordsResource;
  readonly completions: CompletionsResource;
  readonly gate: GateResource;
  readonly disputes: DisputesResource;
  readonly webhooks: WebhooksResource;
  readonly drift: DriftResource;
  readonly events: EventsResource;
  readonly schemas: SchemasResource;
  readonly compliance: ComplianceResource;
  readonly health: HealthResource;
  readonly admin: AdminResource;
  readonly a2a: A2aResource;
  readonly capabilities: CapabilitiesResource;
  readonly federation: FederationResource;
  readonly federationAdmin: FederationAdminResource;
  readonly agents: AgentsResource;
  readonly references: ReferencesResource;
  readonly verificationKeys: VerificationKeysResource;
  readonly auth: AuthResource;
  readonly discovery: DiscoveryResource;
  readonly audit: AuditResource;
  /** SCITT Transparency Service surface (draft-ietf-scitt-scrapi-09). */
  readonly scitt: ScittResource;
  /** Predicate schema discovery for chain-payload validation. */
  readonly predicates: PredicatesResource;

  /** Rate limit info from the most recent API response. Null if headers not present. */
  get rateLimitInfo(): RateLimitInfo | null {
    return this.http.rateLimitInfo;
  }

  /**
   * Escape hatch for any API route the SDK does not yet model.
   * Forwards `method` + `path` + `body` to the API exactly as given.
   *
   * Use this to reach new or unmodeled endpoints without waiting for a
   * typed method. The return type is unknown; callers narrow it themselves.
   *
   * @example
   * ```ts
   * const result = await client.request('POST', '/v1/custom/endpoint', { foo: 'bar' });
   * ```
   */
  request<T = unknown>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    callOptions?: RequestOptions & { query?: Record<string, unknown> },
  ): Promise<T> {
    // The typed methods refuse onBehalfOf on a route the Server does not seal
    // it on; here it is sent as given, since the route may be newer than this SDK.
    const options = callOptions === undefined ? undefined : { ...callOptions, [ESCAPE_HATCH]: true as const };
    switch (method) {
      case 'GET':
        return this.http.get<T>(path, options?.query, options);
      case 'POST':
        return this.http.post<T>(path, body, options, options?.query);
      case 'PUT':
        return this.http.put<T>(path, body, options);
      case 'PATCH':
        return this.http.patch<T>(path, body, options);
      case 'DELETE':
        return this.http.delete<T>(path, body, options);
    }
  }

  /**
   * Request ID from the most recent API response (`X-Request-Id` header).
   * Useful for debugging and correlating requests across Record chains.
   * Null if the API did not return the header.
   */
  get lastRequestId(): string | null {
    return this.http.lastRequestId;
  }

  constructor(options: AgledgerClientOptions) {
    const http = new HttpClient(options);
    this.http = http;
    this.records = new RecordsResource(http);
    this.completions = new CompletionsResource(http);
    this.gate = new GateResource(http);
    this.disputes = new DisputesResource(http);
    this.webhooks = new WebhooksResource(http);
    this.drift = new DriftResource(http);
    this.events = new EventsResource(http);
    this.schemas = new SchemasResource(http);
    this.compliance = new ComplianceResource(http);
    this.health = new HealthResource(http);
    this.admin = new AdminResource(http);
    this.a2a = new A2aResource(http);
    this.capabilities = new CapabilitiesResource(http);
    this.federation = new FederationResource(http);
    this.federationAdmin = new FederationAdminResource(http);
    this.agents = new AgentsResource(http);
    this.references = new ReferencesResource(http);
    this.verificationKeys = new VerificationKeysResource(http);
    this.auth = new AuthResource(http);
    this.discovery = new DiscoveryResource(http);
    this.audit = new AuditResource(http);
    this.scitt = new ScittResource(http);
    this.predicates = new PredicatesResource(http);
  }
}

/**
 * Create a lightweight federation client for peer servers that authenticate
 * via a bearer token (typically issued during the peer handshake on
 * `POST /federation/v1/peer`).
 *
 * @example
 * ```ts
 * const fc = createFederationClient({ bearerToken: 'bt_…' });
 * await fc.federation.submitStateTransition({
 *   recordId, state: 'FULFILLED', type: 'notarize-generic-v1', idempotencyKey: 'idem-1',
 * });
 * ```
 */
export function createFederationClient(options: {
  bearerToken: string;
  baseUrl?: string;
  timeout?: number;
  maxRetries?: number;
  fetch?: typeof globalThis.fetch;
}): { federation: FederationResource } {
  const http = new HttpClient({
    apiKey: options.bearerToken,
    baseUrl: options.baseUrl,
    timeout: options.timeout,
    maxRetries: options.maxRetries,
    fetch: options.fetch,
  });
  return { federation: new FederationResource(http) };
}
