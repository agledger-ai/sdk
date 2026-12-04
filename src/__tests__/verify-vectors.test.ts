import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { algorithmByName, runtimeCanCompute } from '@agledger/verify-core';
import { verifyExport } from '../verify/verify-export.js';
import type { VerifyExportOptions, FailureCode } from '../verify/verify-export.js';
import type { RecordAuditExport } from '../types.js';

/**
 * SDK-side conformance replay: drive the shared EXPORT-kind corpus
 * (testdata/conformance/manifest-export.json) through the SDK's public
 * `verifyExport` entrypoint. This proves the SDK adapter forwards options and
 * surfaces the canonical FailureCode taxonomy unchanged from verify-core: if
 * the SDK ever re-wraps the result and drops `brokenAt.code`, these vectors
 * fail loudly. The verify-core package runs the same corpus directly; this is
 * the through-the-SDK mirror.
 *
 * The rules are the corpus's own SPEC.md ("What a runner does"): a vector is
 * skipped only when this host cannot compute an algorithm its
 * `requiresAlgorithms` names; a fail's first failure carries `failureCode`
 * (at `brokenAt` when given); `expectVerdict`, when present, is the verdict,
 * and absent, a pass given `trustAnchors` reads `trusted`; and
 * `expectSignatureCoverage`, when present, equals the reported counts.
 */

const HERE = import.meta.dirname;
// src/__tests__ -> repo root is two levels up (standalone source-of-truth repo).
const CONFORMANCE_DIR = join(HERE, '..', '..', 'testdata', 'conformance');
/** Server 3.0.0 output, frozen: the pinned-on-anchoredFrom replay below holds a property of that corpus. */
const SERVER_3_DIR = join(HERE, 'fixtures', 'server-3.0.0');

interface ManifestVector {
  file: string;
  kind: 'export' | 'dump';
  expect: 'pass' | 'fail';
  failureCode?: FailureCode;
  brokenAt?: number;
  options?: {
    keysFile?: string;
    requireKeyId?: string;
    requireSuppliedKeys?: boolean;
    /**
     * A JSON array of agent cert public keys (JWKs). Unmapped, a vector that
     * expects `CHAIN_AGENT_SIGNATURE_INVALID` runs with no agent keys, the
     * check reports `skipped_no_input`, the export passes, and the suite fails
     * on a vector that was never actually exercised.
     */
    agentKeysFile?: string;
    /** `sha256:<hex>` pins the export's key statements are walked from. */
    trustAnchors?: string[];
  };
  expectSignatureCoverage?: { signed: number; unsigned: number; skipped: number };
  /** The verdict to compare; absent, a pass given trustAnchors reads `trusted`. */
  expectVerdict?: 'trusted' | 'unanchored' | 'failed';
  /** Every signature algorithm the vector needs. */
  requiresAlgorithms: string[];
}

interface Manifest {
  vectors: ManifestVector[];
}

function loadJson<T>(relPath: string, root = CONFORMANCE_DIR): T {
  return JSON.parse(readFileSync(join(root, relPath), 'utf8')) as T;
}

const manifest = loadJson<Manifest>('manifest-export.json');
const exportVectors = manifest.vectors.filter((v) => v.kind === 'export');
const server3Vectors = loadJson<Manifest>('manifest-export.json', SERVER_3_DIR).vectors.filter((v) => v.kind === 'export');

/** The algorithms a vector names that this host cannot compute: the one reason to skip it. */
function uncomputable(vector: ManifestVector): string[] {
  return vector.requiresAlgorithms.filter((name) => {
    const algorithm = algorithmByName(name);
    return algorithm === null || !runtimeCanCompute(algorithm);
  });
}

function optionsFor(vector: ManifestVector, root = CONFORMANCE_DIR): VerifyExportOptions {
  const options: VerifyExportOptions = {};
  if (vector.options?.keysFile) {
    options.publicKeys = loadJson<Record<string, string>>(vector.options.keysFile, root);
  }
  if (vector.options?.requireKeyId) options.requireKeyId = vector.options.requireKeyId;
  if (vector.options?.requireSuppliedKeys) options.requireSuppliedKeys = true;
  if (vector.options?.agentKeysFile) {
    options.agentKeys = loadJson<NonNullable<VerifyExportOptions['agentKeys']>>(
      vector.options.agentKeysFile,
      root,
    );
  }
  if (vector.options?.trustAnchors) options.trustAnchors = vector.options.trustAnchors;
  return options;
}

