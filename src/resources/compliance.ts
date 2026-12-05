import { path } from '../path.js';
import type { HttpClient } from '../http.js';
import type {
  ComplianceExport,
  ExportComplianceParams,
  AiImpactAssessment,
  CreateAiImpactAssessmentParams,
  ComplianceRecord,
  CreateComplianceRecordParams,
  AuditStreamParams,
  AuditStreamResult,
  AuditVaultExportParams,
  AuditVaultExportEntry,
  AuditVaultExportPage,
  AutoPaginateOptions,
  SchemaChainExport,
  SchemaChainExportParams,
  VaultCheckpoint,
  VaultHistorySealList,
  VaultHistorySealProof,
  ListVaultCheckpointsParams,
  Page,
  CursorListParams,
  RequestOptions,
} from '../types.js';
import { ConfigurationError, PaginationLimitError } from '../errors.js';

/**
 * Compliance, audit, and EU AI Act reporting surface. The `stream` method is
 * backed by the SIEM NDJSON endpoint at `/v1/siem/stream`.
 */
export class ComplianceResource {
  constructor(private readonly http: HttpClient) {}

  /** Create a compliance data export. It is assembled inside this call and comes back `ready`: follow `downloadUrl`. */
  export(params: ExportComplianceParams, options?: RequestOptions): Promise<ComplianceExport> {
    return this.http.post<ComplianceExport>('/v1/compliance/export', params, options);
  }

  /** Read a compliance export's metadata. The only lifecycle to check is `expiresAt`. */
  getExportStatus(exportId: string, options?: RequestOptions): Promise<ComplianceExport> {
    return this.http.get<ComplianceExport>(path`/v1/compliance/export/${exportId}`, undefined, options);
  }

  /**
   * Download a completed compliance export created with `format: 'json'`.
   * An export created as `csv` or `html` is served in that format:
   * `downloadExportText()` returns it.
   */
  downloadExport(exportId: string, options?: RequestOptions): Promise<Record<string, unknown>> {
    return this.http.get(path`/v1/compliance/export/${exportId}/download`, undefined, options);
  }

  /**
   * Download a completed compliance export as the text the Server sent: the
   * CSV file or the HTML report for an export created with `format: 'csv'`
   * or `'html'` (a `json` export comes back as its JSON text).
   */
  async downloadExportText(exportId: string, options?: RequestOptions): Promise<string> {
    const bytes = await this.http.requestBinary('GET', path`/v1/compliance/export/${exportId}/download`, {
      ...options,
      accept: 'text/csv, text/html, application/json',
    });
    return new TextDecoder().decode(bytes);
  }

  /** Create an AI impact assessment for a Record (EU AI Act). */
  createAssessment(recordId: string, params: CreateAiImpactAssessmentParams, options?: RequestOptions): Promise<AiImpactAssessment> {
    return this.http.post<AiImpactAssessment>(path`/v1/records/${recordId}/ai-impact-assessment`, params, options);
  }

  /** Get the AI impact assessment for a Record. */
  getAssessment(recordId: string, options?: RequestOptions): Promise<AiImpactAssessment> {
    return this.http.get<AiImpactAssessment>(path`/v1/records/${recordId}/ai-impact-assessment`, undefined, options);
  }

  /** Create a compliance record (attestation) for a Record. */
  createRecord(recordId: string, params: CreateComplianceRecordParams, options?: RequestOptions): Promise<ComplianceRecord> {
    return this.http.post<ComplianceRecord>(path`/v1/records/${recordId}/compliance-records`, params, options);
  }

  /** List compliance records for a Record. */
  listRecords(recordId: string, params?: CursorListParams, options?: RequestOptions): Promise<Page<ComplianceRecord>> {
    return this.http.getPage<ComplianceRecord>(path`/v1/records/${recordId}/compliance-records`, params as Record<string, unknown>, options);
  }

  /** Get a specific compliance record. */
  getRecord(recordId: string, complianceRecordId: string, options?: RequestOptions): Promise<ComplianceRecord> {
    return this.http.get<ComplianceRecord>(path`/v1/records/${recordId}/compliance-records/${complianceRecordId}`, undefined, options);
  }

