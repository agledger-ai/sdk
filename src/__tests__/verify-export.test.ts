import { describe, it, expect, expectTypeOf } from 'vitest';
import { readFileSync } from 'node:fs';
import { generateKeyPairSync, hash, sign, type KeyObject } from 'node:crypto';
import { encode as cborEncode, rfc8949EncodeOptions } from 'cborg';
import * as core from '@agledger/verify-core';
import { NOT_A_RECORD_EXPORT } from '@agledger/verify-core';
import * as subpath from '../verify/verify-export.js';
import { auditVaultExportKind, pinPredatesDetail, verifyExport, type AgentKeyEntry, type FederationKeyHistoryDocument, type VerifyExportOptions } from '../verify/verify-export.js';
import type { RecordAuditExport, AuditExportEntry, FederationKeyHistory } from '../types.js';

/**
 * Minimal COSE_Sign1 envelope builder. Mirrors the engine-side encoder's
 * Sig_structure construction (RFC 9052 §4.4) deterministically.
 */

interface Keypair {
  publicKeyBase64: string;
  privateKey: KeyObject;
  /** COSE alg the envelopes carry; -8 (EdDSA) unless the key is ES512 (-36). */
  coseAlg?: number;
}

function makeKeypair(alg: 'Ed25519' | 'ES512' = 'Ed25519'): Keypair {
  const { publicKey, privateKey } = alg === 'ES512' ? generateKeyPairSync('ec', { namedCurve: 'secp521r1' }) : generateKeyPairSync('ed25519');
  const der = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  return { publicKeyBase64: der.toString('base64'), privateKey, ...(alg === 'ES512' ? { coseAlg: -36 } : {}) };
}

function buildChainProtectedHeader(position: number, previousHash: string | null, coseAlg = -8): Uint8Array {
  // Protected header is a CBOR map: the alg (label 1, EdDSA) plus the -65537
  // chain entry. The alg is load-bearing since the verifier floor: the engine
  // always writes it, and a missing or foreign alg is a tamper-class failure
  // (dispatch binds to the trusted key; the header is only asserted equal).
  const chainMap = new Map<number, unknown>();
  chainMap.set(1, position);
  chainMap.set(2, previousHash === null ? null : Buffer.from(previousHash, 'hex'));
  const header = new Map<number, unknown>();
  header.set(1, coseAlg);
  header.set(-65537, chainMap);
  return cborEncode(header, rfc8949EncodeOptions);
}

function buildCoseSign1(
  kp: Keypair,
  position: number,
  previousHash: string | null,
  payloadJson: Record<string, unknown>,
): Uint8Array {
  const protectedBstr = buildChainProtectedHeader(position, previousHash, kp.coseAlg);
  const payloadBstr = cborEncode(payloadJson, rfc8949EncodeOptions);
  const sigStructure: unknown[] = [
    'Signature1',
    protectedBstr,
    new Uint8Array(0),
    payloadBstr,
  ];
  const toBeSigned = cborEncode(sigStructure, rfc8949EncodeOptions);
  const signature = kp.coseAlg === -36
    ? sign('sha512', toBeSigned, { key: kp.privateKey, dsaEncoding: 'ieee-p1363' })
    : sign(null, toBeSigned, kp.privateKey);
  // Wrap as tagged COSE_Sign1: #6.18([protected, {}, payload, signature])
  const envelopeArray = [protectedBstr, new Map(), payloadBstr, new Uint8Array(signature)];
  // cborg encodes BigInt as a tag by default: easier to just prepend the tag byte.
  const inner = cborEncode(envelopeArray, rfc8949EncodeOptions);
  const tagged = new Uint8Array(inner.length + 1);
  tagged[0] = 0xd2; // major type 6, value 18
  tagged.set(inner, 1);
  return tagged;
}

function sha256Hex(bytes: Uint8Array): string {
  return hash('sha256', bytes, 'hex');
}

const ENTRY_TYPE = 'RECORD_STATE_CHANGE';

