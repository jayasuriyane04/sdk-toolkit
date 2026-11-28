import { describe, expect, it } from 'vitest';
import { argsHash, canonicalJson, timingSafeEqualString } from './index.js';

describe('canonical hashing', () => {
  it('is stable when object keys are rearranged and escapes strings', () => {
    const left = { b: 1, a: { d: true, c: ['x', { b: 2, a: 'say "hi"' }] } };
    const right = { a: { c: ['x', { a: 'say "hi"', b: 2 }], d: true }, b: 1 };
    expect(canonicalJson(left)).toBe(canonicalJson(right));
    expect(canonicalJson(left)).toBe('{"a":{"c":["x",{"a":"say \\"hi\\"","b":2}],"d":true},"b":1}');
    expect(argsHash(left)).toBe(argsHash(right));
    expect(argsHash({ a: 1 })).toMatch(/^[0-9a-f]{64}$/);
  });

  it('omits undefined keys and keeps array sequence', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
    expect(canonicalJson(['b', 'a'])).toBe('["b","a"]');
    expect(argsHash({ a: 1, b: undefined })).toBe(argsHash({ a: 1 }));
    expect(argsHash([1, 2])).not.toBe(argsHash([2, 1]));
  });

  it('compares hashes without throwing on a length mismatch', () => {
    const hash = argsHash({ a: 1 });
    expect(timingSafeEqualString(hash, hash)).toBe(true);
    expect(timingSafeEqualString(hash, `${hash}0`)).toBe(false);
    expect(timingSafeEqualString(hash, argsHash({ a: 2 }))).toBe(false);
  });
});
