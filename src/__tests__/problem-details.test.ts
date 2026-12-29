import { describe, it, expect } from 'vitest';
import { encode, rfc8949EncodeOptions } from 'cborg';
import { readConciseProblemDetails } from '../problem-details.js';

const read = (map: Map<unknown, unknown>) => readConciseProblemDetails(encode(map, rfc8949EncodeOptions));

describe('readConciseProblemDetails', () => {
  it('names the standard labels as the JSON problem body does', () => {
    expect(read(new Map<unknown, unknown>([[-1, 'Not Found'], [-2, 'x'.repeat(300)], [-3, '/v1/scitt/entries/1'], [-4, '/problems/p']])))
      .toEqual({ title: 'Not Found', detail: 'x'.repeat(300), instance: '/v1/scitt/entries/1', type: '/problems/p' });
  });

  it('keeps members it does not name under their own key', () => {
    expect(read(new Map<unknown, unknown>([
      [-1, 'T'], [-4, 160], [7, [1, -500, true, null]], ['requestId', 'r-1'], ['big', 2 ** 40], ['nested', new Map([['a', 70000]])],
    ]))).toEqual({ title: 'T', '-4': 160, '7': [1, -500, true, null], requestId: 'r-1', big: 2 ** 40, nested: { a: 70000 } });
  });

  it('reads a language-tagged text', () => {
    // {-1: 38(["en", "Hi"])}
    expect(readConciseProblemDetails(new Uint8Array([0xa1, 0x20, 0xd8, 0x26, 0x82, 0x62, 0x65, 0x6e, 0x62, 0x48, 0x69])))
      .toEqual({ title: 'Hi' });
  });

  it.each([
    ['nothing', []],
    ['a non-map', [0x01]],
    ['a map naming neither title nor detail', [0xa1, 0x23, 0x61, 0x78]],
    ['a text cut short', [0xa1, 0x20, 0x69, 0x4e]],
    ['a length no body could hold', [0xa1, 0x20, 0x7b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]],
    ['trailing bytes', [0xa1, 0x20, 0x61, 0x78, 0x00]],
    ['invalid UTF-8', [0xa1, 0x20, 0x61, 0xff]],
    ['an indefinite-length map', [0xbf, 0x20, 0x61, 0x78, 0xff]],
    ['a map claiming more members than it holds', [0xbb, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]],
    ['nesting past the limit', [0xa1, 0x20, ...Array.from({ length: 5000 }, () => 0x81), 0x00]],
  ])('reads %s as undefined', (_what, bytes) => {
    expect(readConciseProblemDetails(new Uint8Array(bytes))).toBeUndefined();
  });
});
