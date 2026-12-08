/**
 * Layer: utils (non-matcher pure helpers)
 *
 * Safe, cycle-resistant value formatting and JSON-serializable snapshotting
 * used by `explain()` and `trace()` outputs.
 */

import { MISSING } from "../types.js";
import { isRecordObject } from "./guards.js";
import { setOwnProp, sortedOwnKeys } from "./object.js";

const MAX_STR_LEN = 64;
const MAX_ARR_ELEMS = 8;
const MAX_OBJ_KEYS = 8;
const MAX_FORMAT_DEPTH = 4;

function truncateString(s: string): string {
  if (s.length <= MAX_STR_LEN) {
    return JSON.stringify(s);
  }
  return `${JSON.stringify(s.slice(0, MAX_STR_LEN))}...`;
}

export function snapshotTraceValue(value: unknown, seen?: Set<object>, depth = 0): unknown {
  if (value === MISSING || value === undefined) {
    return undefined;
  }
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return typeof value === "string" && value.length > MAX_STR_LEN
      ? `${value.slice(0, MAX_STR_LEN)}...`
      : value;
  }
  if (typeof value === "number") {
    if (Number.isNaN(value)) return "NaN";
    if (!Number.isFinite(value)) return value > 0 ? "Infinity" : "-Infinity";
    return Object.is(value, -0) ? "-0" : value;
  }
  if (typeof value === "bigint") {
    return `${value}n`;
  }
  if (typeof value === "symbol") {
    return String(value);
  }
  if (typeof value === "function") {
    return `[Function${value.name ? `: ${value.name}` : ""}]`;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "Date(Invalid)" : value.toISOString();
  }
  if (value instanceof RegExp) {
    return value.toString();
  }
  if (value instanceof Uint8Array) {
    return `Uint8Array(${value.byteLength})`;
  }
  if (typeof value !== "object") {
    return String(value);
  }

  const visited = seen ?? new Set<object>();
  if (visited.has(value)) {
    return "<cycle>";
  }
  if (depth >= MAX_FORMAT_DEPTH) {
    return Array.isArray(value) ? `[...${value.length} items]` : "{...}";
  }
  visited.add(value);
  try {
    if (Array.isArray(value)) {
      const limit = Math.min(value.length, MAX_ARR_ELEMS);
      const out: unknown[] = [];
      for (let i = 0; i < limit; i++) {
        out.push(snapshotTraceValue(value[i], visited, depth + 1));
      }
      if (value.length > limit) {
        out.push(`...(+${value.length - limit})`);
      }
      return out;
    }
    if (!isRecordObject(value)) {
      return Object.prototype.toString.call(value);
    }
    const keys = sortedOwnKeys(value);
    const limit = Math.min(keys.length, MAX_OBJ_KEYS);
    const out: Record<string, unknown> = {};
    for (let i = 0; i < limit; i++) {
      const k = keys[i];
      setOwnProp(out, k, snapshotTraceValue(value[k], visited, depth + 1));
    }
    if (keys.length > limit) {
      setOwnProp(out, "...", `(+${keys.length - limit} keys)`);
    }
    return out;
  } finally {
    visited.delete(value);
  }
}

export function formatTraceValue(value: unknown, seen?: Set<object>, depth = 0): string {
  if (value === MISSING) {
    return "<missing>";
  }
  if (value === null) {
    return "null";
  }
  if (value === undefined) {
    return "undefined";
  }
  if (typeof value === "string") {
    return truncateString(value);
  }
  if (typeof value === "number") {
    if (Object.is(value, -0)) {
      return "-0";
    }
    return String(value);
  }
  if (typeof value === "bigint") {
    return `${value}n`;
  }
  if (typeof value === "boolean" || typeof value === "symbol") {
    return String(value);
  }
  if (typeof value === "function") {
    return `[Function${value.name ? `: ${value.name}` : ""}]`;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "Date(Invalid)" : value.toISOString();
  }
  if (value instanceof RegExp) {
    return value.toString();
  }
  if (value instanceof Uint8Array) {
    return `Uint8Array(${value.byteLength})`;
  }
  if (typeof value !== "object") {
    return String(value);
  }

  const visited = seen ?? new Set<object>();
  if (visited.has(value)) {
    return "<cycle>";
  }
  if (depth >= MAX_FORMAT_DEPTH) {
    return Array.isArray(value) ? `[...${value.length} items]` : "{...}";
  }

  visited.add(value);
  try {
    if (Array.isArray(value)) {
      const limit = Math.min(value.length, MAX_ARR_ELEMS);
      const parts: string[] = [];
      for (let i = 0; i < limit; i++) {
        parts.push(formatTraceValue(value[i], visited, depth + 1));
      }
      if (value.length > limit) {
        parts.push(`...(+${value.length - limit})`);
      }
      return `[${parts.join(", ")}]`;
    }
    if (!isRecordObject(value)) {
      return Object.prototype.toString.call(value);
    }
    const keys = sortedOwnKeys(value);
    const limit = Math.min(keys.length, MAX_OBJ_KEYS);
    const parts: string[] = [];
    for (let i = 0; i < limit; i++) {
      const k = keys[i];
      parts.push(`${JSON.stringify(k)}: ${formatTraceValue(value[k], visited, depth + 1)}`);
    }
    if (keys.length > limit) {
      parts.push(`...(+${keys.length - limit})`);
    }
    return `{${parts.join(", ")}}`;
  } finally {
    visited.delete(value);
  }
}

export function formatValue(value: unknown): string {
  return formatTraceValue(value);
}
