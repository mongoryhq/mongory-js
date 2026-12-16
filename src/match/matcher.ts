/**
 * Layer: match (public runtime callable Matcher facade)
 *
 * Wraps the compiled root `MatcherNode` as a callable predicate function
 * (`users.filter(matcher)`) with unbound-safe evaluation, debugging, and
 * collection helper methods attached.
 */

import { ExplainNode, TraceResult, TraceTreeResult } from "../types.js";
import { MatcherNode } from "./node.js";

/**
 * A compiled, callable Mongory query matcher.
 *
 * Can be called directly (`matcher(record)` / `users.filter(matcher)`) or via
 * any of its bound methods (`match`, `filter`, `filterLimit`, `find`, `any`,
 * `count`, `explain`, `explainTree`, `trace`, `traceTree`), all of which are
 * safe to pass unbound.
 */
export interface Matcher<T = unknown> {
  /** Reports whether `record` satisfies the compiled condition. */
  (record: T): boolean;
  /** Bound predicate alias for direct invocation (`records.filter(matcher.match)`). */
  readonly match: (record: T) => boolean;
  /** Returns a human-readable ASCII tree showing priority-ordered nodes. */
  readonly explain: () => string;
  /** Returns a structured compiled AST tree ordered by evaluation priority. */
  readonly explainTree: () => ExplainNode;
  /** Evaluates `record` and returns `{ matched, trace }` with per-node PASS/FAIL/SKIP status. */
  readonly trace: (record: T) => TraceResult;
  /** Evaluates `record` and returns `{ matched, tree }` with structured per-node pass/fail/skip status. */
  readonly traceTree: (record: T) => TraceTreeResult;
  /** Returns all records matching this matcher, preserving order. */
  readonly filter: <U = T>(records: Iterable<U>) => U[];
  /**
   * Returns up to `limit` records matching this matcher, stopping early once `limit`
   * matches are found. `limit === 0` or `NaN` returns `[]`; `limit < 0` is unbounded.
   */
  readonly filterLimit: <U = T>(records: Iterable<U>, limit: number) => U[];
  /** Returns the first record matching this matcher, or `undefined`. */
  readonly find: <U = T>(records: Iterable<U>) => U | undefined;
  /** Reports whether any record in `records` matches this matcher. */
  readonly any: (records: Iterable<unknown>) => boolean;
  /** Returns the number of matching records in `records`. */
  readonly count: (records: Iterable<unknown>) => number;
}

export class Matcher<T = unknown> {
  private constructor() {
    // Instantiated exclusively via `Matcher._fromRoot`.
  }

  /** @internal */
  static _fromRoot<T = unknown>(root: MatcherNode): Matcher<T> {
    const match = (record: T): boolean => root.match(record);

    const explain = (): string => {
      const lines: string[] = [];
      root.explain(lines, "", true, true);
      return lines.length > 0 ? `${lines.join("\n")}\n` : "";
    };

    const explainTree = (): ExplainNode => root.explainTree();

    const trace = (record: T): TraceResult => {
      const lines: string[] = [];
      const matched = root.trace(record, lines, "", true, true);
      return {
        matched,
        trace: lines.length > 0 ? `${lines.join("\n")}\n` : "",
      };
    };

    const traceTree = (record: T): TraceTreeResult => {
      const tree = root.traceTree(record);
      return {
        matched: tree.status === "pass",
        tree,
      };
    };

    const filter = <U = T>(records: Iterable<U>): U[] => {
      const out: U[] = [];
      if (Array.isArray(records)) {
        for (let i = 0, len = records.length; i < len; i++) {
          const r = records[i];
          if (root.match(r)) {
            out.push(r);
          }
        }
        return out;
      }
      for (const r of records) {
        if (root.match(r)) {
          out.push(r);
        }
      }
      return out;
    };

    const filterLimit = <U = T>(records: Iterable<U>, limit: number): U[] => {
      if (limit === 0 || Number.isNaN(limit)) {
        return [];
      }
      if (limit < 0 || !Number.isFinite(limit)) {
        return filter(records);
      }
      const max = Math.trunc(limit);
      if (max <= 0) {
        return [];
      }
      const out: U[] = [];
      if (Array.isArray(records)) {
        for (let i = 0, len = records.length; i < len; i++) {
          const r = records[i];
          if (root.match(r)) {
            out.push(r);
            if (out.length >= max) {
              return out;
            }
          }
        }
        return out;
      }
      for (const r of records) {
        if (root.match(r)) {
          out.push(r);
          if (out.length >= max) {
            return out;
          }
        }
      }
      return out;
    };

    const find = <U = T>(records: Iterable<U>): U | undefined => {
      if (Array.isArray(records)) {
        for (let i = 0, len = records.length; i < len; i++) {
          const r = records[i];
          if (root.match(r)) {
            return r;
          }
        }
        return undefined;
      }
      for (const r of records) {
        if (root.match(r)) {
          return r;
        }
      }
      return undefined;
    };

    const any = (records: Iterable<unknown>): boolean => {
      if (Array.isArray(records)) {
        for (let i = 0, len = records.length; i < len; i++) {
          if (root.match(records[i])) {
            return true;
          }
        }
        return false;
      }
      for (const r of records) {
        if (root.match(r)) {
          return true;
        }
      }
      return false;
    };

    const count = (records: Iterable<unknown>): number => {
      let n = 0;
      if (Array.isArray(records)) {
        for (let i = 0, len = records.length; i < len; i++) {
          if (root.match(records[i])) {
            n++;
          }
        }
        return n;
      }
      for (const r of records) {
        if (root.match(r)) {
          n++;
        }
      }
      return n;
    };

    const callable = Object.assign(match, {
      match,
      explain,
      explainTree,
      trace,
      traceTree,
      filter,
      filterLimit,
      find,
      any,
      count,
    }) as Matcher<T>;

    Object.setPrototypeOf(callable, Matcher.prototype);
    return callable;
  }
}

Object.setPrototypeOf(Matcher.prototype, Function.prototype);
