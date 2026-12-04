import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { NODE_FLOOR, belowFloorNotice, runtimeBelowFloor, verifyExport } from '../verify/verify-export.js';
import type { RecordAuditExport } from '../types.js';

const valid = (): RecordAuditExport =>
  JSON.parse(readFileSync(new URL('../../testdata/conformance/export/valid.json', import.meta.url), 'utf8')) as RecordAuditExport;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('verifyExport on a Node.js older than the floor', () => {
  it('declares the floor in package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { engines: { node: string } };
    expect(pkg.engines.node).toBe(`>=${NODE_FLOOR}`);
  });

  it('marks the result, and only there', () => {
    expect(runtimeBelowFloor()).toBeNull();
    expect(verifyExport(valid())).not.toHaveProperty('runtime');

    vi.spyOn(process, 'version', 'get').mockReturnValue('v24.5.0');
    const result = verifyExport(valid());
    expect(result.runtime).toEqual({ belowFloor: true, nodeVersion: 'v24.5.0', floor: NODE_FLOOR });
    expect(belowFloorNotice(result.runtime!)).toContain(`Node.js ${NODE_FLOOR} or later`);
  });
});