// A digest no statement links to, for vectors whose export names no Server key.
const STRANGER = `sha256:${'ab'.repeat(32)}`;

// An option this runner does not map runs the vector without it, and a renamed
// key (requireOutOfBandKeys became requireSuppliedKeys) then passes or fails
// for the wrong reason. Fail on any key not listed here.
const MAPPED_OPTIONS = new Set(['keysFile', 'requireKeyId', 'requireSuppliedKeys', 'agentKeysFile', 'trustAnchors']);

describe('verifyExport: shared conformance corpus', () => {
  it('maps every option the manifest uses', () => {
    const used = new Set(exportVectors.flatMap((v) => Object.keys(v.options ?? {})));
    expect([...used].filter((k) => !MAPPED_OPTIONS.has(k))).toEqual([]);
  });

  it('corpus is present, and every vector names the algorithms it needs', () => {
    expect(exportVectors.length).toBeGreaterThan(0);
    for (const v of exportVectors) expect(Array.isArray(v.requiresAlgorithms) && v.requiresAlgorithms.length > 0, v.file).toBe(true);
  });

  for (const vector of exportVectors) {
    const label = `${vector.file} -> ${vector.expect}${vector.failureCode ? ` (${vector.failureCode})` : ''}`;
    it.skipIf(uncomputable(vector).length > 0)(label, () => {
      const exportData = loadJson<RecordAuditExport>(vector.file);
      const result = verifyExport(exportData, optionsFor(vector));

      expect(result.valid).toBe(vector.expect === 'pass');
      if (vector.expectVerdict !== undefined) expect(result.verdict).toBe(vector.expectVerdict);
      else if (vector.expect === 'pass' && vector.options?.trustAnchors) expect(result.verdict).toBe('trusted');
      // Without a pin no walk runs, so no verdict is a trusted one.
      if (!vector.options?.trustAnchors) {
        expect(result.keyTrust.status).toBe('no_anchor');
        expect(result.optionalChecks.key_anchoring).toBe('skipped_no_input');
      }

      if (vector.expect === 'fail') {
        expect(result.brokenAt?.code).toBe(vector.failureCode);
        if (vector.brokenAt !== undefined) {
          expect(result.brokenAt?.position).toBe(vector.brokenAt);
        }
      }

      if (vector.expectSignatureCoverage) {
        expect(result.signatureCoverage.signed).toBe(vector.expectSignatureCoverage.signed);
        expect(result.signatureCoverage.unsigned).toBe(vector.expectSignatureCoverage.unsigned);
        expect(result.signatureCoverage.skipped).toBe(vector.expectSignatureCoverage.skipped);
      }
    });
  }
});

