import { path } from '../path.js';
import type { HttpClient } from '../http.js';
import type {
  AcknowledgeVaultRewindParams,
  AdminEphemeralCert,
  AnnounceIssuerChangeParams,
  AnnounceIssuerChangeResult,
  ListEphemeralCertsParams,
  RevokeAgentCertsResult,
  ServerIssuer,
  WithdrawIssuerChangeParams,
  WithdrawIssuerChangeResult,
  AdminAgent,
  AdminApiKey,
  AdminImportRecordsParams,
  AdminImportRecordsResult,
  AdminListAgentsParams,
  AdminListOrgsParams,
  AdminOrg,
  AdminRecordSummary,
  AdminWebhookDlqEntry,
  AgentCapabilities,
  AuthCacheStats,
  AutoPaginateOptions,
  BulkRevokeApiKeysParams,
  BulkRevokeApiKeysResult,
  CircuitBreakerResult,
  CreateAgentParams,
  CreateAgentResult,
  CreateApiKeyParams,
  CreateApiKeyResult,
  CreateOrgParams,
  CreateTrustedIssuerParams,
  CursorListParams,
  DeactivateAgentParams,
  DeactivateOrgParams,
  DeactivateResult,
  DlqDiscardResult,
  DlqRetryAllResult,
  DlqRetryResult,
  FleetCapabilitiesParams,
  FleetCapabilityEntry,
  LicenseInfo,
  LicenseInstanceInfo,
  ListApiKeysParams,
  ListTrustedIssuersParams,
  NextStep,
  OpsSummary,
  OrgConfig,
  Page,
  Listing,
  ProvisioningReloadResult,
  ProvisioningStatus,
  QueryAdminRecordsParams,
  RateLimitExemption,
  ReactivateParams,
  ReactivateResult,
  ReconcileVaultAnchorsParams,
  ReloadLicenseParams,
  RequestOptions,
  RetireVaultSigningKeyParams,
  RevokeEphemeralCertResult,
  RevokeTrustedIssuerCertsResult,
  SetCapabilitiesParams,
  SetOrgConfigParams,
  StartVaultScanParams,
  SupportBundle,
  SystemHealth,
  TrustedIssuer,
  UpdateApiKeyParams,
  UpdateApiKeyResult,
  UpdateCircuitBreakerParams,
  UpdateTrustedIssuerParams,
  VaultAnchor,
  VaultAnchorReconcileResult,
  VaultAnchorVerifyResult,
  VaultRewindAcknowledgement,
  VaultRewindStatus,
  VaultScanJob,
  VaultScanList,
  VaultSigningKeyList,
  VaultSigningKeyRetirement,
  VaultSigningKeyRotation,
  VerifyVaultAnchorsParams,
  WebhookHealthEntry,
  GatePolicy,
  SetGatePolicyParams,
} from '../types.js';

/**
 * For a method that grew a params argument in front of `options`: tell the two
 * apart by the keys only the params object can carry, so a caller still
 * passing `options` first keeps working.
 */
function splitParams<P>(
  first: P | RequestOptions | undefined,
  second: RequestOptions | undefined,
  paramKeys: readonly string[],
): [P | undefined, RequestOptions | undefined] {
  if (first && typeof first === 'object' && paramKeys.some((k) => Object.hasOwn(first, k))) {
    return [first as P, second];
  }
  return [undefined, (first as RequestOptions | undefined) ?? second];
}

/**
 * Admin sub-resource for Records: org-wide listing and historical backfill.
 */
export class AdminRecordsResource {
  constructor(private readonly http: HttpClient) {}

  /**
   * List Records across all orgs (platform admin). Each row is a summary;
   * fetch a Record by id for its full shape.
   */
  list(params?: QueryAdminRecordsParams, options?: RequestOptions): Promise<Page<AdminRecordSummary>> {
    return this.http.getPage<AdminRecordSummary>('/v1/admin/records', params as Record<string, unknown>, options);
  }