  /**
   * Export the entire audit vault (platform-wide; admin-only), one page.
   *
   * A page with `heldBack: true` stopped short of entries a long transaction
   * on the Server has not committed, and can come back empty with `hasMore:
   * true`. That is not the end: wait `retryAfterSeconds` and send the same
   * `nextCursor` again. The auto-paginating walk over this route does that for
   * you and raises `StreamHeldBackError` when the Server holds the stream
   * back too long. A 503 `STREAM_WATERMARK_UNAVAILABLE` served no page: retry
   * the same request. To verify the export offline, walk it a page at a time
   * with {@link exportAuditVaultPages} and hand the pages to
   * `verifyBulkExport` from `@agledger/sdk/verify`.
   *
   * @example Verify the pages of a walk
   * ```ts
   * import { verifyBulkExport } from '@agledger/sdk/verify';
   *
   * const pages = [];
   * for await (const page of client.compliance.exportAuditVaultPages()) pages.push(page);
   * console.log(verifyBulkExport(pages, { trustAnchors: [pin] }).verdict);
   * ```
   */
  exportAuditVault(params?: AuditVaultExportParams, options?: RequestOptions): Promise<AuditVaultExportPage> {
    return this.http.get<AuditVaultExportPage>('/v1/audit-vault/export', params as Record<string, unknown>, options);
  }

  /**
   * Auto-paginating walk over {@link exportAuditVault}: yields each entry. On a
   * held-back page (`heldBack: true`, possibly empty) it waits
   * `retryAfterSeconds` and resends the same cursor rather than ending the
   * walk, and throws `StreamHeldBackError` carrying the cursor to resume
   * from when the Server asks for more than 300 seconds or holds the stream
   * back 20 pages in a row.
   */
  exportAuditVaultAll(
    params?: Omit<AuditVaultExportParams, 'cursor'>,
    options?: RequestOptions & AutoPaginateOptions,
  ): AsyncGenerator<AuditVaultExportEntry, void, undefined> {
    return this.http.paginate<AuditVaultExportEntry>('/v1/audit-vault/export', params, options);
  }

  /**
   * The walk of {@link exportAuditVaultAll}, a whole page at a time: each page
   * as the Server sent it, `exportMetadata` (the signing keys and key
   * statements the entries verify under) and `chainMetadata` included, and a
   * held-back page yielded before its cursor is resent. Collect every page and
   * hand them to `verifyBulkExport` from `@agledger/sdk/verify`, which
   * verifies each chain the walk holds and says whether the walk is complete.
   * `maxPages` stops the walk early on purpose; a page that ends the walk with
   * a `nextCursor` then reads as an incomplete walk, never a whole one.
   *
   * @example Verify a whole walk of the bulk export
   * ```ts
   * import { verifyBulkExport } from '@agledger/sdk/verify';
   *
   * const pages = [];
   * for await (const page of client.compliance.exportAuditVaultPages({ from: '2026-12-01T00:00:00Z' })) pages.push(page);
   * const result = verifyBulkExport(pages, { trustAnchors: [process.env.AGLEDGER_VAULT_KEY_PIN!] });
   * console.log(result.verdict, result.walk.endsAtNullCursor, result.chains.length);
   * ```
   */
  exportAuditVaultPages(
    params?: Omit<AuditVaultExportParams, 'cursor' | 'format'>,
    options?: RequestOptions & Pick<AutoPaginateOptions, 'maxPages'>,
  ): AsyncGenerator<AuditVaultExportPage, void, undefined> {
    return this.http.paginatePages<AuditVaultExportPage>('/v1/audit-vault/export', params, options);
  }

  /**
   * Export one org's schema-registry chain, paginated: the `SCHEMA_REGISTERED`
   * and `SCHEMA_IMPORTED` Signed Statements its registrations wrote and the
   * `SCHEMA_DIGEST_MISMATCH` entries for a federation import the Server
   * refused. `serverWide: true` exports the chain of registrations that have no
   * owning org instead. Platform keys name `orgId` (or `serverWide`); admin
   * keys may omit it. A Record's `exportMetadata.schemaRef` names the entry
   * that registered its schema.
   */
  exportSchemaChain(params?: SchemaChainExportParams, options?: RequestOptions): Promise<SchemaChainExport> {
    return this.http.get<SchemaChainExport>('/v1/audit-vault/schema-chain/export', params as Record<string, unknown>, options);
  }

