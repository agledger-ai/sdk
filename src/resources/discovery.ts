import type { HttpClient } from '../http.js';
import type {
  ConformanceResponse,
  FederationKeyHistory,
  RequestOptions,
  ScopeProfileList,
  RecordLifecycleInfo,
} from '../types.js';

/**
 * Discovery resource: unauthenticated (or lightly authenticated) public
 * metadata endpoints. Useful for agent onboarding and capability probing.
 */
export class DiscoveryResource {
  constructor(private readonly http: HttpClient) {}

  /** List every scope profile, with the `scopeImplications` between scopes (holding a scope also grants what it implies). Public discovery endpoint; one response, no cursor. */
  getScopeProfiles(options?: RequestOptions): Promise<ScopeProfileList> {
    return this.http.get<ScopeProfileList>('/v1/scope-profiles', undefined, options);
  }

  /** Get the server's protocol conformance summary (features, Types, limits). */
  getConformance(options?: RequestOptions): Promise<ConformanceResponse> {
    return this.http.get<ConformanceResponse>('/v1/conformance', undefined, options);
  }

  /**
   * Get this Server's federation key history
   * (`GET /.well-known/agledger-federation-keys.json`, no auth): the
   * federation signing key it holds and the keys before it that signed
   * statements link it to, with validity windows and those statements. Empty `keys` while federation is not configured.
   */
  getFederationKeys(options?: RequestOptions): Promise<FederationKeyHistory> {
    return this.http.get<FederationKeyHistory>('/.well-known/agledger-federation-keys.json', undefined, options);
  }

  /** Get the Record lifecycle state machine (display statuses, transitions). */
  getLifecycle(options?: RequestOptions): Promise<RecordLifecycleInfo> {
    return this.http.get<RecordLifecycleInfo>('/lifecycle', undefined, options);
  }
}