  /**
   * Backfill historical Records from an external source. Up to 100 entries per
   * batch, atomic per request (any per-item failure rolls the whole batch back).
   * Each imported entry lands directly in its declared terminal state with
   * backdated timestamps and a `BACKFILL_IMPORT` vault entry tagged with the
   * given source label.
   *
   * Platform-tier: this is a cross-org operator surface, so an org `admin` key
   * is refused with 403 naming `BACKFILL_IMPORT`. Use a platform key.
   *
   * Pin `publisher` per item when two publishers offer the same type in the
   * org, otherwise the batch is refused with 422 naming the offending index.
   */
  import(params: AdminImportRecordsParams, options?: RequestOptions): Promise<AdminImportRecordsResult> {
    return this.http.post<AdminImportRecordsResult>('/v1/admin/records/import', params, options);
  }
}

/**
 * Admin sub-resource for vault inspection and signing-key management.
 */
export class AdminVaultResource {
  constructor(http: HttpClient) {
    this.anchors = {
      // recordId is REQUIRED by the API (declared required in its OpenAPI
      // querystring), not optional. Typing it optional let `anchors.list()`
      // typecheck and then 400 at runtime.
      list: (params: { recordId: string }, options?: RequestOptions) =>
        http.get<Listing<VaultAnchor>>('/v1/admin/vault/anchors', params, options),
      verify: (params: VerifyVaultAnchorsParams, options?: RequestOptions) =>
        http.post<VaultAnchorVerifyResult>('/v1/admin/vault/anchors/verify', params, options),
      reconcile: (params?: ReconcileVaultAnchorsParams, options?: RequestOptions) =>
        http.post<VaultAnchorReconcileResult>(
          '/v1/admin/vault/anchors/reconcile',
          params ?? {},
          options,
        ),
    };
    this.scan = {
      run: (params?: StartVaultScanParams, options?: RequestOptions) =>
        http.post<VaultScanJob>('/v1/admin/vault/scan', params ?? {}, options),
      status: (jobId: string, options?: RequestOptions) =>
        http.get<VaultScanJob>(path`/v1/admin/vault/scan/${jobId}`, undefined, options),
      list: (options?: RequestOptions) =>
        http.get<VaultScanList>('/v1/admin/vault/scan', undefined, options),
    };
    this.signingKeys = {
      list: (options?: RequestOptions) =>
        http.get<VaultSigningKeyList>('/v1/admin/vault/signing-keys', undefined, options),
      rotate: (options?: RequestOptions) =>
        http.post<VaultSigningKeyRotation>('/v1/admin/vault/signing-keys/rotate', {}, options),
      retire: (keyId: string, params?: RetireVaultSigningKeyParams, options?: RequestOptions) =>
        http.post<VaultSigningKeyRetirement>(
          path`/v1/admin/vault/signing-keys/${keyId}/retire`,
          params ?? {},
          options,
        ),
    };
    this.rewind = {
      get: (options?: RequestOptions) =>
        http.get<VaultRewindStatus>('/v1/admin/vault/rewind', undefined, options),
      acknowledge: (params?: AcknowledgeVaultRewindParams, options?: RequestOptions) =>
        http.post<VaultRewindAcknowledgement>(
          '/v1/admin/vault/rewind/acknowledge',
          params ?? {},
          options,
        ),
    };
  }

  readonly anchors: {
    /** Every anchor in the bucket for one Record. Not a page: the route carries no cursor. */
    list(params: { recordId: string }, options?: RequestOptions): Promise<Listing<VaultAnchor>>;
    verify(params: VerifyVaultAnchorsParams, options?: RequestOptions): Promise<VaultAnchorVerifyResult>;
    /**
     * Walk the anchor bucket against this database. The counters cover the whole
     * walk; `findings` is a capped sample, and `truncated` says the walk stopped
     * on its key cap or time budget rather than running out of keys.
     */
    reconcile(params?: ReconcileVaultAnchorsParams, options?: RequestOptions): Promise<VaultAnchorReconcileResult>;
  };