  /**
   * Every page of {@link exportSchemaChain}, from the first to the one whose
   * `nextCursor` is null, each as the Server sent it. Hand them to
   * `verifySchemaChainExport` from `@agledger/sdk/verify`, which verifies the
   * chain, holds it to the org id its entries sign, and says whether the walk
   * is complete.
   *
   * @example Verify one org's schema-registry chain
   * ```ts
   * import { verifySchemaChainExport } from '@agledger/sdk/verify';
   *
   * const pages = [];
   * for await (const page of client.compliance.exportSchemaChainPages({ orgId })) pages.push(page);
   * const result = verifySchemaChainExport(pages, { trustAnchors: [process.env.AGLEDGER_VAULT_KEY_PIN!] });
   * console.log(result.verdict, result.orgId, result.serverStatement.total);
   * ```
   */
  exportSchemaChainPages(
    params?: Omit<SchemaChainExportParams, 'cursor' | 'format'>,
    options?: RequestOptions & Pick<AutoPaginateOptions, 'maxPages'>,
  ): AsyncGenerator<SchemaChainExport, void, undefined> {
    return this.http.paginatePages<SchemaChainExport>('/v1/audit-vault/schema-chain/export', params, options);
  }

  /**
   * List the history seals: each a post-quantum (ML-DSA) signature over the
   * tip of every chain, written when a vault key of another algorithm
   * (Ed25519, ES256 or ES384) was retired. One seal per retired key, so the
   * list is complete in one call. Verify each `coseSign1` under the key
   * `signingKeyId` names at `GET /v1/verification-keys`. Needs
   * `compliance:read` (admin or platform).
   */
  listHistorySeals(options?: RequestOptions): Promise<VaultHistorySealList> {
    return this.http.get<VaultHistorySealList>('/v1/audit-vault/history-seals', undefined, options);
  }

  /**
   * Inclusion proof of one chain's tip in a history seal. `chainKey` is a
   * record id, the platform-ops sentinel
   * `00000000-0000-0000-0000-000000000000`, or a schema chain's derived key
   * (the `recordId` its checkpoints carry). A seal that holds no leaf for the
   * chain, or a chain outside the caller's org, answers 404.
   */
  getHistorySealProof(sealId: string, chainKey: string, options?: RequestOptions): Promise<VaultHistorySealProof> {
    return this.http.get<VaultHistorySealProof>(path`/v1/audit-vault/history-seals/${sealId}/proof`, { chainKey }, options);
  }

  /**
   * List vault checkpoints for offline integrity verification. Filter by
   * `recordId` to scope to a single record, or omit to walk the global chain.
   */
  listVaultCheckpoints(
    params?: ListVaultCheckpointsParams,
    options?: RequestOptions,
  ): Promise<Page<VaultCheckpoint>> {
    return this.http.getPage<VaultCheckpoint>(
      '/v1/audit-vault/checkpoints',
      params as Record<string, unknown>,
      options,
    );
  }

