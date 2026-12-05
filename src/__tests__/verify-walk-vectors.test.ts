import { describe, it, expect } from 'vitest';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { algorithmByName, runtimeCanCompute } from '@agledger/verify-core';
import { verifyBulkExport, verifyExport, verifySchemaChainExport } from '../verify/verify-export.js';
import type { VerifyBulkExportResult, VerifyExportOptions, VerifyExportResult, VerifySchemaChainExportResult } from '../verify/verify-export.js';
import type { AuditVaultExportPage, RecordAuditExport, SchemaChainExport } from '../types.js';
import { corpusGateProblems, unknownFields, type KindCoverage } from './corpus-gate.js';

/**
 * SDK-side replay of the walk, anchor and attestation kinds of the shared
 * conformance corpus (`manifest-bulk.json`, `manifest-schema-chain.json`,
 * `manifest-anchor.json`, `manifest-attestation.json`) through the public
 * `@agledger/sdk/verify` entrypoints, by the rules in the corpus's SPEC.md.
 * Each vector is given only what its manifest names (the pages of a walk; the
 * record export with its anchor documents or compliance records; the
 * options listed) and no read time: a walk is dated by its pages' own
 * `exportMetadata.exportDate`. Everything the manifest states is asserted,
 * and a field or option this runner does not read fails the vector.
 *
 * This package vendors the kinds its runners execute. The gate holds the
 * vendored manifests to the kinds the runners here know.
 */

const CONFORMANCE_DIR = join(import.meta.dirname, '..', '..', 'testdata', 'conformance');

const COVERAGE: KindCoverage = {
  export: 'run',
  bulk: 'run',
  'schema-chain': 'run',
  anchor: 'run',
  attestation: 'run',
  dump: { elsewhere: 'A vault dump is read by @agledger/verify, whose runner executes the dump kind; the SDK verifies no dump.' },
  federation: { elsewhere: '@agledger/verify-core and @agledger/verify run the federation kind.' },
};

interface Options {
  keysFile?: string;
  requireKeyId?: string;
  requireSuppliedKeys?: boolean;
  trustAnchors?: string[];
  agentKeysFile?: string;
}

interface Vector {
  file: string;
  kind: 'bulk' | 'schema-chain' | 'anchor' | 'attestation';
  expect: 'pass' | 'fail';
  failureCode?: string;
  brokenAt?: number;
  brokenChain?: string;
  expectVerdict?: string;
  requiresAlgorithms: string[];
  options?: Options;
  expectSignatureCoverage?: { signed: number; unsigned: number; skipped: number };
  pages?: string[];
  expectChains?: Array<{ chainKey: string; firstPosition: number; lastPosition: number; entries: number }>;
  expectWalkComplete?: boolean;
  export?: string;
  anchorDocuments?: Array<{ file: string; objectKey: string }>;
  complianceRecords?: string[];
  note?: string;
}

const COMMON = ['file', 'kind', 'expect', 'failureCode', 'brokenAt', 'expectVerdict', 'requiresAlgorithms', 'options', 'expectSignatureCoverage', 'note'];
const FIELDS: Record<Vector['kind'], string[]> = {
  bulk: [...COMMON, 'pages', 'expectChains', 'expectWalkComplete', 'brokenChain'],
  'schema-chain': [...COMMON, 'pages', 'expectChains', 'expectWalkComplete'],
  anchor: [...COMMON, 'export', 'anchorDocuments'],
  attestation: [...COMMON, 'export', 'complianceRecords'],
};
const OPTIONS = ['keysFile', 'requireKeyId', 'requireSuppliedKeys', 'trustAnchors', 'agentKeysFile'];

const loadJson = <T>(rel: string): T => JSON.parse(readFileSync(join(CONFORMANCE_DIR, rel), 'utf8')) as T;
const pageOf = (rel: string): unknown => (rel.endsWith('.ndjson') ? readFileSync(join(CONFORMANCE_DIR, rel), 'utf8') : loadJson<unknown>(rel));

function optionsOf(v: Vector): VerifyExportOptions {
  const o: VerifyExportOptions = {};
  if (v.options?.keysFile !== undefined) o.publicKeys = loadJson<Record<string, string>>(v.options.keysFile);
  if (v.options?.requireKeyId !== undefined) o.requireKeyId = v.options.requireKeyId;
  if (v.options?.requireSuppliedKeys === true) o.requireSuppliedKeys = true;
  if (v.options?.trustAnchors !== undefined) o.trustAnchors = v.options.trustAnchors;
  if (v.options?.agentKeysFile !== undefined) o.agentKeys = loadJson<NonNullable<VerifyExportOptions['agentKeys']>>(v.options.agentKeysFile);
  return o;
}

/** A windowed walk, or one that stops early: SPEC.md has such a vector assert no verdict. */
function windowed(v: Vector, r: VerifyBulkExportResult | VerifySchemaChainExportResult): boolean {
  if (v.expectWalkComplete === false) return true;
  if (v.expectChains?.some((c) => c.firstPosition > 1) === true) return true;
  return r.kind === 'bulk' && (r.query.filter?.from != null || r.query.filter?.to != null);
}

