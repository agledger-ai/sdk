/**
 * Offline verification of an AGLedger record audit export, and of a walk of
 * the bulk or schema-chain export.
 *
 * Thin adapter over `@agledger/verify-core`: the single shared verification
 * core (COSE_Sign1 / RFC 9052 hash-chain walk, ML-DSA, ES384, ES256 or
 * Ed25519, the signed key-statement walk and the history seal) that the CLI,
 * MCP server, and `@agledger/verify`
 * also build on. This module maps the SDK's `RecordAuditExport` response type
 * onto the core's structural input and re-exports the option and result types
 * so `@agledger/sdk/verify` keeps a stable surface. `verifyBulkExport` and
 * `verifySchemaChainExport` do the same for the pages of
 * `compliance.exportAuditVaultPages()` and `compliance.exportSchemaChainPages()`.
 * Beside them it re-exports the values a caller needs to read a document and a result
 * without catching an exception: `auditVaultExportKind` and
 * `NOT_A_RECORD_EXPORT` say what a document that is not a record's audit
 * export is, `pinPredatesDetail` words the result of a pin from before the
 * Server moved to ML-DSA, `unverifiableDetail` words an `'unverifiable'`
 * result, and `uncomputableNote` the line a `'failed'` one shows for the
 * checks this host could not compute.
 *
 * Format version 2.0: each entry carries a canonical COSE_Sign1 (RFC 9052 §4.4,
 * tag 18) envelope over an in-toto v1 Statement payload. The chain links via
 * sha256 of the envelope bytes; the per-entry signature is the COSE signature
 * itself.
 */
import {
  verifyAuditExport,
  verifyBulkExport as coreVerifyBulkExport,
  verifyOrgReadCheckpoint as coreVerifyOrgReadCheckpoint,
  verifyOrgReadLog as coreVerifyOrgReadLog,
  verifyOrgReadProof as coreVerifyOrgReadProof,
  verifyPermitEvidence as coreVerifyPermitEvidence,
  verifySchemaChainExport as coreVerifySchemaChainExport,
} from '@agledger/verify-core';

export {
  NODE_FLOOR,
  NOT_A_RECORD_EXPORT,
  PERMIT_EVIDENCE_CHECKS,
  actionDigest,
  anchorObjectKeyOfPath,
  auditVaultExportKind,
  belowFloorNotice,
  capVerdict,
  hostRefusalCause,
  isPermitExport,
  orgReadDocumentKind,
  pinPredatesDetail,
  readComplianceRecords,
  runtimeBelowFloor,
  schemaCheckpointKey,
  uncomputableNote,
  unverifiableDetail,
  walkOrder,
} from '@agledger/verify-core';
export type { PermitEvidence, PermitEvidenceActor, PermitEvidenceCheck, PermitEvidenceCheckName, PermitEvidenceNotChecked, RuntimeBelowFloor } from '@agledger/verify-core';
import type {
  BulkExportPage,
  ExportWalkInput,
  SchemaChainExportPage,
  VaultCheckpointsPage,
  OrgReadDumpRow,
  PermitEvidence,
  VerifyOrgReadCheckpointResult,
  VerifyOrgReadLogResult,
  VerifyOrgReadOptions,
  VerifyOrgReadProofResult,
  VerifyBulkExportOptions as CoreVerifyBulkExportOptions,
  VerifyBulkExportResult,
  VerifyExportOptions as CoreVerifyExportOptions,
  VerifyExportResult,
  VerifySchemaChainExportOptions as CoreVerifySchemaChainExportOptions,
  VerifySchemaChainExportResult,
} from '@agledger/verify-core';
import type { AuditVaultExportPage, ComplianceRecord, OrgAdminRead, OrgReadsCheckpoint, OrgReadsCheckpointPage, OrgReadsInclusionProof, Page, RecordAuditExport, SchemaChainExport, VaultCheckpointPage } from '../types.js';

