import { describe, expect, expectTypeOf, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as core from '@agledger/verify-core';
import {
  orgReadDocumentKind,
  verifyOrgReadCheckpoint,
  verifyOrgReadLog,
  verifyOrgReadProof,
  type VerifyOrgReadCheckpointResult,
  type VerifyOrgReadOptions,
} from '../verify/verify-export.js';
import type { OrgAdminRead, OrgReadsCheckpoint, OrgReadsCheckpointPage, OrgReadsInclusionProof, Page, VerificationKeysResponse } from '../types.js';

/**
 * The org-read log, taken as the SDK's own response types. The documents are
 * a Server 3.0.0 dump's read log (two leaves, one signed tree head) in the
 * shapes the API serves; the envelopes and signatures are the Server's own,
 * and the proof's path is computed per RFC 9162.
 */
const FIX = join(import.meta.dirname, 'fixtures', 'read-log');
const load = <T>(name: string): T => JSON.parse(readFileSync(join(FIX, name), 'utf8')) as T;
const PIN = 'sha256:15d63684b387235c47fe3a81e3004b928f4ea535236a2c1b47465ce5fdd7ce0e';

const keyFixture = load<Pick<VerificationKeysResponse, 'data' | 'keyStatementFormat'>>('verification-keys.json');
const publicKeys: VerificationKeysResponse = {
  ...keyFixture,
  anchoredFrom: PIN,
  canonicalization: 'RFC8949-CDE',
  envelope: 'COSE_Sign1',
  payloadFormat: 'application/vnd.in-toto+cbor',
};
const head = load<OrgReadsCheckpoint>('checkpoint.json');
const heads = load<OrgReadsCheckpointPage>('checkpoints.json');
const reads = load<Page<OrgAdminRead>>('org-reads.json');
const read = load<OrgAdminRead>('entry.json');
const proof = load<OrgReadsInclusionProof>('proof.json');
const options: VerifyOrgReadOptions = { publicKeys, trustAnchors: [PIN] };

describe('@agledger/sdk/verify: the org-read log', () => {
  it('takes the SDK response types as they are', () => {
    expectTypeOf(verifyOrgReadCheckpoint).parameter(0).toEqualTypeOf<OrgReadsCheckpoint>();
    expectTypeOf(verifyOrgReadProof).parameter(0).toEqualTypeOf<OrgReadsInclusionProof>();
    expectTypeOf<Page<OrgAdminRead>>().toExtend<Parameters<typeof verifyOrgReadLog>[0]>();
    expectTypeOf<OrgReadsCheckpointPage>().toExtend<Parameters<typeof verifyOrgReadLog>[1]>();
    expectTypeOf<VerificationKeysResponse>().toExtend<NonNullable<VerifyOrgReadOptions['publicKeys']>>();
    expectTypeOf(verifyOrgReadCheckpoint(head, options)).toEqualTypeOf<VerifyOrgReadCheckpointResult>();
  });

  it('a tree head is trusted under the pin and unanchored without it', () => {
    const result = verifyOrgReadCheckpoint(head, options);
    expect(result.verdict).toBe('trusted');
    expect(result.checkpoint).toMatchObject({ state: 'verified', treeSize: 2, signingKeyId: '15d63684b387235c' });
    expect(verifyOrgReadCheckpoint(head, { publicKeys }).verdict).toBe('unanchored');
  });

  it('an altered root fails', () => {
    const result = verifyOrgReadCheckpoint({ ...head, rootHash: '00'.repeat(32) }, options);
    expect(result.verdict).toBe('failed');
    expect(result.brokenAt?.code).toBe('TENANT_CHECKPOINT_CLAIM_MISMATCH');
  });

  it('a proof holds from the listing row, which binds no column but its leaf hash', () => {
    const result = verifyOrgReadProof(proof, head, read, options);
    expect(result.verdict).toBe('trusted');
    expect(result.inclusion).toBe('included');
    expect(result.leaf).toMatchObject({ source: 'entry', fieldsBound: false });
    const wrong = verifyOrgReadProof({ ...proof, leafIndex: 0 }, head, null, options);
    expect(wrong.brokenAt?.code).toBe('TENANT_READ_PROOF_INVALID');
  });

  it('a walk of listReads() and list() recomputes the signed root', () => {
    const result = verifyOrgReadLog(reads, heads, options);
    expect(result.verdict).toBe('trusted');
    expect(result.heldTo).toMatchObject({ by: 'signed_checkpoint', treeSize: 2, checkpointId: head.id });
    expect(result.checkpoints[0]?.leaves).toBe('root_recomputed');
  });

  it('names each document, through verify-core', () => {
    expect(orgReadDocumentKind).toBe(core.orgReadDocumentKind);
    expect(orgReadDocumentKind(head)).toBe('org-read-checkpoint');
    expect(orgReadDocumentKind(heads)).toBe('org-read-checkpoints');
    expect(orgReadDocumentKind(proof)).toBe('org-read-proof');
    expect(orgReadDocumentKind(reads)).toBe('org-read-entries');
  });
});
