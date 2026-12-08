/**
 * Layer: utils (non-matcher pure helpers)
 *
 * Safe own-property assignment (`__proto__`-safe) and deterministic key
 * enumeration helpers.
 */

/**
 * Assigns an own data property without mutating `Object.prototype` when `key === "__proto__"`.
 */
export function setOwnProp(obj: Record<string, unknown>, key: string, value: unknown): void {
  if (key === "__proto__") {
    Object.defineProperty(obj, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else {
    obj[key] = value;
  }
}

/**
 * Returns own enumerable keys sorted deterministically by code unit order.
 */
export function sortedOwnKeys(obj: Record<string, unknown>): string[] {
  return Object.keys(obj).sort();
}

/**
 * Returns sorted own enumerable keys whose values are not `undefined`.
 */
export function definedKeys(obj: Record<string, unknown>): string[] {
  const raw = sortedOwnKeys(obj);
  const out: string[] = [];
  for (const k of raw) {
    if (obj[k] !== undefined) {
      out.push(k);
    }
  }
  return out;
}