export type {
  VerifyExportResult,
  EntryVerificationResult,
  SuppliedKeyEntry,
  FailureCode,
  AgentPublicKeyJwk,
  AgentKeyEntry,
  FederationKeyEntry,
  FederationKeyHistoryDocument,
  DistrustedKey,
  KeyTrustReport,
  KeyTrustNote,
  KeyTrustStatus,
  Verdict,
  KeyRegistryFinding,
  KeyRegistryFindingCode,
  OptionalCheck,
  ExportOptionalCheck,
  CheckApplicability,
  CheckpointEvidenceReport,
  ReceiptCounts,
  Uncomputable,
  UncomputableAlgorithm,
  AnchorDocumentInput,
  AnchorVerdict,
  AnchorDisagreementCode,
  AnchorNotComparableReason,
  AcknowledgementReport,
  AcknowledgementSource,
  AcknowledgementVerdict,
  ExportAnchorsReport,
  CheckpointCoverageReport,
  ComplianceRecordInput,
  AttestationReport,
  AttestationEntryReport,
  VerifyBulkExportResult,
  VerifySchemaChainExportResult,
  ExportChainResult,
  ExportWalkReport,
  ExportWalkFinding,
  ExportWalkResultBase,
  ExportReadTime,
  ExportWalkInput,
  BulkExportPage,
  SchemaChainExportPage,
  ExportPageRow,
  ExportPageMetadata,
  BulkWalkChainSet,
  BulkWalkQuery,
  ReadTimeSource,
  VerdictCap,
  VerdictCapReason,
  ChainHeldTo,
  ListedCheckpointOutcome,
  VaultCheckpointsPage,
  VaultCheckpointRow,
  WalkAnchorsReport,
  WalkAcknowledgements,
  VerifyOrgReadOptions,
  VerifyOrgReadCheckpointResult,
  VerifyOrgReadProofResult,
  VerifyOrgReadLogResult,
  OrgReadFinding,
  OrgReadCosignatureReport,
  OrgReadCheckpointReport,
  OrgReadLeafReport,
  OrgReadListedCheckpoint,
  OrgReadCosignerKey,
  OrgReadDumpRow,
} from '@agledger/verify-core';

/**
 * The options of {@link verifyExport}: verify-core's, with `complianceRecords`
 * also taking what `compliance.getRecord()` and `compliance.listRecords()`
 * return as they are.
 */
export type VerifyExportOptions = Omit<CoreVerifyExportOptions, 'complianceRecords'> & {
  complianceRecords?:
    | CoreVerifyExportOptions['complianceRecords']
    | ComplianceRecord
    | ReadonlyArray<ComplianceRecord>
    | { data: ReadonlyArray<ComplianceRecord> };
};


/** The pages `checkpoints` takes: verify-core's shape, or `audit.vaultCheckpoints.list()` and `listPages()` output as is. */
type CheckpointPages = ReadonlyArray<VaultCheckpointsPage | VaultCheckpointPage>;

/**
 * The options of {@link verifyBulkExport}: verify-core's, with `checkpoints`
 * also taking the pages `audit.vaultCheckpoints.listPages()` yields.
 */
export type VerifyBulkExportOptions = Omit<CoreVerifyBulkExportOptions, 'checkpoints'> & { checkpoints?: CheckpointPages };

/**
 * The options of {@link verifySchemaChainExport}: verify-core's, with
 * `checkpoints` also taking the pages `audit.vaultCheckpoints.listPages()` yields.
 */
export type VerifySchemaChainExportOptions = Omit<CoreVerifySchemaChainExportOptions, 'checkpoints'> & { checkpoints?: CheckpointPages };

