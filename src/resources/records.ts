import { path } from '../path.js';
import type { HttpClient } from '../http.js';
import type {
  RecordRow,
  CreateRecordParams,
  UpdateRecordParams,
  ListRecordsParams,
  ListParams,
  CursorListParams,
  GetRecordParams,
  SearchRecordsParams,
  DelegateRecordParams,
  BatchGetRecordsResult,
  Page,
  BulkCreateResult,
  BulkCreateRecordItem,
  RecordTransitionAction,
  RequestOptions,
  AutoPaginateOptions,
  SubmitVerdictParams,
  VerdictResult,
  RecordAuditExport,
  VerdictStatistics,
  RecordGraph,
  RecordRowCompact,
  RecordCompactPage,
  PerformerResponseKind,
  CountRecordsParams,
  AuditExportFormat,
  RecordCounts,
  PermitEvidenceReport,
  PermitRedemption,
  RedeemPermitParams,
} from '../types.js';
import { getValidTransitions as getTransitions } from '../record-lifecycle.js';

export class RecordsResource {
  constructor(private readonly http: HttpClient) {}

  /**
   * Create a Record. `criteria` is validated server-side against the JSON
   * Schema you registered for `type` (`POST /v1/schemas`); the SDK does not
   * impose a per-type criteria shape.
   *
   * Admin keys pass `principalAgentId`; agent keys default it to the
   * authenticated agent.
   */
  create(params: CreateRecordParams, options?: RequestOptions): Promise<RecordRow> {
    return this.http.post<RecordRow>('/v1/records', params, options);
  }

  /**
   * Get a Record by ID. Pass `{ integrity: true }` to re-verify the audit chain
   * and cross-check the served row against it (result on {@link RecordRow.integrity}).
   *
   * Pass `{ view: 'compact' }` for the {@link RecordRowCompact} form: top-level
   * nulls left out and `nextSteps` trimmed to the call, for an agent loop that
   * re-reads a Record it has already seen in full.
   */
  get(id: string, params: GetRecordParams & { view: 'compact' }, options?: RequestOptions): Promise<RecordRowCompact>;
  get(id: string, params?: GetRecordParams & { view?: 'full' }, options?: RequestOptions): Promise<RecordRow>;
  get(id: string, params?: GetRecordParams, options?: RequestOptions): Promise<RecordRow | RecordRowCompact>;
  get(id: string, params?: GetRecordParams, options?: RequestOptions): Promise<RecordRow | RecordRowCompact> {
    return this.http.get<RecordRow | RecordRowCompact>(
      path`/v1/records/${id}`,
      params as unknown as Record<string, unknown>,
      options,
    );
  }

  /**
   * List Records with optional filters. `{ view: 'compact' }` returns
   * {@link RecordRowCompact} rows.
   */
  list(params: ListRecordsParams & { view: 'compact' }, options?: RequestOptions): Promise<RecordCompactPage>;
  list(params?: ListRecordsParams & { view?: 'full' }, options?: RequestOptions): Promise<Page<RecordRow>>;
  list(params?: ListRecordsParams, options?: RequestOptions): Promise<Page<RecordRow> | RecordCompactPage>;
  list(params?: ListRecordsParams, options?: RequestOptions): Promise<Page<RecordRow> | RecordCompactPage> {
    return this.http.getPage<RecordRow>('/v1/records', params as unknown as Record<string, unknown>, options);
  }

  /**
   * Auto-paginating iterator. Yields individual Records across all pages,
   * {@link RecordRowCompact} rows under `{ view: 'compact' }`.
   */
  listAll(
    params: ListRecordsParams & { view: 'compact' },
    options?: RequestOptions & AutoPaginateOptions,
  ): AsyncGenerator<RecordRowCompact>;
  listAll(
    params?: ListRecordsParams & { view?: 'full' },
    options?: RequestOptions & AutoPaginateOptions,
  ): AsyncGenerator<RecordRow>;
  listAll(
    params?: ListRecordsParams,
    options?: RequestOptions & AutoPaginateOptions,
  ): AsyncGenerator<RecordRow | RecordRowCompact>;
  listAll(
    params?: ListRecordsParams,
    options?: RequestOptions & AutoPaginateOptions,
  ): AsyncGenerator<RecordRow | RecordRowCompact> {
    return this.http.paginate<RecordRow | RecordRowCompact>('/v1/records', params as unknown as Record<string, unknown>, options);
  }