function buildEntry(
  kp: Keypair,
  keyId: string,
  position: number,
  previousHash: string | null,
  payload: Record<string, unknown>,
): AuditExportEntry {
  // Sign a faithful in-toto v1 Statement: the engine signs `{ predicate: ... }`
  // where the predicate is the canonical row projection (record_id, entry_type,
  // payload). The binding check re-derives exactly this from the row's
  // recordId/entryType/payload, so the synthetic envelope must carry it too.
  const recordId = typeof payload.recordId === 'string' ? payload.recordId : 'REC-test-001';
  const predicate = { record_id: recordId, entry_type: ENTRY_TYPE, payload };
  const envelope = buildCoseSign1(kp, position, previousHash, { predicate });
  const payloadHash = sha256Hex(envelope);
  return {
    // Current exports are chainPosition-only: no legacy `position`.
    chainPosition: position,
    createdAt: '2026-04-17T00:00:00Z',
    recordId,
    entryType: ENTRY_TYPE,
    payload,
    integrity: {
      payloadHash,
      previousHash,
      coseSign1: Buffer.from(envelope).toString('base64'),
      signingKeyId: keyId,
      valid: true,
    },
  };
}

function makeExport(kp: Keypair, keyId = 'vault-key-1', recordId = 'REC-test-001'): RecordAuditExport {
  const e1 = buildEntry(kp, keyId, 1, null, { event: 'record_created', recordId });
  const e2 = buildEntry(kp, keyId, 2, e1.integrity.payloadHash, { event: 'record_activated', recordId });
  const e3 = buildEntry(kp, keyId, 3, e2.integrity.payloadHash, { event: 'completion_submitted', recordId, count: 100 });
  return {
    exportMetadata: {
      recordId,
      orgId: 'org-001',
      type: 'ACH-PROC-v1',
      exportDate: '2026-04-17T00:00:00Z',
      totalEntries: 3,
      chainIntegrity: true,
      exportFormatVersion: '2.0',
      canonicalization: 'RFC8949-CDE',
      signingPublicKey: kp.publicKeyBase64,
      signingPublicKeys: { [keyId]: kp.publicKeyBase64 },
    },
    entries: [e1, e2, e3],
  };
}

