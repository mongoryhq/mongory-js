/**
 * Layer: utils (non-matcher pure helpers)
 *
 * Runtime type guards and human-readable type descriptions shared across
 * compilation, normalization, matching, and option parsing.
 */

import { Constructor } from "../types.js";

/**
 * Returns true for plain JS objects (`{}` or `Object.create(null)`).
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Returns true for plain objects or general data class instances that support
 * own-property field lookups (excluding scalar/collection built-ins such as
 * `Array`, `Date`, `RegExp`, typed arrays, `Map`, and `Set`).
 */
export function isRecordObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto === Object.prototype || proto === null) {
    return true;
  }
  if (
    Array.isArray(value) ||
    value instanceof Date ||
    value instanceof RegExp ||
    ArrayBuffer.isView(value) ||
    value instanceof ArrayBuffer ||
    value instanceof Map ||
    value instanceof Set
  ) {
    return false;
  }
  return true;
}

/** Reports whether a field lookup on `record` yields a value or missing rather than failing. */
export function isFieldContainer(record: unknown): record is object {
  return Array.isArray(record) || isRecordObject(record);
}

/** Returns true for non-null, non-array objects (used when inspecting condition maps). */
export function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Distinguishes ES6+ classes / constructor functions from plain type-guard predicates. */
export function isConstructorTarget(fn: unknown): fn is Constructor {
  if (typeof fn !== "function") {
    return false;
  }
  const desc = Object.getOwnPropertyDescriptor(fn, "prototype");
  if (!desc) {
    return false;
  }
  // ES6+ classes and standard built-ins always define a non-writable .prototype.
  if (desc.writable === false) {
    return true;
  }
  const proto = fn.prototype as object | null | undefined;
  if (typeof proto === "object" && proto !== null) {
    if (Object.getOwnPropertyNames(proto).length > 1 || Object.getOwnPropertySymbols(proto).length > 0) {
      return true;
    }
    // PascalCase ES5 constructor functions without prototype methods (e.g. `function Foo() {}`).
    if (fn.name.length > 0 && fn.name[0] >= "A" && fn.name[0] <= "Z") {
      return true;
    }
  }
  return false;
}

/** Formats a concise runtime type name for diagnostic error messages. */
export function describeType(v: unknown): string {
  if (v === null) {
    return "null";
  }
  if (v === undefined) {
    return "undefined";
  }
  if (Array.isArray(v)) {
    return "array";
  }
  if (v instanceof RegExp) {
    return "RegExp";
  }
  if (v instanceof Date) {
    return "Date";
  }
  return typeof v;
}