  /**
   * Search Records with advanced filters (status, type, date range,
   * correlationId). `{ view: 'compact' }` returns {@link RecordRowCompact} rows.
   */
  search(params: SearchRecordsParams & { view: 'compact' }, options?: RequestOptions): Promise<RecordCompactPage>;
  search(params?: SearchRecordsParams & { view?: 'full' }, options?: RequestOptions): Promise<Page<RecordRow>>;
  search(params?: SearchRecordsParams, options?: RequestOptions): Promise<Page<RecordRow> | RecordCompactPage>;
  search(params?: SearchRecordsParams, options?: RequestOptions): Promise<Page<RecordRow> | RecordCompactPage> {
    return this.http.getPage<RecordRow>('/v1/records/search', params as unknown as Record<string, unknown>, options);
  }

  /**
   * Count the Records `search()` would list under the same filters and key
   * scoping, grouped by up to two dimensions, without paging the set:
   * `counts({ groupBy: ['type', 'status'], from })` answers how many Records of
   * each Type ended in each status since a date in one call. Groups come
   * largest first, `total` counts every match, and `truncated` says `limit`
   * left some groups out; there is no cursor, so narrow the filters to read the
   * smaller ones. `CANCELLED_PRE_WORK` and `CANCELLED_IN_PROGRESS` fold into
   * one `CANCELLED` group, and `createdDay` and `createdMonth` buckets are UTC.
   * Backed by `GET /v1/records/counts`.
   */
  counts(params?: CountRecordsParams, options?: RequestOptions): Promise<RecordCounts> {
    const { groupBy, ...filters } = params ?? {};
    const query: Record<string, unknown> = { ...filters };
    if (groupBy !== undefined) {
      const dims = typeof groupBy === 'string' ? [groupBy] : groupBy;
      if (dims.length > 2) {
        throw new RangeError(`counts groups by at most 2 dimensions, got ${dims.length}`);
      }
      if (dims.length > 0) query.groupBy = dims.join(',');
    }
    return this.http.get<RecordCounts>('/v1/records/counts', query, options);
  }

  /** Update a Record's mutable fields. */
  update(id: string, params: UpdateRecordParams, options?: RequestOptions): Promise<RecordRow> {
    return this.http.patch<RecordRow>(path`/v1/records/${id}`, params, options);
  }

  /**
   * Transition a Record to a new state. Read `nextActions` on the Record
   * response for the exact set valid right now (display state `CREATED` covers
   * two internal states which accept different actions).
   */
  transition(id: string, action: RecordTransitionAction, reason?: string, options?: RequestOptions): Promise<RecordRow> {
    const body: Record<string, unknown> = { action };
    if (reason) body.reason = reason;
    return this.http.post<RecordRow>(path`/v1/records/${id}/transition`, body, options);
  }

  /** Cancel a Record with an optional reason. */
  cancel(id: string, reason?: string, options?: RequestOptions): Promise<RecordRow> {
    return this.http.post<RecordRow>(path`/v1/records/${id}/cancel`, reason ? { reason } : {}, options);
  }

  /**
   * Approve a permit: the one action in its `criteria`. The permit moves from
   * PENDING_APPROVAL to APPROVED and its `deadline` becomes the end of the
   * approval. Needs `permits:approve` and an identity to compare: an
   * `agent-approver` key or an admin sign-in, not a static admin API key. The
   * party that created the permit and the party `requestedBy` names are
   * refused (403 `permit_approver_is_creator` / `permit_approver_is_requester`).
   * The optional `note` (at most 2000 characters) is signed into the entry.
   */
  approve(id: string, note?: string, options?: RequestOptions): Promise<RecordRow> {
    return this.http.post<RecordRow>(path`/v1/records/${id}/approve`, note ? { note } : {}, options);
  }