describe('verifyExport: COSE_Sign1 (format 2.0)', () => {
  it('verifies a valid export', () => {
    const kp = makeKeypair();
    const result = verifyExport(makeExport(kp));
    expect(result.valid).toBe(true);
    expect(result.verifiedEntries).toBe(3);
    expect(result.totalEntries).toBe(3);
    expect(result.brokenAt).toBeUndefined();
    expect(result.signatureCoverage).toEqual({ signed: 3, unsigned: 0, skipped: 0, total: 3, pending: 0, batched: 0 });
    expect(result.entries.every((e) => e.valid && e.signature === 'ok')).toBe(true);
  });

  it('rejects unsupported export format version', () => {
    const kp = makeKeypair();
    const exp = makeExport(kp);
    exp.exportMetadata.exportFormatVersion = '1.0';
    const result = verifyExport(exp);
    expect(result.valid).toBe(false);
    expect(result.brokenAt?.code).toBe('UNSUPPORTED_FORMAT');
  });

  it('rejects unsupported canonicalization', () => {
    const kp = makeKeypair();
    const exp = makeExport(kp);
    exp.exportMetadata.canonicalization = 'RFC8785';
    const result = verifyExport(exp);
    expect(result.valid).toBe(false);
    expect(result.brokenAt?.code).toBe('UNSUPPORTED_FORMAT');
  });

  it('detects a broken hash chain (mutated previousHash)', () => {
    const kp = makeKeypair();
    const exp = makeExport(kp);
    exp.entries[1]!.integrity.previousHash = 'f'.repeat(64);
    const result = verifyExport(exp);
    expect(result.valid).toBe(false);
    expect(result.brokenAt?.position).toBe(2);
    expect(result.brokenAt?.code).toBe('CHAIN_LINK_BROKEN');
  });

  it('detects a position gap', () => {
    const kp = makeKeypair();
    const exp = makeExport(kp);
    exp.entries[1]!.chainPosition = 5;
    const result = verifyExport(exp);
    expect(result.valid).toBe(false);
    // verify-core sorts by chainPosition, so the sorted order is [1, 3, 5];
    // the gap surfaces at the entry whose actual chainPosition is 3.
    expect(result.brokenAt?.position).toBe(3);
    expect(result.brokenAt?.code).toBe('CHAIN_POSITION_GAP');
  });

  it('verifies a legacy export that uses `position` instead of `chainPosition` (back-compat)', () => {
    const kp = makeKeypair();
    const exp = makeExport(kp);
    // Simulate a pre-v0.25 export: only the legacy `position` field is present.
    for (const e of exp.entries) {
      (e as { position?: number; chainPosition?: number }).position = e.chainPosition;
      delete (e as { chainPosition?: number }).chainPosition;
    }
    const result = verifyExport(exp);
    expect(result.valid).toBe(true);
    expect(result.verifiedEntries).toBe(3);
  });

  it('detects a payload-hash mismatch (mutated coseSign1)', () => {
    const kp = makeKeypair();
    const exp = makeExport(kp);
    // Flip a byte in the middle of the base64 envelope.
    const raw = Buffer.from(exp.entries[1]!.integrity.coseSign1, 'base64');
    raw[10] = raw[10]! ^ 0x01;
    exp.entries[1]!.integrity.coseSign1 = raw.toString('base64');
    const result = verifyExport(exp);
    expect(result.valid).toBe(false);
    expect(result.brokenAt?.position).toBe(2);
    expect(result.brokenAt?.code).toBe('CHAIN_HASH_MISMATCH');
  });

  it('detects a tampered envelope under a re-stamped payloadHash (signature_invalid)', () => {
    // Rebuild the envelope with a DIFFERENT signing key, then stamp the new
    // payloadHash so the chain links cleanly. The verifier should still reject
    // because the resulting signature does not validate against the declared
    // signingKeyId's public key.
    const kp = makeKeypair();
    const attackerKp = makeKeypair();
    const exp = makeExport(kp);
    // Re-sign with the attacker key over the SAME predicate the row projects to,
    // so binding-integrity passes and the signature check is what rejects it
    // (a payload tamper would trip CHAIN_PAYLOAD_BINDING_MISMATCH first).
    const predicate2 = {
      record_id: exp.entries[1]!.recordId,
      entry_type: ENTRY_TYPE,
      payload: exp.entries[1]!.payload,
    };
    const tamperedEnvelope = buildCoseSign1(attackerKp, 2, exp.entries[0]!.integrity.payloadHash, {
      predicate: predicate2,
    });
    exp.entries[1]!.integrity.coseSign1 = Buffer.from(tamperedEnvelope).toString('base64');
    exp.entries[1]!.integrity.payloadHash = sha256Hex(tamperedEnvelope);
    // Update the next entry's previousHash too so we hit the *signature* check,
    // not chain_break at position 3.
    exp.entries[2]!.integrity.previousHash = exp.entries[1]!.integrity.payloadHash;
    const predicate3 = {
      record_id: exp.entries[2]!.recordId,
      entry_type: ENTRY_TYPE,
      payload: exp.entries[2]!.payload,
    };
    const tamperedEnvelope3 = buildCoseSign1(
      attackerKp,
      3,
      exp.entries[1]!.integrity.payloadHash,
      { predicate: predicate3 },
    );
    exp.entries[2]!.integrity.coseSign1 = Buffer.from(tamperedEnvelope3).toString('base64');
    exp.entries[2]!.integrity.payloadHash = sha256Hex(tamperedEnvelope3);

    const result = verifyExport(exp);
    expect(result.valid).toBe(false);
    expect(result.brokenAt?.position).toBe(2);
    expect(result.brokenAt?.code).toBe('CHAIN_SIGNATURE_INVALID');
  });

  it('detects denormalised-payload tampering with the envelope intact (binding)', () => {
    // The attacker rewrites the human-readable row payload but leaves coseSign1
    // (the signed truth) untouched: the offline verifier must catch the drift
    // between the decoded predicate and the row projection (verificationGuide §4).
    const kp = makeKeypair();
    const exp = makeExport(kp);
    (exp.entries[1]!.payload as Record<string, unknown>).event = 'FORGED';
    const result = verifyExport(exp);
    expect(result.valid).toBe(false);
    expect(result.brokenAt?.position).toBe(2);
    expect(result.brokenAt?.code).toBe('CHAIN_PAYLOAD_BINDING_MISMATCH');
    expect(result.optionalChecks.payload_binding).toBe('applied');
    // The signature is never reached once binding fails upstream.
    expect(result.entries[1]!.signature).toBe('not-checked');
  });

  it('rejects entries referencing an unknown signing key', () => {
    const kp = makeKeypair();
    const exp = makeExport(kp);
    exp.entries[1]!.integrity.signingKeyId = 'ghost-key';
    const result = verifyExport(exp);
    expect(result.valid).toBe(false);
    expect(result.brokenAt?.position).toBe(2);
    expect(result.brokenAt?.code).toBe('CHAIN_SIGNATURE_MISSING_KEY');
  });

  it('breaks on an unsigned entry after a signed one: the vault was already signing', () => {
    const kp = makeKeypair();
    const exp = makeExport(kp);
    exp.entries[1]!.integrity.signingKeyId = null;
    const result = verifyExport(exp);
    expect(result.valid).toBe(false);
    expect(result.brokenAt?.position).toBe(2);
    expect(result.brokenAt?.code).toBe('CHAIN_ENTRY_UNSIGNED');
  });

  it('keeps chain integrity on an all-unsigned chain from an engine that never had a key', () => {
    const kp = makeKeypair();
    const exp = makeExport(kp);
    for (const entry of exp.entries) entry.integrity.signingKeyId = null;
    const result = verifyExport(exp, { publicKeys: [] });
    expect(result.valid).toBe(true);
    expect(result.signatureCoverage.skipped).toBe(exp.entries.length);
    expect(result.entries[1]!.signature).toBe('skipped');
  });

  it('honors requireKeyId by rejecting entries signed with a different key', () => {
    const kp = makeKeypair();
    const exp = makeExport(kp);
    const result = verifyExport(exp, { requireKeyId: 'a-different-key' });
    expect(result.valid).toBe(false);
    // requireKeyId is a caller trust policy: its violation is alertable apart
    // from a benign missing key.
    expect(result.brokenAt?.code).toBe('CHAIN_KEY_POLICY_VIOLATION');
  });

  it('verifies with public keys supplied at call time (not embedded in export)', () => {
    const kp = makeKeypair();
    const exp = makeExport(kp);
    delete exp.exportMetadata.signingPublicKeys;
    exp.exportMetadata.signingPublicKey = null;
    const result = verifyExport(exp, { publicKeys: { 'vault-key-1': kp.publicKeyBase64 } });
    expect(result.valid).toBe(true);
  });

  it('detects cose_header_mismatch when envelope chain claim diverges from row columns', () => {
    // Build entry 2's envelope claiming previousHash = "bb…b" inside the
    // protected header, but set the row's previousHash to entry 1's real
    // payloadHash. The hash chain links, sha256(envelope) matches the stamped
    // payloadHash, signature verifies: but the protected-header chain claim
    // diverges from the row columns.
    const kp = makeKeypair();
    const exp = makeExport(kp);
    const divergedEnvelope = buildCoseSign1(kp, 2, 'b'.repeat(64), exp.entries[1]!.payload);
    exp.entries[1]!.integrity.coseSign1 = Buffer.from(divergedEnvelope).toString('base64');
    exp.entries[1]!.integrity.payloadHash = sha256Hex(divergedEnvelope);
    // Re-link entry 3 to the new entry 2 hash so signature_invalid / chain_break
    // doesn't surface at position 3 first.
    exp.entries[2] = buildEntry(kp, 'vault-key-1', 3, exp.entries[1]!.integrity.payloadHash, exp.entries[2]!.payload);

    const result = verifyExport(exp);
    expect(result.valid).toBe(false);
    expect(result.brokenAt?.position).toBe(2);
    expect(result.brokenAt?.code).toBe('CHAIN_COSE_HEADER_MISMATCH');
  });
});


