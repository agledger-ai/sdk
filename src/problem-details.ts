/**
 * Concise problem details (RFC 9290): the CBOR error body the SCITT routes
 * answer with, read into the fields of the JSON problem body every other route
 * sends. The reader is written here because these bodies need a small subset of
 * CBOR: definite-length integers, strings, arrays, maps, tags, booleans and null.
 * Anything else, or a body that ends early or holds invalid UTF-8, reads as undefined,
 * and the caller falls back to the HTTP status line.
 */

export const CONCISE_PROBLEM_DETAILS = 'application/concise-problem-details+cbor';

/** Nesting allowed below the top-level map. */
const MAX_DEPTH = 16;

class Reader {
  private offset = 0;
  private readonly view: DataView;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get done(): boolean {
    return this.offset === this.bytes.length;
  }

  /** The next `length` bytes. Throws past the end, which also bounds a claimed length by what arrived. */
  private take(length: number | bigint): Uint8Array {
    const end = this.offset + Number(length);
    if (end > this.bytes.length) throw new RangeError('CBOR item runs past the end of the body');
    const out = this.bytes.subarray(this.offset, end);
    this.offset = end;
    return out;
  }

  /** The argument of an item head: the value, length or count its low five bits announce. */
  private argument(info: number): number | bigint {
    if (info < 24) return info;
    if (info > 27) throw new TypeError('Indefinite-length and reserved CBOR items are not read');
    const at = this.offset;
    this.take(2 ** (info - 24));
    if (info === 24) return this.view.getUint8(at);
    if (info === 25) return this.view.getUint16(at);
    if (info === 26) return this.view.getUint32(at);
    const wide = this.view.getBigUint64(at);
    return wide <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(wide) : wide;
  }

  value(depth = 0): unknown {
    if (depth > MAX_DEPTH) throw new RangeError('CBOR nests too deep');
    const head = this.take(1)[0];
    const major = head >> 5;
    const info = head & 0x1f;
    if (major === 7) {
      if (info === 20 || info === 21) return info === 21;
      if (info === 22) return null;
      throw new TypeError('CBOR simple values and floats are not read');
    }
    const argument = this.argument(info);
    switch (major) {
      case 0:
        return argument;
      case 1:
        return typeof argument === 'number' && argument < Number.MAX_SAFE_INTEGER ? -1 - argument : -1n - BigInt(argument);
      case 2:
        return this.take(argument).slice();
      case 3:
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(this.take(argument));
      case 4: {
        const items: unknown[] = [];
        for (let i = 0; i < argument; i++) items.push(this.value(depth + 1));
        return items;
      }
      case 5: {
        const map = new Map<unknown, unknown>();
        for (let i = 0; i < argument; i++) map.set(this.value(depth + 1), this.value(depth + 1));
        return map;
      }
      default: // a tag: the item it wraps
        return this.value(depth + 1);
    }
  }
}

/** A text member: a string, or a language-tagged one (tag 38, `[language, text]`). */
function text(value: unknown): string | undefined {
  const plain: unknown = Array.isArray(value) ? value[1] : value;
  return typeof plain === 'string' ? plain : undefined;
}

/** A decoded value with nested maps as plain objects, so `err.body` reads as a JSON body does. */
function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (value instanceof Map) return Object.fromEntries([...value].map(([k, v]) => [String(k), plain(v)]));
  return value;
}

/**
 * The problem body in `bytes`, keyed as the JSON one: label -1 is `title`, -2
 * `detail`, -3 `instance`, and -4 `type` (the Server puts its problem URI
 * there). Every other member keeps its own key. Undefined when the bytes are
 * not such a map, or name neither a title nor a detail.
 */
export function readConciseProblemDetails(bytes: Uint8Array): Record<string, unknown> | undefined {
  let decoded: unknown;
  try {
    const reader = new Reader(bytes);
    decoded = reader.value();
    if (!reader.done) return undefined;
  } catch {
    return undefined;
  }
  if (!(decoded instanceof Map)) return undefined;
  const members = new Map<unknown, unknown>(decoded);
  const named: Record<string, string> = {};
  for (const [label, name] of [[-1, 'title'], [-2, 'detail'], [-3, 'instance'], [-4, 'type']] as const) {
    const value = text(members.get(label));
    if (value === undefined) continue;
    named[name] = value;
    members.delete(label);
  }
  if (named.title === undefined && named.detail === undefined) return undefined;
  return { ...(plain(members) as Record<string, unknown>), ...named };
}