  /** Deny a permit waiting for a decision. It ends at DENIED. The optional `reason` is signed into the entry. */
  deny(id: string, reason?: string, options?: RequestOptions): Promise<RecordRow> {
    return this.http.post<RecordRow>(path`/v1/records/${id}/deny`, reason ? { reason } : {}, options);
  }

  /**
   * Withdraw a pending or approved permit, as an approver or as the agent that
   * created it. It ends at REVOKED; uses already made stand.
   */
  revoke(id: string, reason?: string, options?: RequestOptions): Promise<RecordRow> {
    return this.http.post<RecordRow>(path`/v1/records/${id}/revoke`, reason ? { reason } : {}, options);
  }

  /**
   * Redeem an approved permit just before performing its action. Only the
   * agent that created the permit can, with `permits:redeem`. Perform the
   * action on the answer this resolves to and on nothing else: a refusal is a
   * 422 whose `reason` says why (`permit_not_approved`, `permit_expired`,
   * `permit_redemptions_exhausted`, `permit_digest_mismatch`, ...).
   *
   * `requestId` names this one use. If the response is lost, send the same
   * `requestId` again: it returns the first answer with `replayed: true` and
   * uses nothing.
   *
   * @example
   * ```ts
   * import { actionDigest } from '@agledger/sdk';
   *
   * const use = await client.records.redeem(permit.id, {
   *   actionDigest: actionDigest(action), // the action about to run
   *   requestId: 'refund-4711-attempt-1',
   * });
   * ```
   */
  redeem(id: string, params: RedeemPermitParams, options?: RequestOptions): Promise<PermitRedemption> {
    return this.http.post<PermitRedemption>(path`/v1/records/${id}/redeem`, params, options);
  }

  /**
   * The evidence on one permit: who asked for which action, who decided and
   * when, every use, and the checks that hold them together. Needs
   * `audit:read`. `verifyPermitEvidence` from `@agledger/sdk/verify` runs the
   * same checks offline over the permit's audit export.
   */
  getPermitEvidence(id: string, options?: RequestOptions): Promise<PermitEvidenceReport> {
    return this.http.get<PermitEvidenceReport>(path`/v1/records/${id}/permit-evidence`, undefined, options);
  }

  /**
   * Accept a PROPOSED Record (as performer). The optional `message` explains
   * the acceptance (max 2000 chars; the API also accepts `reason`/`notes` as
   * wire-level aliases of the same field).
   */
  accept(id: string, message?: string, options?: RequestOptions): Promise<RecordRow> {
    return this.http.post<RecordRow>(path`/v1/records/${id}/accept`, message ? { message } : {}, options);
  }

  /**
   * Reject a PROPOSED Record (as performer). The optional `message` explains
   * the rejection (max 2000 chars; `reason`/`notes` are wire-level aliases).
   */
  reject(id: string, message?: string, options?: RequestOptions): Promise<RecordRow> {
    return this.http.post<RecordRow>(path`/v1/records/${id}/reject`, message ? { message } : {}, options);
  }

  /**
   * Get the full delegation chain for a Record. Walks every page rather than
   * returning the first: the endpoint caps a page at 1000 rows, so a longer
   * chain came back truncated with nothing on the result saying so. Pass
   * `maxPages` to cap the walk.
   */
  async getChain(id: string, options?: RequestOptions & AutoPaginateOptions): Promise<RecordRow[]> {
    const rows: RecordRow[] = [];
    for await (const row of this.http.paginate<RecordRow>(path`/v1/records/${id}/chain`, undefined, options)) {
      rows.push(row);
    }
    return rows;
  }

  /** Get direct sub-Records of a Record. Page with `cursor`. */
  getSubRecords(id: string, params?: ListParams, options?: RequestOptions): Promise<Page<RecordRow>> {
    return this.http.getPage<RecordRow>(path`/v1/records/${id}/sub-records`, params as Record<string, unknown>, options);
  }

  /** Auto-paginating iterator over the direct sub-Records of a Record. */
  listAllSubRecords(
    id: string,
    params?: ListParams,
    options?: RequestOptions & AutoPaginateOptions,
  ): AsyncGenerator<RecordRow> {
    return this.http.paginate<RecordRow>(path`/v1/records/${id}/sub-records`, params as Record<string, unknown>, options);
  }