  readonly scan: {
    run(params?: StartVaultScanParams, options?: RequestOptions): Promise<VaultScanJob>;
    status(jobId: string, options?: RequestOptions): Promise<VaultScanJob>;
    list(options?: RequestOptions): Promise<VaultScanList>;
  };

  readonly signingKeys: {
    /**
     * Every key in the registry plus `signer` (local or KMS, and its rate cap).
     * Not a page: the route carries no cursor.
     */
    list(options?: RequestOptions): Promise<VaultSigningKeyList>;
    rotate(options?: RequestOptions): Promise<VaultSigningKeyRotation>;
    /**
     * Retire one key by its `keyId` (the 16-hex fingerprint, not a UUID).
     * Retiring the only key able to sign is refused, so rotate first. `force`
     * skips the quiet period, for a key known to be compromised.
     */
    retire(keyId: string, params?: RetireVaultSigningKeyParams, options?: RequestOptions): Promise<VaultSigningKeyRetirement>;
  };

  /**
   * Chain-rewind state. A detected rewind refuses chain writes until an
   * operator acknowledges it, which appends a `RESTORE_EPOCH` entry.
   */
  readonly rewind: {
    get(options?: RequestOptions): Promise<VaultRewindStatus>;
    acknowledge(params?: AcknowledgeVaultRewindParams, options?: RequestOptions): Promise<VaultRewindAcknowledgement>;
  };
}

/**
 * Admin sub-resource for trusted OIDC issuers: register the IdPs whose tokens
 * may be exchanged for ephemeral signing certs via `POST /v1/auth/oidc/cert`.
 */
export class AdminTrustedIssuersResource {
  constructor(private readonly http: HttpClient) {}

  /** List trusted issuers, optionally filtered by org, scope, or enabled state. */
  list(params?: ListTrustedIssuersParams, options?: RequestOptions): Promise<Page<TrustedIssuer>> {
    return this.http.getPage<TrustedIssuer>('/v1/admin/trusted-issuers', params as Record<string, unknown>, options);
  }

  /** Register a trusted OIDC issuer. */
  create(params: CreateTrustedIssuerParams, options?: RequestOptions): Promise<TrustedIssuer> {
    return this.http.post<TrustedIssuer>('/v1/admin/trusted-issuers', params, options);
  }

  /** Get a trusted issuer by ID. */
  get(id: string, options?: RequestOptions): Promise<TrustedIssuer> {
    return this.http.get<TrustedIssuer>(path`/v1/admin/trusted-issuers/${id}`, undefined, options);
  }

  /**
   * Merge-update a trusted issuer (PATCH semantics). An array sent here
   * replaces the stored one; `subjectAllowlistAdd` and `subjectAllowlistRemove`
   * change single subjects of the stored list instead.
   */
  update(id: string, params: UpdateTrustedIssuerParams, options?: RequestOptions): Promise<TrustedIssuer> {
    return this.http.patch<TrustedIssuer>(path`/v1/admin/trusted-issuers/${id}`, params, options);
  }

  /**
   * Delete a trusted issuer. Returns 409 if live certs still reference it;
   * disable it (`update(id, { enabled: false })`) and revoke its certs first.
   */
  delete(id: string, options?: RequestOptions): Promise<{ deleted: true; id: string; nextSteps?: NextStep[] }> {
    return this.http.delete(path`/v1/admin/trusted-issuers/${id}`, undefined, options);
  }

  /** Revoke every live ephemeral cert issued under this issuer. */
  revokeCerts(id: string, options?: RequestOptions): Promise<RevokeTrustedIssuerCertsResult> {
    return this.http.post<RevokeTrustedIssuerCertsResult>(path`/v1/admin/trusted-issuers/${id}/revoke-certs`, {}, options);
  }
}

/**
 * Admin resource: org governance, key management, org provisioning,
 * vault inspection, and platform operations. Requires an `admin`-role key.
 */
export class AdminResource {
  readonly records: AdminRecordsResource;
  readonly vault: AdminVaultResource;
  readonly trustedIssuers: AdminTrustedIssuersResource;