describe('verifyExport: the same corpus pinned on the key each export names', () => {
  // Server 3.0.0 exports, each signed by one key line, so a pin on the key the
  // export names leaves every verdict unchanged except the one whose key no
  // signed statement admits: the substituted key passes unpinned (it is
  // embedded in the export) and fails once the walk runs. From Server 4.0.0 a
  // walk pinned on an ML-DSA key alone does not reach the classical keys it
  // succeeded, so the live corpus pins those vectors itself.
  const UNANCHORED_WHEN_PINNED: Record<string, { position: number }> = {
    'export/key-substitution.json': { position: 2 },
  };

  for (const vector of server3Vectors) {
    const override = vector.expect === 'pass' ? UNANCHORED_WHEN_PINNED[vector.file] : undefined;
    const label = `server-3.0.0 ${vector.file} pinned -> ${override ? 'fail (CHAIN_SIGNING_KEY_UNANCHORED)' : vector.expect}`;
    it(label, () => {
      const exportData = loadJson<RecordAuditExport>(vector.file, SERVER_3_DIR);
      const anchor = exportData.exportMetadata.anchoredFrom ?? STRANGER;
      const result = verifyExport(exportData, { ...optionsFor(vector, SERVER_3_DIR), trustAnchors: [anchor] });

      if (override) {
        expect(result.valid).toBe(false);
        expect(result.brokenAt).toMatchObject({ code: 'CHAIN_SIGNING_KEY_UNANCHORED', position: override.position });
        return;
      }
      expect(result.valid).toBe(vector.expect === 'pass');
      if (vector.expect === 'fail') expect(result.brokenAt?.code).toBe(vector.failureCode);
      // An unsupported format is refused before any key is read. Otherwise the
      // walk ran, and a run that verified no signature under an anchored key
      // (an unsigned chain, or one that broke before its first signature) is
      // no_anchored_signature: never a trusted verdict.
      if (vector.failureCode !== 'UNSUPPORTED_FORMAT') {
        expect(result.keyTrust.status).toBe(
          result.signatureCoverage.signed > 0 ? 'walked' : 'no_anchored_signature',
        );
      }
      if (vector.file === 'export/unsigned.json') {
        expect(result.valid).toBe(true);
        expect(result.keyTrust.status).toBe('no_anchored_signature');
        expect(result.keyTrust.detail).toMatch(/not a trusted verdict/);
      }
      if (vector.expect === 'pass' && result.signatureCoverage.signed > 0) {
        expect(result.optionalChecks.key_anchoring).toBe('applied');
      }
    });
  }

  it('refuses a pinned key distrusted with no instant, as the Server refuses to start with it', () => {
    const exportData = loadJson<RecordAuditExport>('export/valid.json');
    const pin = exportData.exportMetadata.anchoredFrom!;
    expect(() => verifyExport(exportData, { trustAnchors: [pin], distrustedKeys: [pin] })).toThrow(/is a trust anchor and a distrusted key with no instant,/);
  });

  it('takes a pin beside a dated distrust entry for the same key: the pin vouches for what the key signed before the instant', () => {
    const exportData = loadJson<RecordAuditExport>('export/valid.json');
    const pin = exportData.exportMetadata.anchoredFrom!;
    const first = exportData.entries[0]!.createdAt;
    const after = verifyExport(exportData, { trustAnchors: [pin], distrustedKeys: [`${pin}@2099-01-01T00:00:00Z`] });
    expect(after.verdict).toBe('trusted');
    expect(after.keyTrust.accounted).toEqual([]);
    // An export accounts for nothing: what the key signed from the instant on fails.
    const before = verifyExport(exportData, { trustAnchors: [pin], distrustedKeys: [`${pin}@${first}`] });
    expect(before.verdict).toBe('failed');
    expect(before.brokenAt?.code).toBe('CHAIN_KEY_EXPIRED');
  });

  it('refuses the 1.x requireOutOfBandKeys by name, and any option it does not read', () => {
    const exportData = loadJson<RecordAuditExport>('export/valid.json');
    expect(() => verifyExport(exportData, { requireOutOfBandKeys: true } as never)).toThrow(/requireOutOfBandKeys option is now requireSuppliedKeys/);
    expect(() => verifyExport(exportData, { requireSupliedKeys: true } as never)).toThrow(/unknown option requireSupliedKeys/);
  });

  it('carries verdict: unanchored without a pin, trusted pinned, failed on a broken chain', () => {
    const exportData = loadJson<RecordAuditExport>('export/valid.json');
    const pin = exportData.exportMetadata.anchoredFrom!;
    expect(verifyExport(exportData).verdict).toBe('unanchored');
    expect(verifyExport(exportData, { trustAnchors: [pin] }).verdict).toBe('trusted');
    expect(verifyExport(loadJson<RecordAuditExport>('export/hash-mismatch.json')).verdict).toBe('failed');
  });

  it('distrustedKeys without trustAnchors throws TypeError rather than being ignored', () => {
    const exportData = loadJson<RecordAuditExport>('export/valid.json');
    const pin = exportData.exportMetadata.anchoredFrom!;
    expect(() => verifyExport(exportData, { distrustedKeys: [pin] })).toThrow(TypeError);
  });

  it('a malformed anchor throws TypeError naming it', () => {
    const exportData = loadJson<RecordAuditExport>('export/valid.json');
    expect(() => verifyExport(exportData, { trustAnchors: ['15d63684'] })).toThrow(/15d63684/);
  });
});