  /**
   * Delegate a Record by creating a child Record. Uses the unified
   * `POST /v1/records` endpoint with `parentRecordId` set.
   */
  delegate(id: string, params: DelegateRecordParams, options?: RequestOptions): Promise<RecordRow> {
    return this.create({
      ...params,
      parentRecordId: id,
    }, options);
  }

  /**
   * Create multiple Records in a single request. Each item may carry an
   * `idempotencyKey` for replay-safe high-volume ingest.
   */
  bulkCreate(records: BulkCreateRecordItem[], options?: RequestOptions): Promise<BulkCreateResult> {
    return this.http.post<BulkCreateResult>('/v1/records/bulk', { records }, options);
  }

  /** Fetch multiple Records by ID in a single request (max 100). Results returned in request order; ids that return no Record are listed in `notFound`. */
  batchGet(ids: string[], options?: RequestOptions): Promise<BatchGetRecordsResult> {
    if (ids.length === 0 || ids.length > 100) {
      throw new RangeError(`batchGet requires 1–100 IDs, got ${ids.length}`);
    }
    return this.http.post<BatchGetRecordsResult>('/v1/records/batch', { ids }, options);
  }

  /**
   * Export the per-Record, hash-chained audit trail.
   *
   * Vault entries carry an `_actor` envelope (key id, role, owner id) folded
   * into the canonical payload; the hash chain covers it.
   *
   * Pass `{ evidence: true }` to inline the completion evidence body at each
   * COMPLETION_SUBMITTED entry's `evidence` field, and the filed payload at
   * each DISPUTE_EVIDENCE entry's: an UNSIGNED projection the chain binds by
   * hash via `payload.evidenceHash` or `payload.payloadHash`, which
   * `verifyExport` (`@agledger/sdk/verify`) re-checks. JSON/NDJSON only.
   * `{ receipts: true }` adds a SCITT Receipt per entry when the Server has a
   * signing key configured.
   */
  getAuditExport(
    recordId: string,
    params?: { format?: Exclude<AuditExportFormat, 'html' | 'cose'>; receipts?: boolean; evidence?: boolean },
    options?: RequestOptions,
  ): Promise<RecordAuditExport> {
    return this.http.get<RecordAuditExport>(path`/v1/records/${recordId}/audit-export`, params, options);
  }

  /**
   * Export the per-Record audit trail as a self-contained HTML page and return
   * it as a string. The page carries the complete JSON export in a
   * `<script type="application/json" id="agledger-audit-export">` element, so
   * the same bytes can be read back out of it. The Server serves it as an
   * attachment; this method returns the document itself rather than parsing it.
   * `getAuditExport()` is the call for the JSON form.
   */
  async getAuditExportHtml(recordId: string, options?: RequestOptions): Promise<string> {
    const bytes = await this.http.requestBinary('GET', path`/v1/records/${recordId}/audit-export`, {
      ...options,
      accept: 'text/html',
      params: { format: 'html' },
    });
    return new TextDecoder().decode(bytes);
  }

  /**
   * Fetch the canonical COSE_Sign1 envelope stream for a Record's chain.
   *
   * Returns the chain as `application/cose-sequence`: a concatenation of
   * tagged COSE_Sign1 messages (each begins with `0xd2 0x84 …`). Pair with
   * `@agledger/sdk/verify` for cryptographic verification.
   */
  getAttestation(recordId: string, options?: RequestOptions): Promise<Uint8Array> {
    return this.http.requestBinary('GET', path`/v1/records/${recordId}/attestation`, {
      ...options,
      accept: 'application/cose-sequence',
    });
  }

  /**
   * Fetch the sigstore-bundle v0.3.2 projection of a Record's chain: one
   * bundle per chain entry. For Rekor / in-toto / sigstore-policy-controller
   * ingest. NOT cryptographically verifiable end-to-end (the inner DSSE
   * signature is byte-incompatible with the canonical COSE_Sign1 signature);
   * verify cryptographically via `getAttestation()` (COSE_Sign1) instead.
   */
  getAttestationBundle(
    recordId: string,
    options?: RequestOptions,
  ): Promise<{ data: Array<Record<string, unknown>> }> {
    return this.http.get<{ data: Array<Record<string, unknown>> }>(
      path`/v1/records/${recordId}/attestation.bundle`,
      undefined,
      options,
    );
  }