  constructor(private readonly http: HttpClient) {
    this.records = new AdminRecordsResource(http);
    this.vault = new AdminVaultResource(http);
    this.trustedIssuers = new AdminTrustedIssuersResource(http);
  }

  /** Get a consolidated operations snapshot (license, system, queues, federation, vault, webhooks). */
  getOpsSummary(options?: RequestOptions): Promise<OpsSummary> {
    return this.http.get<OpsSummary>('/v1/admin/ops-summary', undefined, options);
  }

  /** Revoke a single ephemeral signing cert by ID. */
  revokeEphemeralCert(certId: string, options?: RequestOptions): Promise<RevokeEphemeralCertResult> {
    return this.http.post<RevokeEphemeralCertResult>(path`/v1/admin/ephemeral-certs/${certId}/revoke`, {}, options);
  }

  /**
   * List the ephemeral certs issued by the OIDC exchange, newest first. By
   * default only certs that still authenticate; `includeExpired` and
   * `includeRevoked` add the others. Rows carry identifiers and instants only,
   * including who revoked a cert and why (`revocationReason`).
   */
  listEphemeralCerts(params?: ListEphemeralCertsParams, options?: RequestOptions): Promise<Page<AdminEphemeralCert>> {
    return this.http.getPage<AdminEphemeralCert>('/v1/admin/ephemeral-certs', params as Record<string, unknown>, options);
  }

  /**
   * Revoke every live ephemeral cert of one agent in a single transaction. The
   * agent stays active and can exchange a fresh OIDC token at once;
   * `deactivateAgent()` refuses that too. An agent with no live cert answers
   * `revokedCount: 0`.
   */
  revokeAgentCerts(agentId: string, options?: RequestOptions): Promise<RevokeAgentCertsResult> {
    return this.http.post<RevokeAgentCertsResult>(path`/v1/admin/agents/${agentId}/revoke-certs`, {}, options);
  }

  /**
   * Read the issuer this Server signs under, as the database recorded it, beside
   * the value this process is configured with, any pending change and the last
   * completed one. Platform key with `admin:system`.
   */
  getIssuer(options?: RequestOptions): Promise<ServerIssuer> {
    return this.http.get<ServerIssuer>('/v1/admin/issuer', undefined, options);
  }

  /**
   * Announce a change of the Server issuer: the named procedure for moving to a
   * new `AGLEDGER_EXTERNAL_URL`. Call it on a Server still running under the
   * current issuer; it signs the announcement and records the successor as
   * pending. Then restart every process with `AGLEDGER_EXTERNAL_URL` set to
   * exactly `issuer`. Nothing else changes until that restart. Platform key
   * with `admin:system`.
   */
  announceIssuerChange(params: AnnounceIssuerChangeParams, options?: RequestOptions): Promise<AnnounceIssuerChangeResult> {
    return this.http.post<AnnounceIssuerChangeResult>('/v1/admin/issuer/change', params, options);
  }

  /**
   * Withdraw a pending issuer change before any process has booted under it.
   * Refused with 422 when nothing is pending.
   */
  withdrawIssuerChange(params: WithdrawIssuerChangeParams = {}, options?: RequestOptions): Promise<WithdrawIssuerChangeResult> {
    return this.http.post<WithdrawIssuerChangeResult>('/v1/admin/issuer/change/withdraw', params, options);
  }

  /**
   * List all orgs on the platform.
   *
   * Cursor-paged only: the route takes no `offset` and the querystring
   * refuses unknown properties, so sending one is a 400.
   */
  listOrgs(params?: AdminListOrgsParams, options?: RequestOptions): Promise<Page<AdminOrg>> {
    return this.http.getPage<AdminOrg>('/v1/admin/orgs', params as Record<string, unknown>, options);
  }

  /**
   * Create a new org. Returns the org resource (flat object).
   *
   * Dev/test only: `POST /v1/admin/orgs` is not registered in a production
   * deployment and 404s there. Provision production orgs via the operator `provisioning/` YAML.
   */
  createOrg(params: CreateOrgParams, options?: RequestOptions): Promise<AdminOrg> {
    return this.http.post<AdminOrg>('/v1/admin/orgs', params, options);
  }