describe('verifyExport: agent signatures sealed under an OIDC cert', () => {
  // An unmodified export from a scratch API 2.0.0 instance: one Record walked
  // through its lifecycle by an agent whose bearer was an ephemeral OIDC cert
  // and which signed every request body, and the public key that agent sent
  // at cert exchange. The three gate entries are written by the worker and
  // carry no agent signature.
  const LIVE = new URL('./fixtures/live-2.0.0/', import.meta.url);
  const exported = JSON.parse(readFileSync(new URL('export-cert-lifecycle.json', LIVE), 'utf8')) as RecordAuditExport;
  const agentKey = (
    JSON.parse(readFileSync(new URL('agent-cert-key.json', LIVE), 'utf8')) as {
      publicKeyJwk: { kty: 'OKP'; crv: 'Ed25519'; x: string };
    }
  ).publicKeyJwk;

  it('re-checks every body signature against the credential key', () => {
    const result = verifyExport(exported, { agentKeys: [agentKey] });
    expect(result.valid).toBe(true);
    expect(result.agentSignatures).toEqual({ present: 6, verified: 6 });
    expect(result.optionalChecks.agent_signature).toBe('applied');
  });

  it('counts the signatures and leaves them unchecked without the key', () => {
    const result = verifyExport(exported);
    expect(result.valid).toBe(true);
    expect(result.agentSignatures).toEqual({ present: 6, verified: 0 });
    expect(result.optionalChecks.agent_signature).toBe('skipped_no_input');
  });

  it('takes the key wrapped as an agent records it, { certId, publicKeyJwk }', () => {
    const wrapped: AgentKeyEntry = { certId: 'cert-1', publicKeyJwk: agentKey };
    expectTypeOf(wrapped).toExtend<NonNullable<VerifyExportOptions['agentKeys']>[number]>();
    const result = verifyExport(exported, { agentKeys: [wrapped] });
    expect(result.valid).toBe(true);
    expect(result.agentSignatures).toEqual({ present: 6, verified: 6 });
    expect(result.optionalChecks.agent_signature).toBe('applied');
  });

  it('checks nothing against a key the entry does not name', () => {
    const { publicKey } = generateKeyPairSync('ed25519');
    const other = publicKey.export({ format: 'jwk' }) as { kty: 'OKP'; crv: 'Ed25519'; x: string };
    const result = verifyExport(exported, { agentKeys: [other] });
    expect(result.valid).toBe(true);
    expect(result.agentSignatures.verified).toBe(0);
    expect(result.optionalChecks.agent_signature).toBe('skipped_no_input');
  });
});

