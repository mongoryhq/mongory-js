/**
 * Layer: utils (non-matcher pure helpers)
 *
 * Dotted-path splitting, path expansion, and canonical array-index key parsing.
 */

import { Condition } from "../types.js";
import { setOwnProp } from "./object.js";

/**
 * Splits a condition key on unescaped dots (`.`) and unescapes `\.` to `.`.
 */
export function splitKey(key: string): string[] {
  const parts: string[] = [];
  let current = "";
  for (let i = 0; i < key.length; i++) {
    const ch = key[i];
    if (ch === "\\" && i + 1 < key.length && key[i + 1] === ".") {
      current += ".";
      i++;
    } else if (ch === ".") {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

/**
 * Expands `["a", "b"]` and `value` into `{ a: { b: value } }`.
 */
export function expandParts(parts: string[], value: unknown): Condition {
  let result: Condition = {};
  setOwnProp(result, parts[parts.length - 1], value);
  for (let i = parts.length - 2; i >= 0; i--) {
    const wrapped: Condition = {};
    setOwnProp(wrapped, parts[i], result);
    result = wrapped;
  }
  return result;
}

/**
 * Canonical base-10 integer index parser ("0", "1", "-1").
 * Rejects non-canonical spellings such as "01", "-0", "+1", and "0\nfoo".
 */
export function parseIndexKey(key: string): number | undefined {
  if (!/^(?:0|-?[1-9]\d*)$/.test(key)) {
    return undefined;
  }
  const n = Number(key);
  return Number.isSafeInteger(n) ? n : undefined;
}
