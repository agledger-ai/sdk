import { path } from '../path.js';
import type { HttpClient } from '../http.js';
import type {
  RequestOptions,
  OrgAdminRead,
  OrgReadsCheckpoint,
  OrgReadsCheckpointPage,
  ListOrgAdminReadsParams,
  ListOrgReadsCheckpointsParams,
  CosignCheckpointParams,
  OrgReadsInclusionProof,
  VaultCheckpoint,
  ListVaultCheckpointsParams,
  AutoPaginateOptions,
  VaultCheckpointPage,
  VaultCheckpointingSchedule,
  Page,
} from '../types.js';

/**
 * Org-admin reads checkpoint surface: SCITT-style signed tree heads
 * (`/v1/audit/org-reads/checkpoints/*`). Each cross-party admin read is
 * logged into a per-org Merkle log and periodically anchored on a schedule the Server sets.
 */
export class OrgReadsCheckpointsResource {
  constructor(private readonly http: HttpClient) {}

  /**
   * List recent signed checkpoints for the calling org, newest first.
   *
   * The result carries `checkpointing`, the checkpoint schedule. Checkpoints
   * are written periodically, so an empty `data` with `lastCheckpointAt: null`
   * is a log whose first checkpoint has not been written, not a missing one. Compare against
   * {@link listReads}, which lists the leaves the checkpoints cover: nothing
   * there means nothing has been logged.
   */
  list(
    params?: ListOrgReadsCheckpointsParams,
    options?: RequestOptions,
  ): Promise<OrgReadsCheckpointPage> {
    return this.http.get<OrgReadsCheckpointPage>(
      '/v1/audit/org-reads/checkpoints',
      params as Record<string, unknown>,
      options,
    );
  }

  /**
   * List the read-transparency log entries the checkpoints cover, oldest first
   * in `leafIndex` order. One row per qualifying cross-party admin read.
   *
   * Read it alongside {@link list}: an empty listing here means no qualifying
   * read has been logged, while rows here with no checkpoint mean no checkpoint
   * has covered them yet. Verify one row against a checkpoint with
   * {@link OrgReadsCheckpointsResource.proof}, passing its `leafIndex`.
   */
  listReads(
    params?: ListOrgAdminReadsParams,
    options?: RequestOptions,
  ): Promise<Page<OrgAdminRead>> {
    return this.http.getPage<OrgAdminRead>(
      '/v1/audit/org-reads',
      params as Record<string, unknown>,
      options,
    );
  }

  /** Get a single checkpoint by ID. */
  get(id: string, options?: RequestOptions): Promise<OrgReadsCheckpoint> {
    return this.http.get<OrgReadsCheckpoint>(
      path`/v1/audit/org-reads/checkpoints/${id}`,
      undefined,
      options,
    );
  }

  /**
   * Attach a witness cosignature to a checkpoint. The witness's signature
   * format/algorithm is the customer's choice; the API stores the bytes verbatim.
   */
  cosign(id: string, params: CosignCheckpointParams, options?: RequestOptions): Promise<OrgReadsCheckpoint> {
    return this.http.post<OrgReadsCheckpoint>(
      path`/v1/audit/org-reads/checkpoints/${id}/cosign`,
      params,
      options,
    );
  }

  /**
   * Get the inclusion proof for one leaf within this checkpoint.
   *
   * `leaf` is the zero-based Merkle position, which is what
   * {@link OrgAdminRead.leafIndex} carries: pass that value straight through.
   * Every proof served reproduces the checkpoint's signed root. A 409 means the
   * log is missing a leaf the checkpoint signed, or holds leaf hashes that no
   * longer reproduce that root; `admin.vault.scan` checks every leaf.
   */
  proof(id: string, leaf: number, options?: RequestOptions): Promise<OrgReadsInclusionProof> {
    return this.http.get<OrgReadsInclusionProof>(
      path`/v1/audit/org-reads/checkpoints/${id}/proof`,
      { leaf },
      options,
    );
  }
}

/**
 * Vault checkpoint surface: per-record signed Merkle anchors, written
 * periodically, that survive removed or rewritten chain entries. Pair with `records.getAuditExport()` to
 * cross-check the live chain against checkpoint anchors offline.
 */
export class VaultCheckpointsResource {
  constructor(private readonly http: HttpClient) {}

  /**
   * List vault checkpoints (optionally filtered to one record).
   *
   * The result carries `checkpointing`, the checkpoint schedule. An empty `data`
   * with `lastCheckpointAt: null` means the first checkpoint has not been written yet,
   * which is the normal state of a fresh install and not a missing anchor.
   */
  async list(
    params?: ListVaultCheckpointsParams,
    options?: RequestOptions,
  ): Promise<VaultCheckpointPage> {
    const { page, envelope } = await this.http.getPageWithEnvelope<VaultCheckpoint>(
      '/v1/audit-vault/checkpoints',
      params as Record<string, unknown>,
      options,
    );
    return envelope.checkpointing
      ? { ...page, checkpointing: envelope.checkpointing as VaultCheckpointingSchedule }
      : page;
  }

  /**
   * Every page of {@link list}, from the first to the one whose `nextCursor`
   * is null, each the response body as the Server sent it. Hand them to
   * `verifyBulkExport` or `verifySchemaChainExport` from `@agledger/sdk/verify`
   * as `checkpoints`: each signed checkpoint filed under a chain the walk
   * holds is verified and held to the entry at its position, and
   * `chains[].heldTo` says whether a signed checkpoint holds the chain's end.
   * `maxPages` stops the walk early on purpose.
   *
   * @example
   * ```ts
   * import { verifyBulkExport } from '@agledger/sdk/verify';
   *
   * const checkpoints = [];
   * for await (const page of client.audit.vaultCheckpoints.listPages()) checkpoints.push(page);
   * const result = verifyBulkExport(pages, { trustAnchors: [pin], checkpoints });
   * console.log(result.chains.filter((c) => c.heldTo.by === 'signed_checkpoint').length);
   * ```
   */
  listPages(
    params?: Omit<ListVaultCheckpointsParams, 'cursor'>,
    options?: RequestOptions & Pick<AutoPaginateOptions, 'maxPages'>,
  ): AsyncGenerator<VaultCheckpointPage, void, undefined> {
    return this.http.paginatePages<VaultCheckpointPage>('/v1/audit-vault/checkpoints', params, options);
  }
}

/**
 * Audit resource: verifiable read-trail + vault-checkpoint surface.
 *
 * - `orgReadsCheckpoints`: SCITT-style cross-party read proofs (one per
 *   org-admin cross-party read).
 * - `vaultCheckpoints`: per-record signed Merkle anchors, written
 *   periodically, used to detect removed or rewritten chain entries offline.
 */
export class AuditResource {
  readonly orgReadsCheckpoints: OrgReadsCheckpointsResource;
  readonly vaultCheckpoints: VaultCheckpointsResource;

  constructor(http: HttpClient) {
    this.orgReadsCheckpoints = new OrgReadsCheckpointsResource(http);
    this.vaultCheckpoints = new VaultCheckpointsResource(http);
  }
}