  /**
   * List all registered agents on the platform.
   *
   * Cursor-paged only: the route takes no `offset` and the querystring
   * refuses unknown properties, so sending one is a 400.
   *
   * Deactivated agents are always included and there is no flag to exclude
   * them. `agents.list({ includeDeactivated })` is the org-scoped listing that
   * takes the flag; this platform listing takes neither half of it.
   */
  listAgents(params?: AdminListAgentsParams, options?: RequestOptions): Promise<Page<AdminAgent>> {
    return this.http.getPage<AdminAgent>('/v1/admin/agents', params as Record<string, unknown>, options);
  }

  /**
   * Create a new agent. Returns the agent resource (flat object). A
   * `displayName` in use within the org is a 409 whose `existingId` is the
   * agent holding it; `recoveryHint` says whether to use that agent or to send
   * another name.
   */
  createAgent(params: CreateAgentParams, options?: RequestOptions): Promise<CreateAgentResult> {
    return this.http.post<CreateAgentResult>('/v1/admin/agents', params, options);
  }

  /** Deactivate an org. Revokes all API keys owned by the org. */
  deactivateOrg(
    orgId: string,
    params: DeactivateOrgParams = {},
    options?: RequestOptions,
  ): Promise<DeactivateResult> {
    return this.http.post<DeactivateResult>(path`/v1/admin/orgs/${orgId}/deactivate`, params, options);
  }

  /**
   * Reactivate a deactivated org. Idempotent: an already-active org returns
   * `wasDeactivated: false` rather than an error. Reactivation does not
   * restore the keys deactivation revoked; mint replacements. Platform key
   * only, and a provisioning-managed org refuses with 409.
   */
  reactivateOrg(
    orgId: string,
    params: ReactivateParams = {},
    options?: RequestOptions,
  ): Promise<ReactivateResult> {
    return this.http.post<ReactivateResult>(path`/v1/admin/orgs/${orgId}/reactivate`, params, options);
  }

  /** Deactivate an agent. Revokes the agent's API keys. */
  deactivateAgent(
    agentId: string,
    params: DeactivateAgentParams = {},
    options?: RequestOptions,
  ): Promise<DeactivateResult> {
    return this.http.post<DeactivateResult>(path`/v1/admin/agents/${agentId}/deactivate`, params, options);
  }

  /**
   * Reactivate a deactivated agent. Idempotent: an already-active agent
   * returns `wasDeactivated: false` rather than an error. Reactivation does
   * not restore the keys deactivation revoked; mint replacements. Platform
   * key only, and a provisioning-managed agent refuses with 409.
   */
  reactivateAgent(
    agentId: string,
    params: ReactivateParams = {},
    options?: RequestOptions,
  ): Promise<ReactivateResult> {
    return this.http.post<ReactivateResult>(path`/v1/admin/agents/${agentId}/reactivate`, params, options);
  }

  /** Set an agent's Type capabilities (PUT: replaces all). */
  setCapabilities(agentId: string, params: SetCapabilitiesParams, options?: RequestOptions): Promise<AgentCapabilities> {
    return this.http.put<AgentCapabilities>(path`/v1/admin/agents/${agentId}/capabilities`, params, options);
  }

  /**
   * Contract types each agent in the fleet declared it can perform. Pass
   * `{ type }` to list only the agents that declared one type. The route does
   * not page: every row comes back in `data`.
   */
  getFleetCapabilities(options?: RequestOptions): Promise<Listing<FleetCapabilityEntry>>;
  getFleetCapabilities(
    params: FleetCapabilitiesParams,
    options?: RequestOptions,
  ): Promise<Listing<FleetCapabilityEntry>>;
  getFleetCapabilities(
    paramsOrOptions?: FleetCapabilitiesParams | RequestOptions,
    options?: RequestOptions,
  ): Promise<Listing<FleetCapabilityEntry>> {
    const [params, opts] = splitParams<FleetCapabilitiesParams>(paramsOrOptions, options, ['type']);
    return this.http.get<Listing<FleetCapabilityEntry>>(
      '/v1/admin/agents/capabilities',
      params as Record<string, unknown> | undefined,
      opts,
    );
  }