  /** List Records proposed to the authenticated agent (pending acceptance). */
  listProposals(params?: CursorListParams, options?: RequestOptions): Promise<Page<RecordRow>> {
    return this.http.getPage<RecordRow>('/v1/records/agent/proposals', params as Record<string, unknown>, options);
  }

  /**
   * Hand a Record back as its named performer: work you hold and cannot or will
   * not do. Taken at CREATED (once the proposal is accepted or the Record
   * registered), at ACTIVE and at REVISION_REQUESTED, including on a Record
   * created with `autoActivate`. The Record moves to REJECTED and reads
   * `performerDecline` (the status it was declined from, the reason, the
   * instant) and `terminalReason: 'PERFORMER_DECLINE'`. `reason` is required
   * (max 2000 chars). Backed by `POST /v1/records/{id}/decline`.
   */
  decline(id: string, reason: string, options?: RequestOptions): Promise<RecordRow> {
    return this.http.post<RecordRow>(path`/v1/records/${id}/decline`, { reason }, options);
  }

  /**
   * Answer a notarized Record as the performer it names: `ACKNOWLEDGED` or
   * `CONTESTED`, with an optional `statement` (max 2000 chars). The answer is a
   * signed entry on the Record's own chain and `performerResponse` reads the
   * latest. The Record stays RECORDED: this is not a state transition, a
   * dispute or a verdict. Backed by `POST /v1/records/{id}/performer-response`.
   */
  performerResponse(
    id: string,
    response: PerformerResponseKind,
    statement?: string,
    options?: RequestOptions,
  ): Promise<RecordRow> {
    const body: Record<string, unknown> = { response };
    if (statement !== undefined) body.statement = statement;
    return this.http.post<RecordRow>(path`/v1/records/${id}/performer-response`, body, options);
  }

  /** Request revision after principal rejection (rework loop). Principal only. */
  requestRevision(id: string, reason?: string, options?: RequestOptions): Promise<RecordRow> {
    return this.http.post<RecordRow>(path`/v1/records/${id}/revision`, reason ? { reason } : {}, options);
  }

  /** Create a Record and immediately activate it. Three API calls (create → register → activate): if a step fails, the Record ID is in the error. */
  async createAndActivate(params: CreateRecordParams, options?: RequestOptions): Promise<RecordRow> {
    const record = await this.create(params, options);
    await this.transition(record.id, 'register', undefined, options);
    return this.transition(record.id, 'activate', undefined, options);
  }

  /** Submit the principal verdict (accept/reject) on a Record completion. */
  submitVerdict(id: string, params: SubmitVerdictParams, options?: RequestOptions): Promise<VerdictResult> {
    return this.http.post<VerdictResult>(path`/v1/records/${id}/verdict`, params, options);
  }

  /** Get the delegation graph for a Record. */
  getGraph(id: string, options?: RequestOptions): Promise<RecordGraph> {
    return this.http.get<RecordGraph>(path`/v1/records/${id}/graph`, undefined, options);
  }

  /**
   * Verdict statistics for the authenticated agent: per (principal, performer)
   * pair counters of accept / reject / cancel-after-completion, decomposed into
   * `asPrincipal` and `asPerformer`. Agent role only; admin/platform get 403
   * with a hint.
   */
  myVerdictStatistics(options?: RequestOptions): Promise<VerdictStatistics> {
    return this.http.get<VerdictStatistics>('/v1/records/me/verdict-statistics', undefined, options);
  }

  /**
   * The display statuses this Record can reach now: its own `validTransitions`
   * as the Server served it, or, on a row read without them, what some Record
   * at its status can reach (`GET /lifecycle`). No API call.
   */
  getValidTransitions(record: RecordRow): readonly string[] {
    return record.validTransitions ?? getTransitions(record.status);
  }
}