function assertWalk(v: Vector, r: VerifyBulkExportResult | VerifySchemaChainExportResult): void {
  expect(r.valid, JSON.stringify(r.brokenAt ?? r.walk.incomplete)).toBe(v.expect === 'pass');
  if (v.expectVerdict !== undefined) expect(r.verdict).toBe(v.expectVerdict);
  else if (v.expect === 'pass' && v.options?.trustAnchors !== undefined && !windowed(v, r)) expect(r.verdict).toBe('trusted');
  if (v.expect === 'fail') {
    expect(r.brokenAt?.code).toBe(v.failureCode);
    if (v.brokenAt !== undefined) expect(r.brokenAt?.position).toBe(v.brokenAt);
    if (v.brokenChain !== undefined) expect(r.brokenAt?.chainKey).toBe(v.brokenChain);
  }
  if (v.expectWalkComplete !== undefined) expect(r.walk.endsAtNullCursor).toBe(v.expectWalkComplete);
  if (v.expectChains !== undefined) {
    const order = (a: { chainKey: string }, b: { chainKey: string }): number => a.chainKey.localeCompare(b.chainKey);
    const held = r.chains.map((c) => ({ chainKey: c.chainKey, firstPosition: c.firstPosition, lastPosition: c.lastPosition, entries: c.result.totalEntries }));
    expect(held.sort(order)).toEqual([...v.expectChains].sort(order));
  }
}

function assertExport(v: Vector, r: VerifyExportResult): void {
  expect(r.valid, JSON.stringify(r.brokenAt)).toBe(v.expect === 'pass');
  if (v.expectVerdict !== undefined) expect(r.verdict).toBe(v.expectVerdict);
  else if (v.expect === 'pass' && v.options?.trustAnchors !== undefined) expect(r.verdict).toBe('trusted');
  if (v.expect === 'fail') {
    expect(r.brokenAt?.code).toBe(v.failureCode);
    if (v.brokenAt !== undefined) expect(r.brokenAt?.position).toBe(v.brokenAt);
  }
  if (v.expectSignatureCoverage !== undefined) {
    expect({ signed: r.signatureCoverage.signed, unsigned: r.signatureCoverage.unsigned, skipped: r.signatureCoverage.skipped }).toEqual(v.expectSignatureCoverage);
  }
}

function run(v: Vector): void {
  const options = optionsOf(v);
  switch (v.kind) {
    case 'bulk':
      assertWalk(v, verifyBulkExport((v.pages ?? []).map(pageOf) as Array<AuditVaultExportPage | string>, options));
      return;
    case 'schema-chain':
      assertWalk(v, verifySchemaChainExport((v.pages ?? []).map(pageOf) as Array<SchemaChainExport | string>, options));
      return;
    case 'anchor':
      assertExport(v, verifyExport(loadJson<RecordAuditExport>(v.export as string), {
        ...options,
        anchorDocuments: (v.anchorDocuments ?? []).map((d) => ({ source: d.file, document: loadJson<unknown>(d.file), objectKey: d.objectKey })),
      }));
      return;
    case 'attestation':
      assertExport(v, verifyExport(loadJson<RecordAuditExport>(v.export as string), {
        ...options,
        complianceRecords: (v.complianceRecords ?? []).map((f) => loadJson<never>(f)),
      }));
      return;
    default:
      throw new Error(`vector ${String((v as { file?: string }).file)}: kind ${JSON.stringify((v as { kind?: string }).kind)} has no runner here`);
  }
}

describe('@agledger/sdk/verify conformance corpus: every vendored manifest and kind is run', () => {
  it('holds no manifest or kind the runners here do not know', () => {
    expect(corpusGateProblems(CONFORMANCE_DIR, COVERAGE)).toEqual([]);
  });

  it('fails on a manifest or a kind no runner knows (a temp copy with a bogus manifest)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'corpus-gate-'));
    try {
      cpSync(join(CONFORMANCE_DIR, 'manifest-schema-chain.json'), join(dir, 'manifest-schema-chain.json'));
      writeFileSync(join(dir, 'manifest-ledger-diff.json'), JSON.stringify({ vectors: [{ file: 'ledger-diff/a', kind: 'ledger-diff', expect: 'pass' }] }));
      const m = JSON.parse(readFileSync(join(dir, 'manifest-schema-chain.json'), 'utf8')) as { vectors: Array<Record<string, unknown>> };
      m.vectors.push({ ...m.vectors[0], file: 'schema-chain/stray', kind: 'stray' });
      writeFileSync(join(dir, 'manifest-schema-chain.json'), JSON.stringify(m));
      expect(corpusGateProblems(dir, COVERAGE)).toEqual([
        'manifest-ledger-diff.json: a manifest no runner here knows. Add its kind to the corpus runners.',
        'manifest-schema-chain.json: vector schema-chain/stray has kind "stray", not "schema-chain".',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails a vector that carries a field no runner asserts, or a kind with no runner', () => {
    expect(unknownFields({ file: 'x', kind: 'bulk', expectHeads: 3 }, FIELDS.bulk)).toEqual(['expectHeads']);
    expect(() => run({ file: 'x', kind: 'tip-list' } as unknown as Vector)).toThrow(/has no runner here/);
  });
});

for (const kind of ['bulk', 'schema-chain', 'anchor', 'attestation'] as const) {
  const vectors = loadJson<{ vectors: Vector[] }>(`manifest-${kind}.json`).vectors;
  describe(`@agledger/sdk/verify conformance corpus (${kind} kind)`, () => {
    it('carries vectors', () => {
      expect(vectors.length).toBeGreaterThan(0);
    });
    for (const v of vectors) {
      const missing = v.requiresAlgorithms.filter((name) => {
        const algorithm = algorithmByName(name);
        return algorithm === null || !runtimeCanCompute(algorithm);
      });
      it.skipIf(missing.length > 0)(`${v.file} -> ${v.expect}${v.failureCode !== undefined ? ` (${v.failureCode})` : ''}`, () => {
        expect(unknownFields(v as unknown as Record<string, unknown>, FIELDS[kind])).toEqual([]);
        expect(unknownFields({ ...v.options }, OPTIONS)).toEqual([]);
        run(v);
      });
    }
  });
}