  /**
   * The org's gate policy: the ordered list of requests an API gateway holds
   * for approval when it asks `/v1/gate/check` or `/v1/gate/forward-auth`
   * before forwarding. An org that never wrote one holds nothing. A platform
   * key names the org with `orgId`; an admin key is bound to its own.
   */
  getGatePolicy(params?: { orgId?: string }, options?: RequestOptions): Promise<GatePolicy> {
    return this.http.get<GatePolicy>('/v1/admin/gate/policy', params, options);
  }

  /**
   * Replace the org's whole gate policy. The first route in list order that
   * matches a request decides which permit Type its approval is asked under;
   * a request no route matches is allowed with nothing recorded. `routes: []`
   * holds nothing. A list the provisioning directory declares refuses this
   * with 409 `PROVISIONING_MANAGED`.
   */
  setGatePolicy(params: SetGatePolicyParams & { orgId?: string }, options?: RequestOptions): Promise<GatePolicy> {
    const { orgId, ...body } = params;
    return this.http.put<GatePolicy>('/v1/admin/gate/policy', body, options, orgId === undefined ? undefined : { orgId });
  }

  /** Get an org's configuration. */
  getOrgConfig(orgId: string, options?: RequestOptions): Promise<OrgConfig> {
    return this.http.get<OrgConfig>(path`/v1/admin/orgs/${orgId}/config`, undefined, options);
  }

  /**
   * Merge-update an org's configuration (PATCH semantics).
   * Only provided fields are updated; others are preserved.
   */
  updateOrgConfig(orgId: string, params: SetOrgConfigParams, options?: RequestOptions): Promise<OrgConfig> {
    return this.http.patch<OrgConfig>(path`/v1/admin/orgs/${orgId}/config`, params, options);
  }

  /**
   * List API keys: one owner's when `ownerId` is set, otherwise every key on
   * the install (platform keys only).
   *
   * Both modes cap at `limit` (default 200) and report truncation through
   * `hasMore`. Read it, or call {@link AdminResource.listAllApiKeys} to walk
   * the whole listing, because a key audit that stops at the first page
   * silently under-reports.
   */
  listApiKeys(params?: ListApiKeysParams, options?: RequestOptions): Promise<Page<AdminApiKey>> {
    return this.http.getPage<AdminApiKey>('/v1/admin/api-keys', params as Record<string, unknown>, options);
  }

  /**
   * Auto-paginating iterator over API keys. Yields individual keys across all
   * pages, replaying each `nextCursor` alongside the filters that produced it,
   * which is what the single-owner cursor requires.
   */
  listAllApiKeys(
    params?: ListApiKeysParams,
    options?: RequestOptions & AutoPaginateOptions,
  ): AsyncGenerator<AdminApiKey> {
    return this.http.paginate<AdminApiKey>('/v1/admin/api-keys', params as Record<string, unknown>, options);
  }

  /** Create a new API key with required role, owner, and optional scopes or scope profile. */
  createApiKey(params: CreateApiKeyParams, options?: RequestOptions): Promise<CreateApiKeyResult> {
    return this.http.post('/v1/admin/api-keys', params, options);
  }

  /**
   * Update an API key: activate or deactivate it, change its scopes, or
   * replace its IP allow-list. The response carries the fields that can
   * change, not the whole key row.
   *
   * Revocation is one-way for an admin key: it may set `isActive: false` on
   * any key it reaches, but `isActive: true` on a revoked key is 403
   * `PLATFORM_REQUIRED`. Issue a replacement key, or restore it with a
   * platform credential.
   */
  updateApiKey(keyId: string, params: UpdateApiKeyParams, options?: RequestOptions): Promise<UpdateApiKeyResult> {
    return this.http.patch<UpdateApiKeyResult>(path`/v1/admin/api-keys/${keyId}`, params, options);
  }