  /**
   * Pull audit events as NDJSON for SIEM ingestion.
   * Requires `audit:read` scope. Route mounted at `/v1/siem/stream`.
   *
   * Open a walk with `since`; continue it by sending the previous result's
   * `cursor` back verbatim. Never rebuild `since` from a cursor: rows written
   * in one transaction share a `created_at`, so a time-only boundary skips
   * every row sharing the newest instant.
   *
   * Forward every page before you test whether the walk can continue. A page
   * with rows and no cursor cannot be resumed past, and dropping it loses
   * exactly the rows the cursor walk exists to keep. `streamAll` raises
   * {@link PaginationLimitError} on that page rather than returning quietly.
   *
   * @example
   * ```ts
   * let page = await client.compliance.stream({ since: '2026-01-01T00:00:00Z', limit: 500 });
   * for (;;) {
   *   for (const event of page.events) await sendToSiem(event);
   *   if (!page.hasMore) break;
   *   if (!page.cursor) throw new Error('SIEM stream gave rows with no resume cursor');
   *   page = await client.compliance.stream({ cursor: page.cursor, limit: 500 });
   * }
   * ```
   */
  async stream(params: AuditStreamParams, options?: RequestOptions): Promise<AuditStreamResult> {
    assertStreamStart(params);
    const { data, cursor, holdbackSeconds } = await this.http.getNdjson(
      '/v1/siem/stream',
      params as unknown as Record<string, unknown>,
      options,
    );
    return {
      events: data,
      cursor,
      // Not `data.length >= limit`: the Server holds back rows whose
      // transaction is still open, so a short page is not the end of the
      // stream. Whether this poll produced rows is the only honest local signal.
      hasMore: data.length > 0,
      holdbackSeconds,
    };
  }

  /**
   * Auto-paginating async iterator for SIEM streaming. Follows the cursor
   * until the stream is exhausted.
   *
   * The first request uses whatever the caller passed, `since` or `cursor`;
   * every later one sends the previous page's cursor back verbatim. The cursor
   * is never taken apart, because the instant half of it does not address a
   * position inside a group of rows that share one `created_at`.
   *
   * Unbounded, it runs behind a 100-page runaway guard, and hitting that guard
   * throws {@link PaginationLimitError}: a SIEM feed that stops early and says
   * nothing reads as a quiet window with no events in it. Pass `maxPages` to
   * take a bounded slice on purpose.
   */
  async *streamAll(
    params: AuditStreamParams,
    options?: RequestOptions & { maxPages?: number },
  ): AsyncGenerator<Record<string, unknown>, void, undefined> {
    assertStreamStart(params);
    const ceilingIsDefault = options?.maxPages === undefined;
    const maxPages = options?.maxPages ?? 100;
    let next: AuditStreamParams = params;
    let yielded = 0;
    let page = 0;

    for (; page < maxPages; page++) {
      const result = await this.stream(next, options);
      for (const event of result.events) {
        yield event;
        yielded++;
      }
      if (result.events.length === 0) return;
      if (!result.cursor) {
        // Rows came back with no resume position, so the walk cannot advance
        // and the caller asked for no bound. Stopping here would hand back a
        // prefix of the stream that reads as all of it.
        throw new PaginationLimitError(
          '/v1/siem/stream',
          page + 1,
          yielded,
          maxPages,
          `SIEM stream returned ${result.events.length} event(s) with no ` +
            `X-AGLedger-Stream-Cursor after ${yielded} item(s), so the walk cannot resume ` +
            'past them. Retry from the last cursor you held; the rows yielded so far are a ' +
            'prefix of the stream, not all of it.',
        );
      }
      // Carry the page shape forward, drop the start position: `since` and
      // `cursor` are mutually exclusive and only the cursor advances.
      next = { cursor: result.cursor, limit: params.limit, format: params.format };
    }

    if (ceilingIsDefault) {
      throw new PaginationLimitError('/v1/siem/stream', page, yielded, maxPages);
    }
  }
}

/**
 * `since` opens a walk and `cursor` continues one; the endpoint takes exactly
 * one of them. Sending both is a 400, and so is sending neither: the spec
 * makes `since` required unless `cursor` is present. Dropping or inventing one
 * silently here would pick a start position the caller did not ask for.
 */
function assertStreamStart(params: AuditStreamParams): void {
  if (params.since === undefined && params.cursor === undefined) {
    throw new ConfigurationError(
      "SIEM stream needs 'since' or 'cursor': 'since' opens a walk at an instant and " +
        "'cursor' continues one from the previous result's cursor. Sending neither is " +
        'rejected by the endpoint.',
    );
  }
  if (params.since !== undefined && params.cursor !== undefined) {
    throw new ConfigurationError(
      "SIEM stream takes 'since' or 'cursor', not both: 'since' opens a walk and 'cursor' " +
        'continues one. Pass the previous result\'s cursor verbatim to continue, and drop ' +
        "'since'.",
    );
  }
}