/**
 * Verify a walk of the bulk audit export (`GET /v1/audit-vault/export`)
 * offline: the pages `compliance.exportAuditVaultPages()` yields, from the
 * first to the one whose `nextCursor` is null, in the order the walk served
 * them (the order that method yields them): each page's cursor is held to the
 * page before it. A page may also be given as the NDJSON text of
 * `?format=ndjson`, and one page alone is a walk of one page.
 *
 * Each chain the walk holds is verified as `verifyExport` verifies a record
 * export of its entries, with the keys and key statements every page carries
 * merged; bytes that differ between pages under one id fail
 * `EXPORT_PAGE_CONFLICT`. `result.chains` lists each chain with its
 * `extent`: `'whole'` when the walk holds it from position 1 to the walk's
 * end, `'slice'` otherwise (a `from` filter, a walk begun past its first
 * page, any `to` bound, a filter the pages do not establish, or a walk that
 * stops early), with `sliceReason`. A slice's entries and links are verified
 * and it reads `'unanchored'` at best. `result.query` says which filter the
 * pages establish: from the walk's cursors, or from a page's
 * `bulkExport.queryHash` (a page an org admin read).
 * `result.walk` says whether the walk is established as complete
 * (`walk.incomplete` gives each reason: a last page with a `nextCursor`, a
 * held-back last page, a cursor that does not follow the page before it).
 * `result.verdict` is the worst chain's, and `'failed'` on any finding on the
 * pages themselves (`result.findings`); it is `null` when the walk holds no
 * entries (`result.empty`), since nothing was verified. Read `verdict`.
 *
 * Each page states when the Server read it (`exportMetadata.exportDate`), and
 * a batched entry served on a page with no inclusion proof is judged against
 * that page's own read time: written within 300 seconds before it, the entry
 * reads as waiting for its batch head; written earlier, it fails
 * `BATCH_UNATTESTED`. `options.exportDate` is when the last page was read
 * (RFC 3339), for pages that state no read time (a Server before 4.0.0
 * serves those); a page that states one is read at its own. A batched entry
 * on a page nothing dates fails `BATCH_UNATTESTED`, and
 * `result.readTime.undated` lists them. `result.readTime` says which source
 * dated the walk (`'pages'`, `'option'` or `'mixed'`) and each chain
 * (`readTime.chains`). An option this function does not read throws
 * `TypeError`, as on `verifyExport`.
 *
 * Each chain is verified through the last position the walk holds of it, and
 * `chains[].heldTo` says what holds it there: `'page_content'`, or
 * `'signed_checkpoint'` when `options.checkpoints` (pages of
 * `GET /v1/audit-vault/checkpoints`, as `audit.vaultCheckpoints.listPages()`
 * yields them) lists a signed checkpoint of that position. Each listed
 * checkpoint filed under a chain the walk holds is verified and held to the
 * entry at its position: a different `payloadHash` fails
 * `CHECKPOINT_HASH_MISMATCH`, and one signed before the walk's read time
 * above the last entry of a chain whose tip the walk establishes fails
 * `CHECKPOINT_ROW_MISSING`. A chain held from position 1 to a position a
 * checkpoint signs is `'whole'` through it.
 *
 * `options.anchorDocuments` compares each anchor document with the chain it
 * signs, as on `verifyExport`, judged through the walk's read time (the
 * latest page read time, `result.readTime.exportDate`) less one second; with
 * no read time an anchor at or below the last entry the walk holds of its
 * chain is judged and one above it is listed. Where more than one failure
 * applies to a chain, `brokenAt` names an acknowledgement that does not
 * verify first, then a fork, then a cut or a rewrite. On a slice, an anchor
 * outside the run held reads `chain_held_in_part`. The acknowledgements of
 * lost history come from the platform-ops chain when the walk holds it whole
 * (a walk under a platform key). `result.anchors` gives every verdict with
 * its `chainKey`. A walk takes no `complianceRecords`, and a bulk walk no
 * `expectedEntryCount`.
 *
 * `result.serverStatement.hashChainValid` is each page's own unsigned word on
 * its rows, beside the verdict and no part of it.
 *
 * @example Verify a whole walk under a pinned key
 * ```ts
 * import { verifyBulkExport } from '@agledger/sdk/verify';
 *
 * const pages = [];
 * for await (const page of client.compliance.exportAuditVaultPages()) pages.push(page);
 * const checkpoints = [];
 * for await (const page of client.audit.vaultCheckpoints.listPages()) checkpoints.push(page);
 * const result = verifyBulkExport(pages, { trustAnchors: [process.env.AGLEDGER_VAULT_KEY_PIN!], checkpoints });
 * if (result.verdict === null) console.log('The walk holds no entries: nothing was verified.');
 * else if (!result.walk.endsAtNullCursor) console.warn('Not a whole walk:', result.walk.incomplete.join(' '));
 * for (const c of result.chains.filter((c) => c.result.verdict !== 'trusted')) {
 *   console.warn(c.chainKey, c.extent, c.heldTo.by, c.result.verdict, c.sliceReason ?? c.result.brokenAt?.code);
 * }
 * ```
 */
export function verifyBulkExport(
  pages: ExportWalkInput<AuditVaultExportPage>,
  options: VerifyBulkExportOptions = {},
): VerifyBulkExportResult {
  // A VaultCheckpointPage is a VaultCheckpointsPage whose `checkpointing`
  // interface carries no index signature; verify-core does not read it.
  return coreVerifyBulkExport(pages as ExportWalkInput<BulkExportPage>, options as CoreVerifyBulkExportOptions);
}