describe('verifyExport: an export after a dated distrust entry', () => {
  // An unmodified API 2.0.0 export of a record its first key K signed, taken
  // after the Server retired K with force from its successor F and restarted
  // with VAULT_DISTRUSTED_KEYS=sha256:<K>@<instant>: signingKeyWindows lists K
  // retired at that instant, with distrustedFrom, which the RecordAuditExport
  // type declares and verify-core reads.
  const load = () =>
    JSON.parse(
      readFileSync(new URL('./fixtures/live-2.0.0/export-dated-distrust.json', import.meta.url), 'utf8'),
    ) as RecordAuditExport;
  const F = 'sha256:78e7bba47a2dccdb1dbf4f2dc81dc58a5c58735abe480de49d05081d3452aa3a';
  const K = 'sha256:b649db0ec7c5c0fd921c2cb4d40466d91f4d98252dad2f7c0243851167b2d09e';
  const FROM = '2026-10-05T23:03:51.537314Z';

  it('carries distrustedFrom on the typed window', () => {
    expect(load().exportMetadata.signingKeyWindows?.['b649db0ec7c5c0fd']?.distrustedFrom).toBe(FROM);
  });

  it('pinned on F alone, fails CHAIN_KEY_WINDOW_DRIFT naming the distrustedKeys entry the Server applies', () => {
    const result = verifyExport(load(), { trustAnchors: [F] });
    expect(result.verdict).toBe('failed');
    expect(result.brokenAt).toMatchObject({ position: 0, code: 'CHAIN_KEY_WINDOW_DRIFT' });
    const advice = `this walk was given no distrust entry for it. If the operator confirms it, give distrustedKeys ${K}@${FROM}.`;
    expect(result.brokenAt!.detail).toContain(advice);
    expect(result.keyTrust.findings.map((f) => [f.code, f.keyId])).toEqual([['CHAIN_KEY_WINDOW_DRIFT', 'b649db0ec7c5c0fd']]);
    expect(result.keyTrust.findings[0]!.detail).toContain(advice);
  });

  it('pinned on F with that entry, passes trusted with nothing to say', () => {
    const result = verifyExport(load(), { trustAnchors: [F], distrustedKeys: [`${K}@${FROM}`] });
    expect(result).toMatchObject({ valid: true, verdict: 'trusted', keyTrust: { findings: [], notes: [] } });
  });

  it('pinned on F with a later instant for K, fails saying the two entries disagree', () => {
    const result = verifyExport(load(), { trustAnchors: [F], distrustedKeys: [`${K}@2026-10-05T23:04:00Z`] });
    expect(result.verdict).toBe('failed');
    expect(result.brokenAt!.detail).toContain(
      `the distrust entry given for it (from 2026-10-05T23:04:00.000000Z) and the one the listing says the Server applies (VAULT_DISTRUSTED_KEYS, from ${FROM}) disagree.`,
    );
  });

  it('pinned on F with an earlier instant for K, passes with a note', () => {
    const result = verifyExport(load(), { trustAnchors: [F], distrustedKeys: [`${K}@2026-10-05T23:03:50Z`] });
    expect(result.verdict).toBe('trusted');
    expect(result.keyTrust.notes.map((n) => n.detail)).toEqual([
      `distrustedKeys gives b649db0ec7c5c0fd the instant 2026-10-05T23:03:50.000000Z, and the listing says the Server distrusts it from ${FROM} (distrustedFrom, VAULT_DISTRUSTED_KEYS): the auditor's entry and the one the listing gives disagree, so what the key signed between the two instants is graded differently here than on the Server. Confirm the instant with the Server's operator.`,
    ]);
  });
});