  /**
   * Disable an API key, or re-enable a revoked one. Convenience wrapper around
   * updateApiKey. Only a platform credential can re-enable: under an admin key
   * `toggleApiKey(keyId, true)` on a revoked key is 403 `PLATFORM_REQUIRED`,
   * so an admin key issues a replacement instead.
   */
  toggleApiKey(keyId: string, isActive: boolean, options?: RequestOptions): Promise<UpdateApiKeyResult> {
    return this.updateApiKey(keyId, { isActive }, options);
  }

  /**
   * Revoke API keys in bulk: pass key ids, or a filter object for a sweep
   * (`{ lastUsedBefore }` retires dormant keys; `{ neverUsed: true,
   * createdBefore }` retires keys never presented). Filters AND together.
   *
   * The Server refuses a sweep that would leave an org with no way to mint
   * an admin key, or the install with no usable platform key, rather than
   * narrowing it; the `recoveryHint` names the blocking keys.
   */
  bulkRevokeApiKeys(
    keyIdsOrFilters: string[] | BulkRevokeApiKeysParams,
    options?: RequestOptions,
  ): Promise<BulkRevokeApiKeysResult> {
    const body = Array.isArray(keyIdsOrFilters) ? { keyIds: keyIdsOrFilters } : keyIdsOrFilters;
    return this.http.post<BulkRevokeApiKeysResult>('/v1/admin/api-keys/bulk-revoke', body, options);
  }

  /** Get license status and entitlements. */
  getLicense(options?: RequestOptions): Promise<LicenseInfo> {
    return this.http.get<LicenseInfo>('/v1/admin/license', undefined, options);
  }

  /** Get the stable instance identifier (licensing + support). */
  getLicenseInstanceId(options?: RequestOptions): Promise<LicenseInstanceInfo> {
    return this.http.get<LicenseInstanceInfo>('/v1/admin/license/instance-id', undefined, options);
  }

  /**
   * Re-validate the license without restarting the service. With no body the
   * Server reloads from its `AGLEDGER_LICENSE*` environment; pass
   * `{ license }` (compact string) or `{ licenseKey }` (PEM) to apply a key
   * from the request instead. Returns the license status as
   * {@link AdminResource.getLicense} does; there is no separate `reloaded`
   * flag on the wire.
   */
  reloadLicense(options?: RequestOptions): Promise<LicenseInfo>;
  reloadLicense(params: ReloadLicenseParams, options?: RequestOptions): Promise<LicenseInfo>;
  reloadLicense(
    paramsOrOptions?: ReloadLicenseParams | RequestOptions,
    options?: RequestOptions,
  ): Promise<LicenseInfo> {
    const [params, opts] = splitParams<ReloadLicenseParams>(paramsOrOptions, options, [
      'license',
      'licenseKey',
    ]);
    return this.http.post<LicenseInfo>('/v1/admin/license/reload', params ?? {}, opts);
  }

  /**
   * Reload the static-provisioning config from disk. The result carries what
   * changed per resource, and for any API key the reconcile minted, the
   * plaintext in `apiKeys.generated[].apiKey`: it exists nowhere else, so
   * capture it here or disable the key.
   */
  reloadProvisioning(options?: RequestOptions): Promise<ProvisioningReloadResult> {
    return this.http.post<ProvisioningReloadResult>('/v1/admin/provisioning/reload', {}, options);
  }

  /** Get the current static-provisioning status (loaded entries, last reload). */
  getProvisioningStatus(options?: RequestOptions): Promise<ProvisioningStatus> {
    return this.http.get<ProvisioningStatus>('/v1/admin/provisioning/status', undefined, options);
  }

  /** Reload the agent discovery cache. */
  reloadDiscovery(options?: RequestOptions): Promise<{ reloaded: true; message?: string; nextSteps?: NextStep[] }> {
    return this.http.post('/v1/admin/discovery/reload', {}, options);
  }