/**
 * Verify a walk of one org's schema-registry chain
 * (`GET /v1/audit-vault/schema-chain/export`) offline: the pages
 * `compliance.exportSchemaChainPages()` yields, JSON or NDJSON text, read as
 * {@link verifyBulkExport} reads a walk. The chain is also held to the org id
 * its entries sign (`result.orgId`, `orgIdSource: 'signed'`) and to the
 * checkpoint key derived from it (`result.checkpointKey`, the same as
 * `schemaCheckpointKey(orgId)`); entries that sign different org ids fail.
 * `options.expectedEntryCount` holds the chain to a length taken out of band.
 * Each page is read at its own `exportMetadata.exportDate`, as on a bulk
 * walk; a page that states none is dated by `options.exportDate`, else by the
 * latest `chainMetadata.checkpointEvidence.evidenceReadAt` the pages state. `options.checkpoints` and `options.anchorDocuments` are read as on a
 * bulk walk; anchors are judged through the first page's
 * `anchorsJudgedThroughIat`, with its acknowledgements of lost history, when
 * the walk applies that page's checkpoint block. `result.serverStatement` is what the first page stated about the
 * whole chain, unsigned and no part of the verdict.
 *
 * @example
 * ```ts
 * import { verifySchemaChainExport } from '@agledger/sdk/verify';
 *
 * const pages = [];
 * for await (const page of client.compliance.exportSchemaChainPages({ orgId })) pages.push(page);
 * const result = verifySchemaChainExport(pages, { trustAnchors: [process.env.AGLEDGER_VAULT_KEY_PIN!] });
 * console.log(result.verdict, result.orgId, result.walk.endsAtNullCursor);
 * ```
 */
export function verifySchemaChainExport(
  pages: ExportWalkInput<SchemaChainExport>,
  options: VerifySchemaChainExportOptions = {},
): VerifySchemaChainExportResult {
  return coreVerifySchemaChainExport(pages as unknown as ExportWalkInput<SchemaChainExportPage>, options as CoreVerifySchemaChainExportOptions);
}

/**
 * Verify one signed tree head of the org-read log offline, as
 * `audit.orgReadsCheckpoints.get()`, `list()` (one item of `data`) or
 * `cosign()` returns it. Its envelope's signed claim is held to the tree size,
 * root, org, log, key id and `checkpointAt` served beside it, and its
 * signature to the key `options.publicKeys` gives (the
 * `GET /v1/verification-keys` response, required: a tree head carries no
 * key), walked from `options.trustAnchors` and placed in the key's window at
 * `checkpointAt`. A witness co-signature is verified over the tree head's
 * envelope bytes under `options.cosignerKeys`. Read `verdict`, as on
 * {@link verifyExport}.
 *
 * @example
 * ```ts
 * import { verifyOrgReadCheckpoint } from '@agledger/sdk/verify';
 *
 * const publicKeys = await client.verificationKeys.list();
 * const { data } = await client.audit.orgReadsCheckpoints.list({ limit: 1 });
 * const head = data[0];
 * if (head) {
 *   const result = verifyOrgReadCheckpoint(head, { publicKeys, trustAnchors: [process.env.AGLEDGER_VAULT_KEY_PIN!] });
 *   console.log(result.verdict, result.checkpoint.treeSize, result.brokenAt?.code);
 * }
 * ```
 */
export function verifyOrgReadCheckpoint(checkpoint: OrgReadsCheckpoint, options: VerifyOrgReadOptions = {}): VerifyOrgReadCheckpointResult {
  return coreVerifyOrgReadCheckpoint(checkpoint, options);
}

/**
 * Verify an inclusion proof of the org-read log offline: the tree head (as
 * {@link verifyOrgReadCheckpoint} does), then the proof's index, tree size
 * and root against it, then its audit path from the leaf to the signed root.
 * `leaf` is the row of `audit.orgReadsCheckpoints.listReads()` the proof is
 * for: the listing serves no envelope, so the row's leaf hash is placed in the
 * tree and its other columns are bound to nothing signed
 * (`result.leaf.fieldsBound` is `false`). With no `leaf`, the proof's own
 * `leafHash` is walked.
 *
 * @example
 * ```ts
 * import { verifyOrgReadProof } from '@agledger/sdk/verify';
 *
 * const publicKeys = await client.verificationKeys.list();
 * const { data: heads } = await client.audit.orgReadsCheckpoints.list({ limit: 1 });
 * const { data: reads } = await client.audit.orgReadsCheckpoints.listReads({ limit: 1 });
 * const [head, read] = [heads[0], reads[0]];
 * if (head && read && read.leafIndex < head.treeSize) {
 *   const proof = await client.audit.orgReadsCheckpoints.proof(head.id, read.leafIndex);
 *   const result = verifyOrgReadProof(proof, head, read, { publicKeys, trustAnchors: [process.env.AGLEDGER_VAULT_KEY_PIN!] });
 *   console.log(result.verdict, result.inclusion);
 * }
 * ```
 */