describe('verifyExport with a peer federation key history', () => {
  // Served by a real Server rotated through three federation keys.
  const history = JSON.parse(
    readFileSync(new URL('./fixtures/federation-key-history/succession.json', import.meta.url), 'utf8'),
  ) as FederationKeyHistory;
  const newest = (JSON.parse(history.statements[2]!.payload) as { subject: { publicKey: string } }).subject.publicKey;
  const exported = JSON.parse(
    readFileSync(new URL('./fixtures/live-2.0.0/export-cert-lifecycle.json', import.meta.url), 'utf8'),
  ) as RecordAuditExport;

  it('takes discovery.getFederationKeys() output as the history, unchanged', () => {
    expectTypeOf<FederationKeyHistory>().toExtend<FederationKeyHistoryDocument>();
    const r = verifyExport(exported, { federationKeys: [{ hubId: history.hubId!, publicKey: newest, history }] });
    expect(r.federationWire).toEqual({ present: 0, verified: 0, failed: 0, afterRetirement: 0 });
  });

  it('leaves out a statement that does not verify, and refuses a history in which none left admits the pinned key', () => {
    const oldest = (JSON.parse(history.statements[0]!.payload) as { subject: { publicKey: string } }).subject.publicKey;
    // Spoil the subject's signature on each statement named.
    const spoiled = (statements: number[]) => {
      const altered = structuredClone(history) as FederationKeyHistory & { statements: Array<{ subjectSignature: string }> };
      for (const i of statements) {
        const sig = altered.statements[i]!.subjectSignature;
        altered.statements[i]!.subjectSignature = (sig[0] === '0' ? '1' : '0') + sig.slice(1);
      }
      return altered;
    };
    // The succession to the newest key still verifies, so a pin on it is admitted.
    const one = verifyExport(exported, { federationKeys: [{ hubId: history.hubId!, publicKey: newest, history: spoiled([1]) }] });
    expect(one.valid).toBe(true);
    // The oldest key rests only on its genesis and the succession it hands over in.
    let thrown: unknown;
    try {
      verifyExport(exported, { federationKeys: [{ hubId: history.hubId!, publicKey: oldest, history: spoiled([0, 1]) }] });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(TypeError);
    expect((thrown as { code?: string }).code).toBe('FEDERATION_KEY_HISTORY_INVALID');
    expect((thrown as Error).message).toMatch(/is a key the history given for it admits.*2 statement\(s\) do not verify and take no part/);
  });
});

describe('verifyExport: the history seal', () => {
  // An Ed25519 key signs every entry and an ML-DSA-65 key succeeds it. In
  // sealed.json the ML-DSA key retired the Ed25519 key and wrote the seal; in
  // unsealed.json the Ed25519 key is not retired yet.
  const fixture = (name: string) =>
    JSON.parse(readFileSync(new URL(`./fixtures/history-seal/${name}`, import.meta.url), 'utf8')) as { trustAnchor: string; export: RecordAuditExport };

  it('carries historySeal and optionalChecks.history_seal, idle without an ML-DSA pin', () => {
    const result = verifyExport(makeExport(makeKeypair()));
    expect(result.historySeal).toEqual({ sealed: 0, unsealed: 0, unsealedKeys: [] });
    expect(result.optionalChecks.history_seal).toBe('skipped_no_input');
    expectTypeOf(result.historySeal.unsealedKeys).toEqualTypeOf<Array<{ keyId: string; detail: string }>>();
  });

  it('a sealed export reads trusted from the ML-DSA pin', () => {
    const fx = fixture('sealed.json');
    const result = verifyExport(fx.export, { trustAnchors: [fx.trustAnchor] });
    expect(result.verdict).toBe('trusted');
    expect(result.historySeal).toEqual({ sealed: 3, unsealed: 0, unsealedKeys: [] });
    expect(result.optionalChecks.history_seal).toBe('applied');
  });

  it('a key no seal covers leaves the entries valid and the verdict unanchored', () => {
    const fx = fixture('unsealed.json');
    const result = verifyExport(fx.export, { trustAnchors: [fx.trustAnchor] });
    expect(result.valid).toBe(true);
    expect(result.verdict).toBe('unanchored');
    expect(result.historySeal.unsealed).toBe(3);
    expect(result.historySeal.unsealedKeys).toHaveLength(1);
    expect(result.historySeal.unsealedKeys[0]!.detail).toContain('Retire it on the Server');
  });
});

describe('verifyExport: a page of a cross-record export', () => {
  // The page shapes of GET /v1/audit-vault/export and GET /v1/audit-vault/schema-chain/export.
  const entry = { position: 1, entryType: 'RECORD_CREATED', payload: {}, payloadHash: 'a'.repeat(64), previousHash: null };
  const exportMetadata = { orgId: 'org-1', exportedAt: '2026-12-01T00:00:00.000Z', totalEntries: 1, exportFormatVersion: '1.0' };
  const verificationGuide = { algorithm: 'SHA-256' };
  const pages = {
    bulk: { data: [entry], exportMetadata, chainMetadata: { firstPosition: 1, lastPosition: 1, hashChainValid: true }, verificationGuide, hasMore: false },
    'schema-chain': {
      data: [entry],
      exportMetadata,
      chainMetadata: { chain: 'schema-registry', orgId: 'org-1', checkpointKey: 'schema-registry:org-1', firstPosition: 1, lastPosition: 1, totalEntries: 1 },
      verificationGuide,
      hasMore: false,
    },
  } as const;

  it.each(['bulk', 'schema-chain'] as const)('throws TypeError naming a %s page, with no verdict', (kind) => {
    let thrown: unknown;
    let result: unknown;
    try {
      result = verifyExport(pages[kind] as unknown as RecordAuditExport);
    } catch (err) {
      thrown = err;
    }
    expect(result).toBeUndefined();
    expect(thrown).toBeInstanceOf(TypeError);
    expect((thrown as TypeError).message).toBe(NOT_A_RECORD_EXPORT[kind]);
  });

  it.each(['bulk', 'schema-chain'] as const)('auditVaultExportKind names a %s page without a throw, and NOT_A_RECORD_EXPORT holds its sentence', (kind) => {
    expect(auditVaultExportKind(pages[kind])).toBe(kind);
    expect(subpath.NOT_A_RECORD_EXPORT[kind]).toBe(NOT_A_RECORD_EXPORT[kind]);
    expect(auditVaultExportKind(makeExport(makeKeypair()))).toBeNull();
  });
});

describe('@agledger/sdk/verify: its runtime surface', () => {
  it('is the verify functions and the values verify-core gives for reading a document, a result and the runtime', () => {
    expect(Object.keys(subpath).toSorted()).toEqual([
      'NODE_FLOOR',
      'NOT_A_RECORD_EXPORT',
      'PERMIT_EVIDENCE_CHECKS',
      'actionDigest',
      'anchorObjectKeyOfPath',
      'auditVaultExportKind',
      'belowFloorNotice',
      'capVerdict',
      'hostRefusalCause',
      'isPermitExport',
      'orgReadDocumentKind',
      'pinPredatesDetail',
      'readComplianceRecords',
      'runtimeBelowFloor',
      'schemaCheckpointKey',
      'uncomputableNote',
      'unverifiableDetail',
      'verifyBulkExport',
      'verifyExport',
      'verifyOrgReadCheckpoint',
      'verifyOrgReadLog',
      'verifyOrgReadProof',
      'verifyPermitEvidence',
      'verifySchemaChainExport',
      'walkOrder',
    ]);
    expect(subpath.NODE_FLOOR).toBe(core.NODE_FLOOR);
    expect(subpath.runtimeBelowFloor).toBe(core.runtimeBelowFloor);
    expect(subpath.belowFloorNotice).toBe(core.belowFloorNotice);
    expect(subpath.auditVaultExportKind).toBe(core.auditVaultExportKind);
    expect(subpath.NOT_A_RECORD_EXPORT).toBe(core.NOT_A_RECORD_EXPORT);
    expect(subpath.pinPredatesDetail).toBe(core.pinPredatesDetail);
    expect(subpath.unverifiableDetail).toBe(core.unverifiableDetail);
    expect(subpath.uncomputableNote).toBe(core.uncomputableNote);
    expect(subpath.capVerdict).toBe(core.capVerdict);
    expect(subpath.hostRefusalCause).toBe(core.hostRefusalCause);
    expect(subpath.walkOrder).toBe(core.walkOrder);
  });
});

describe('verifyExport: signatures this build cannot compute', () => {
  it('reads failed, with uncomputable naming the build as the cause', () => {
    const result = verifyExport(makeExport(makeKeypair('ES512')));
    expect(result.valid).toBe(false);
    expect(result.verdict).toBe('failed');
    expect(result.entries.every((e) => e.code === 'CHAIN_UNSUPPORTED_ALGORITHM')).toBe(true);
    expect(result.uncomputable).toEqual({ count: 3, algorithms: [{ algorithm: 'ES512', cause: 'build' }], consequences: [] });
    expectTypeOf(result.verdict).toEqualTypeOf<'trusted' | 'unanchored' | 'unverifiable' | 'failed'>();
  });

  for (const type of ['x25519', 'rsa'] as const) {
    it(`an altered export whose key is swapped for a ${type} key reads failed, unpinned`, () => {
      const exp = makeExport(makeKeypair());
      const last = exp.entries.at(-1)!;
      const raw = Buffer.from(last.integrity.coseSign1, 'base64');
      raw[raw.length - 1] = raw.at(-1)! ^ 0x01;
      last.integrity.coseSign1 = raw.toString('base64');
      last.integrity.payloadHash = sha256Hex(raw);
      expect(verifyExport(exp).brokenAt?.code).toBe('CHAIN_SIGNATURE_INVALID');
      const swapped = (type === 'rsa' ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : generateKeyPairSync('x25519'))
        .publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
      const meta = exp.exportMetadata as unknown as Record<string, unknown>;
      meta.signingPublicKeys = { 'vault-key-1': swapped };
      if (typeof meta.signingPublicKey === 'string') meta.signingPublicKey = swapped;
      const result = verifyExport(exp);
      expect(result.entries.filter((e) => !e.valid).every((e) => e.code === 'CHAIN_UNSUPPORTED_ALGORITHM')).toBe(true);
      expect(result.uncomputable.algorithms).toEqual([{ algorithm: null, cause: 'build' }]);
      expect(result.verdict).toBe('failed');
    });
  }

  it('with an entry altered beside them, is failed', () => {
    const exp = makeExport(makeKeypair('ES512'));
    exp.entries[1]!.integrity.payloadHash = 'cc'.repeat(32);
    expect(verifyExport(exp).verdict).toBe('failed');
  });
});

describe('verifyExport: a pin held since before the Server moved to ML-DSA', () => {
  // See fixtures/stale-pin/README.md: entries under an Ed25519 key that handed
  // over to an ML-DSA key, which retired it with a history seal.
  const exp = (): RecordAuditExport =>
    JSON.parse(readFileSync(new URL('./fixtures/stale-pin/export.json', import.meta.url), 'utf8')) as RecordAuditExport;
  const OLD_PIN = 'sha256:394997957ddc73c9033bfce621529ae39497ee1759abc7a9ecf72557d9ed8226';
  const NEW_PIN = 'sha256:4b108c8c25b73d7dcb0c1ac03210f74c61add45be1398ee6323dec1f5b025727';

  it('reads unanchored, not failed, and names the key to confirm in keyTrust.successorPins', () => {
    const result = verifyExport(exp(), { trustAnchors: [OLD_PIN] });
    expect(result.verdict).toBe('unanchored');
    expect(result.valid).toBe(false);
    expect(result.keyTrust.successorPins).toEqual([NEW_PIN]);
    expectTypeOf(result.keyTrust.successorPins).toEqualTypeOf<string[]>();
    expect(pinPredatesDetail(result.keyTrust.successorPins)).toContain('not evidence of tampering');
  });

  it('with the current pin beside it the export is trusted', () => {
    expect(verifyExport(exp(), { trustAnchors: [OLD_PIN, NEW_PIN] }).verdict).toBe('trusted');
  });

  it('an altered entry under the old pin is still failed', () => {
    const altered = exp();
    altered.entries[1]!.integrity.payloadHash = 'cc'.repeat(32);
    const result = verifyExport(altered, { trustAnchors: [OLD_PIN] });
    expect(result.keyTrust.successorPins).toEqual([NEW_PIN]);
    expect(result.verdict).toBe('failed');
  });
});

describe('verifyExport on a host that computes Ed25519 and ES384: a Server that moved from one to the other', () => {
  const read = (name: string): RecordAuditExport =>
    JSON.parse(readFileSync(new URL(`./fixtures/es384-successor/${name}`, import.meta.url), 'utf8')) as RecordAuditExport;
  const PINS = JSON.parse(readFileSync(new URL('./fixtures/es384-successor/pins.json', import.meta.url), 'utf8')) as Record<string, { ed25519: string; es384: string }>;

  it('reads trusted under each pin and unanchored with none, as before', () => {
    for (const [name, pins] of Object.entries(PINS)) {
      expect(verifyExport(read(name)).verdict).toBe('unanchored');
      for (const anchors of [[pins.ed25519], [pins.es384], [pins.ed25519, pins.es384]]) {
        const result = verifyExport(read(name), { trustAnchors: anchors });
        expect(result.verdict).toBe('trusted');
        expect(result.uncomputable).toEqual({ count: 0, algorithms: [], consequences: [] });
      }
    }
  });
});
