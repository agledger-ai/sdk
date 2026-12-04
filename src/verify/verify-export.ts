/**
 * Offline verification of an AGLedger record audit export.
 *
 * Thin adapter over `@agledger/verify-core`: the single shared verification
 * core (COSE_Sign1 / RFC 9052 hash-chain walk, ML-DSA, ES384, ES256 or
 * Ed25519, the signed key-statement walk and the history seal) that the CLI,
 * MCP server, and `@agledger/verify`
 * also build on. This module maps the SDK's `RecordAuditExport` response type
 * onto the core's structural input and re-exports the option and result types
 * so `@agledger/sdk/verify` keeps a stable surface. Beside `verifyExport` it
 * re-exports the five values a caller needs to read a document and a result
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
import { verifyAuditExport } from '@agledger/verify-core';

export { NODE_FLOOR, NOT_A_RECORD_EXPORT, auditVaultExportKind, belowFloorNotice, pinPredatesDetail, runtimeBelowFloor, uncomputableNote, unverifiableDetail } from '@agledger/verify-core';
export type { RuntimeBelowFloor } from '@agledger/verify-core';
import type { VerifyExportOptions, VerifyExportResult } from '@agledger/verify-core';
import type { RecordAuditExport } from '../types.js';

export type {
  VerifyExportOptions,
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
} from '@agledger/verify-core';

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
 * the newest one: the walk reaches every key before it), every entry a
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
 * nothing was verified. Findings that follow from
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
 * `TypeError` naming the export it is, and no verdict is reached. To ask
 * first, `auditVaultExportKind(document)` returns `'bulk'`, `'schema-chain'`
 * or `null`, and `NOT_A_RECORD_EXPORT[kind]` is the sentence the throw carries. `result.keyProvenance`
 * counts signatures checked against `supplied` vs export-`embedded` keys: where
 * a key came from, not whether it is trusted. `requireSuppliedKeys` refuses
 * embedded keys.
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
  return verifyAuditExport(exportData, options);
}