export function verifyOrgReadProof(
  proof: OrgReadsInclusionProof,
  checkpoint: OrgReadsCheckpoint,
  leaf?: OrgAdminRead | OrgReadDumpRow | null,
  options: VerifyOrgReadOptions = {},
): VerifyOrgReadProofResult {
  return coreVerifyOrgReadProof(proof, checkpoint, leaf, options);
}

/**
 * Walk pages of the org-read log offline: the pages
 * `audit.orgReadsCheckpoints.listReads()` and `list()` return. The root of
 * every tree head the leaves reach from index 0 is recomputed and held to its
 * signed root (`TENANT_CHECKPOINT_ROOT_MISMATCH`); a tree head above the last
 * leaf given, or every tree head when the leaves start above 0, is verified on
 * its own and reported `leaves: 'not_comparable'`. `result.heldTo` names the
 * largest tree head that holds the leaves and, in its `detail`, the leaves
 * after it that only the listing holds.
 */
export function verifyOrgReadLog(
  entries: Page<OrgAdminRead> | ReadonlyArray<Page<OrgAdminRead> | OrgAdminRead | OrgReadDumpRow> | null | undefined,
  checkpoints: OrgReadsCheckpointPage | ReadonlyArray<OrgReadsCheckpointPage | OrgReadsCheckpoint> | null | undefined,
  options: VerifyOrgReadOptions = {},
): VerifyOrgReadLogResult {
  return coreVerifyOrgReadLog(entries, checkpoints, options);
}