  /**
   * List webhook dead-letter queue entries.
   *
   * Cursor-paged only: the route takes no `offset` and the querystring
   * refuses unknown properties, so sending one is a 400. The
   * per-webhook listing `webhooks.listDlq()` still takes both.
   */
  listDlq(params?: CursorListParams, options?: RequestOptions): Promise<Page<AdminWebhookDlqEntry>> {
    return this.http.getPage<AdminWebhookDlqEntry>('/v1/admin/webhook-dlq', params as Record<string, unknown>, options);
  }

  /** Retry a single dead-letter queue entry. */
  retryDlq(dlqId: string, options?: RequestOptions): Promise<DlqRetryResult> {
    return this.http.post<DlqRetryResult>(path`/v1/admin/webhook-dlq/${dlqId}/retry`, undefined, options);
  }

  /** Retry all dead-letter queue entries. */
  retryAllDlq(options?: RequestOptions): Promise<DlqRetryAllResult> {
    return this.http.post<DlqRetryAllResult>('/v1/admin/webhook-dlq/retry-all', undefined, options);
  }

  /**
   * Discard a dead-letter queue entry on any subscription without delivering
   * it (platform key). This is how an entry whose subscription is inactive is
   * cleared. The event itself is kept.
   */
  discardDlq(dlqId: string, options?: RequestOptions): Promise<DlqDiscardResult> {
    return this.http.delete<DlqDiscardResult>(path`/v1/admin/webhook-dlq/${dlqId}`, undefined, options);
  }

  /** Get system health metrics (platform admin). */
  getSystemHealth(options?: RequestOptions): Promise<SystemHealth> {
    return this.http.get<SystemHealth>('/v1/admin/system-health', undefined, options);
  }

  /**
   * List the owners exempt from rate limiting. Each row is an owner id; check
   * one owner with `(await listRateLimitExemptions()).data.includes(ownerId)`.
   * Not a page: every exemption comes back in one response.
   */
  listRateLimitExemptions(options?: RequestOptions): Promise<Listing<string>> {
    return this.http.get<Listing<string>>('/v1/admin/rate-limit-exemptions', undefined, options);
  }

  /** Exempt an owner (agent or org id) from rate limiting. Idempotent. */
  setRateLimitExemption(ownerId: string, options?: RequestOptions): Promise<RateLimitExemption> {
    return this.http.put<RateLimitExemption>(path`/v1/admin/rate-limit-exemptions/${ownerId}`, undefined, options);
  }

  /** Remove an owner's rate-limit exemption. Idempotent. */
  deleteRateLimitExemption(ownerId: string, options?: RequestOptions): Promise<RateLimitExemption> {
    return this.http.delete<RateLimitExemption>(path`/v1/admin/rate-limit-exemptions/${ownerId}`, undefined, options);
  }

  /** Get health status of all webhooks (delivery stats, circuit breaker states). */
  getWebhookHealth(params?: CursorListParams, options?: RequestOptions): Promise<Page<WebhookHealthEntry>> {
    return this.http.getPage('/v1/admin/webhooks/health', params as Record<string, unknown>, options);
  }

  /** Update a webhook's circuit breaker state (closed / open / half_open). */
  updateCircuitBreaker(webhookId: string, params: UpdateCircuitBreakerParams, options?: RequestOptions): Promise<CircuitBreakerResult> {
    return this.http.patch<CircuitBreakerResult>(path`/v1/admin/webhooks/${webhookId}/circuit-breaker`, params, options);
  }

  /** Get auth cache occupancy (size, capacity, entry lifetime). */
  getAuthCacheStats(options?: RequestOptions): Promise<AuthCacheStats> {
    return this.http.get<AuthCacheStats>('/v1/admin/auth-cache/stats', undefined, options);
  }

  /** Download a diagnostic support bundle (config snapshot, recent logs). */
  getSupportBundle(options?: RequestOptions): Promise<SupportBundle> {
    return this.http.get<SupportBundle>('/v1/admin/support-bundle', undefined, options);
  }
}