/**
 * Verify a record audit export offline.
 *
 * A key the Server publishes, embedded in the export or served by
 * `GET /v1/verification-keys`, comes from the Server's database, so on its own
 * it proves only that the chain is consistent with that database. To trust the
 * keys, pass `trustAnchors`: the SPKI digest (`sha256:<hex>`) of a vault key
 * you took out of band (the installer prints the first one). The signed key
 * statements the export carries are then walked from your pin; an entry
 * signed by a key the walk does not reach fails
 * `CHAIN_SIGNING_KEY_UNANCHORED`, and a statement that does not hold is
 * `KEY_STATEMENT_INVALID`, `KEY_CLOSURE_INVALID` or `CHAIN_KEY_WINDOW_DRIFT`,
 * listed in `result.keyTrust.findings`. Those fail the result at position 0
 * when the chain itself is intact; when it also breaks, `brokenAt` is the
 * chain failure.
 *
 * On a receiving Server's export, FEDERATION_* entries seal each peer message
 * as the peer signed it (`payload.wire`). Every sealed message is held to its
 * body hash and to its entry; pass `federationKeys` (`{ [hubId]: key }`, the
 * peer's federation key as its operator gives it: ML-DSA-87 or ES384, or the
 * Ed25519 key of a Server before 4.0.0) to also re-verify
 * the peer's signature, which proves what the peer asserted from this export
 * alone. `result.federationWire` counts present, verified and failed; a failure is
 * `CHAIN_FEDERATION_WIRE_INVALID`. After a peer changes its federation key,
 * entries from before the change seal the earlier key: give the list form an
 * entry's `history` (the peer's `discovery.getFederationKeys()`, read from the
 * peer) beside the key you pinned, and every key the history links to it
 * through successions both keys signed is trusted inside its window, each
 * message placed by its signed `wire.timestamp`. A message the peer signed
 * more than 300 seconds after its key's retirement fails
 * `CHAIN_FEDERATION_WIRE_INVALID` unless `allowAfterRetirement: true`, which
 * accepts it and counts it in `federationWire.afterRetirement`.
 *
 * On an export taken with `?evidence=true` (`records.getAuditExport(id, { evidence: true })`),
 * each inlined evidence body is re-bound to the `payload.evidenceHash` or
 * `payload.payloadHash` its entry signs (SHA-256 over RFC 8785); an edited body
 * fails `CHAIN_EVIDENCE_BINDING_MISMATCH`. `result.evidenceBinding` counts
 * them; an encrypted-mode completion is `clientHashed`, not re-bound.
 *
 * When a Server retires an Ed25519, ES256 or ES384 vault key from a process
 * that signs with ML-DSA, it writes a history seal: an ML-DSA signature over
 * one Merkle leaf per chain, each that chain's tip at the retirement. An
 * export carries every seal in `exportMetadata.historySeals`, each with this
 * record chain's inclusion proof. When `trustAnchors` reach an ML-DSA key (pin
 * the newest one: the walk reaches every key before it, unless a key was
 * retired with `force`; then pin the key it retired as well), every entry a
 * classical key signed is held to the seal covering that key: at or below the
 * sealed position (`HISTORY_SEAL_EXCEEDED`), with the entry at that position
 * the one the seal names and the seal verifying under an anchored ML-DSA key
 * (`HISTORY_SEAL_INVALID`), and with a leaf for this chain
 * (`HISTORY_SEAL_MISSING_CHAIN`). `result.historySeal` counts the sealed and
 * unsealed entries, and `result.optionalChecks.history_seal` is `'applied'`.
 * A classical key no seal covers leaves its entries valid and unsealed:
 * `historySeal.unsealedKeys` names each with what seals it (retire the key on
 * the Server and export again), and the verdict is `'unanchored'`.
 *
 * A pin taken while the Server signed with Ed25519, ES256 or ES384 does not
 * reach the ML-DSA key it handed over to: that key, what it signed and the
 * retirement it signed for the old key fail from the old pin alone. When the
 * same export verifies with the handed-over keys pinned as well, nothing else
 * is wrong, and the result says so: `verdict` is `'unanchored'`, `valid`
 * stays false, `keyTrust.successorPins` lists the keys, and
 * `pinPredatesDetail(result.keyTrust.successorPins)` is the sentence to show.
 * The keys named come from the export, so confirm the Server's current pin
 * with its operator before using it. Anything else wrong beside the old pin
 * is still `'failed'`.
 *
 * The chain's length is held to the two counts the export states: fewer
 * entries than `exportMetadata.expectedEntries` (the record's latest
 * checkpoint position) fails `CHECKPOINT_ROW_MISSING`, and fewer than
 * `exportMetadata.totalEntries` fails `CHAIN_POSITION_GAP`.
 * `result.entryCount` reports both. Both counts are unsigned, so an export
 * cut from the end with them deleted still passes on its own:
 * `expectedEntryCount` holds it to a count taken out of band, and a different
 * number of entries fails `CHAIN_POSITION_GAP`.
 *
 * Without `trustAnchors`, `result.keyTrust.status` is `'no_anchor'` and
 * `result.optionalChecks.key_anchoring` is `'skipped_no_input'`. `valid` can
 * still be true, and it then means the chain verifies against keys nobody
 * pinned: a key written into the Server's database alone would pass. With
 * `trustAnchors`, a run in which no signature verified under an anchored key
 * (an export of unsigned history, say) is `'no_anchored_signature'`, and is no
 * more trusted. `result.verdict` says it in one word: `'trusted'` only when
 * `valid` is true, `keyTrust.status === 'walked'` and no entry is unsealed
 * (`historySeal.unsealed === 0`), `'unanchored'` for any other valid result,
 * and `'failed'` otherwise, except for two pinned runs that fail only on the
 * pin, which are `'unanchored'` with `valid` false: one whose pin reaches none
 * of the export's keys while the export verifies without it (another Server's
 * pin), and one whose pin predates the move to ML-DSA (above). A result that
 * would be valid had the signature checks this host refused, under algorithms
 * this build supports (Ed25519 on a host whose OpenSSL FIPS provider is
 * active, ML-DSA on a Node.js build without it), verified is
 * `'unverifiable'`, with `valid` false and every failure still listed:
 * the signatures this host refused were not verified, so this is not a verified
 * result. Findings that follow from
 * those checks (under an Ed25519 pin, the closures and entries the walk could
 * not reach past it) are named in `uncomputable.consequences`. Under a pin
 * this host computes, a key is trusted only through signatures this host
 * computed (`uncomputable.assumed` is `'data'`); with no such pin the key
 * statements this host could not check are assumed too
 * (`'data-and-key-statements'`), and `unverifiableDetail` then claims nothing
 * about what was found and names the two ways out. The verdict is
 * reserved for a refusal the verifier establishes on this host by its own
 * known-answer test, so a check under a key of a type this build cannot
 * compute, which the export alone asserts, keeps the result `'failed'`. On a
 * `'failed'` result, `brokenAt` is the first failure that is not a check this
 * host or build could not compute.
 * `result.uncomputable` counts those signature checks and names the algorithms
 * behind them, and `unverifiableDetail(result.uncomputable)` is the sentence
 * to show; re-run on a host whose runtime computes the algorithm. Anything
 * else failing beside them is `'failed'`, and this reading comes before the
 * two pinned `'unanchored'` ones. Read `verdict`, not `valid` alone. `exportMetadata.anchoredFrom` is the export's own claim of the
 * Server's key; `keyTrust.anchoredFromPinned` says whether it matches one of
 * your anchors, and it never counts as an anchor itself.
 *
 * `distrustedKeys` mirrors the Server's `VAULT_DISTRUSTED_KEYS`
 * (`sha256:<hex>`, optionally `@<RFC 3339 instant>`): what such a key signed
 * from that instant counts for nothing in the walk. It is read only together
 * with `trustAnchors`, and passing it without them throws `TypeError`, as does
 * a pinned key distrusted with no instant (the Server refuses to start with
 * that pair). A pin beside a dated entry for the same key is taken: the pin
 * vouches for what the key signed before the instant. An export accounts for
 * nothing a distrusted key signed (`keyTrust.accounted` is always empty here):
 * such entries and statements fail, as the Server's export grades them; only
 * a full dump, through `@agledger/verify`, lists them as accounted for. Where
 * an export's `signingKeyWindows` lists a key retired at the instant the
 * Server distrusts it from (`distrustedFrom`), earlier than its signed
 * retirement, a pinned run not given the same entry fails on that window, and
 * the finding names the entry (`distrustedKeys sha256:<hex>@<distrustedFrom>`)
 * to confirm with the Server's operator. An option this function does
 * not read throws `TypeError` too, so a misspelt option, or 1.x's
 * `requireOutOfBandKeys` (now `requireSuppliedKeys`), cannot switch a check off.
 *
 * `options.publicKeys` accepts the result of `client.verificationKeys.list()`
 * or its `.data` array (whose `statements` are walked with the export's), or
 * a compact `Record<keyId, b64SPKI>` map. The wrong shape, or a
 * malformed anchor or distrusted key, throws `TypeError`. A page of
 * `GET /v1/audit-vault/export` or `GET /v1/audit-vault/schema-chain/export`
 * (`data` beside `chainMetadata`) is not a record's audit export: it throws
 * `TypeError` naming the export it is, and no verdict is reached; verify the
 * walk's pages with {@link verifyBulkExport} or {@link verifySchemaChainExport}.
 * To ask first, `auditVaultExportKind(document)` returns `'bulk'`,
 * `'schema-chain'` or `null`, and `NOT_A_RECORD_EXPORT[kind]` is the sentence
 * the throw carries. `result.keyProvenance`
 * counts signatures checked against `supplied` vs export-`embedded` keys: where
 * a key came from, not whether it is trusted. `requireSuppliedKeys` refuses
 * embedded keys.
 *
 * The export's checkpoint coverage fields (`checkpointEvidence`) are held to
 * its entries and checkpoint (`CHECKPOINT_COVERAGE_MISMATCH`;
 * `result.checkpointCoverage`), and each acknowledgement of lost history it
 * carries is verified from its own envelope (`REWIND_ACKNOWLEDGEMENT_INVALID`;
 * `result.acknowledgedRewinds`). `options.anchorDocuments` holds the chain to
 * the Server's anchor bucket: each `{ source, document, objectKey? }` (the
 * bucket key from the object's path, `anchorObjectKeyOfPath(path)`) whose
 * checkpoint verifies under the export's keys, signed at or before the
 * export's `anchorsJudgedThroughIat`, is compared with the chain. A document
 * above the last entry fails `ANCHOR_CHAIN_CUT`, one whose tip is not the entry
 * at its position `ANCHOR_CHAIN_REWRITTEN`, two at one position over different
 * tips `ANCHOR_FORK`, unless a verified acknowledgement accounts for it; every
 * other document is listed as not comparable with its reason.
 * `result.anchors` gives each verdict and the counts, and
 * `result.optionalChecks.anchors` is `'applied'`. `options.complianceRecords`
 * (what `compliance.getRecord()` or `compliance.listRecords()` returns, or an
 * array) holds each compliance record's body to the entry that names it: its
 * attestation must hash (SHA-256 over RFC 8785) to the signed `contentHash`
 * (`CONTENT_HASH_MISMATCH`), its fields must be the signed ones
 * (`CONTENT_FIELD_DRIFT`), and one of this record no entry names fails
 * `CONTENT_ROW_UNSIGNED`; a malformed binding is `CONTENT_BINDING_MALFORMED`.
 * `result.attestations` lists each content-bound entry, with the Server's own
 * unsigned `contentBinding` answer beside it, outside the verdict.
 *
 * @example Verify against a key you pinned
 * ```ts
 * import { unverifiableDetail, verifyExport } from '@agledger/sdk/verify';
 *
 * const exp = await client.records.getAuditExport(recordId);
 * const result = verifyExport(exp, { trustAnchors: [process.env.AGLEDGER_VAULT_KEY_PIN!] });
 * if (result.verdict === 'failed') {
 *   console.error(`Broken at position ${result.brokenAt?.position}: ${result.brokenAt?.code}`);
 * } else if (result.verdict === 'unverifiable') {
 *   console.warn(unverifiableDetail(result.uncomputable));
 * } else if (result.verdict === 'unanchored') {
 *   console.warn(result.keyTrust.detail);
 * }
 * ```
 *
 * @example Hold the export to the anchor bucket and a compliance record's body
 * ```ts
 * import { readFileSync } from 'node:fs';
 * import { anchorObjectKeyOfPath, verifyExport } from '@agledger/sdk/verify';
 *
 * const path = 'vault-anchors/default/<recordId>/2.json'; // copied from the bucket
 * const record = await client.compliance.getRecord(recordId, complianceRecordId);
 * const result = verifyExport(exp, {
 *   trustAnchors: [pin],
 *   anchorDocuments: [{ source: path, document: JSON.parse(readFileSync(path, 'utf8')), objectKey: anchorObjectKeyOfPath(path) }],
 *   complianceRecords: [record],
 * });
 * console.log(result.anchors.counts, result.attestations.entries.map((e) => e.body));
 * ```
 *
 * Entries written under an OIDC cert carry the agent's own signature over the
 * request body. Pass the cert's public key as `agentKeys` (the bare JWK, or
 * an entry wrapping it as `{ publicKeyJwk }` beside its `certId`) to re-check
 * those too; `result.agentSignatures` counts how many were present and verified, and
 * one that does not verify breaks the chain with `CHAIN_AGENT_SIGNATURE_INVALID`.
 * Neither the export nor the Server hands out cert keys, so without `agentKeys`
 * the check reports `skipped_no_input`.
 *
 * @example Re-check the agent signatures an `oidcCertCredential` sealed
 * ```ts
 * const credential = oidcCertCredential({ getOidcToken });
 * // ... the agent writes Records through a client using `credential` ...
 * const result = verifyExport(exp, { agentKeys: [credential.publicKeyJwk] });
 * console.log(result.agentSignatures); // { present: 1, verified: 1 }
 * ```
 */
export function verifyExport(
  exportData: RecordAuditExport,
  options: VerifyExportOptions = {},
): VerifyExportResult {
  // A ComplianceRecord is a ComplianceRecordInput without the index signature
  // an interface does not carry; verify-core reads the same fields.
  return verifyAuditExport(exportData, options as CoreVerifyExportOptions);
}

/**
 * Read a permit's evidence off its audit export, offline: who asked for which
 * action, who decided and when, and every use, with the checks the Server's
 * `records.getPermitEvidence()` runs, under the same names. The chain is
 * verified with `options` exactly as {@link verifyExport} verifies it, and
 * the `chain_intact` check reports the result. Returns null for an export
 * that is not a permit's.
 *
 * Report `verdict`: `failed` when any check fails, on a chain that verifies
 * too, and the chain's verdict otherwise. `status` is set when
 * `expectedEntryCount` or a verified embedded checkpoint holds the export's
 * last entry, or an entry ended the permit; `lastEntryStatus` is what the
 * last entry held sets.
 *
 * @example
 * ```ts
 * import { verifyPermitEvidence } from '@agledger/sdk/verify';
 *
 * const exp = await client.records.getAuditExport(permitId);
 * const evidence = verifyPermitEvidence(exp, { trustAnchors: [pin] });
 * console.log(evidence?.verdict, evidence?.status, evidence?.decision.actor, evidence?.redemptions);
 * ```
 */
export function verifyPermitEvidence(exportData: RecordAuditExport, options: VerifyExportOptions = {}): PermitEvidence | null {
  return coreVerifyPermitEvidence(exportData, options as CoreVerifyExportOptions);
}
