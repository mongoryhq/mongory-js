/**
 * Layer: match — semantic inclusion matchers
 *
 * Implements general `$in`/`$nin` (`InNode`) and converter-aware inclusion
 * (`InConvNode`), delegating large mixed sets to `./inclusion_fast.ts`.
 */

import { CompileConfig } from "../config.js";
import { ExplainNode, MISSING, TraceNode } from "../types.js";
import { valuesEqual } from "../utils/compare.js";
import { formatValue } from "../utils/format.js";
import { valuesEqualConv } from "./compare_semantic.js";
import { makeExplainNode, traceLeaf, traceLeafTreeNode, writeTreeLine } from "./explain.js";
import { IN_SET_THRESHOLD, InLookup, buildInLookup, lookupContains } from "./inclusion_fast.js";
import { MatcherNode } from "./node.js";

/** A null item also matches a missing field, as in MongoDB. */
export class InNode implements MatcherNode {
  readonly lookup: InLookup | undefined;
  readonly hasNull: boolean;

  constructor(
    readonly items: ReadonlyArray<unknown>,
    readonly negate: boolean,
  ) {
    if (items.length >= IN_SET_THRESHOLD) {
      this.lookup = buildInLookup(items);
    }
    this.hasNull = items.includes(null);
  }

  contains(v: unknown): boolean {
    if (v === MISSING || v === undefined) {
      return this.hasNull;
    }
    if (this.lookup) {
      return lookupContains(this.lookup, v);
    }
    for (let i = 0; i < this.items.length; i++) {
      if (valuesEqual(v, this.items[i])) {
        return true;
      }
    }
    return false;
  }

  match(record: unknown): boolean {
    let found = false;
    if (Array.isArray(record)) {
      for (let i = 0, len = record.length; i < len; i++) {
        if (this.contains(record[i])) {
          found = true;
          break;
        }
      }
    } else {
      found = this.contains(record);
    }
    return found !== this.negate;
  }

  priority(): number {
    const base = this.lookup
      ? 3 + Math.floor(this.lookup.fallback.length / 8)
      : 2 + Math.floor(this.items.length / 8);
    return this.negate ? base + 1 : base;
  }

  label(): string {
    return `${this.negate ? "Nin" : "In"}(${formatValue(this.items)})`;
  }

  explain(lines: string[], prefix: string, isLast: boolean, isRoot: boolean): void {
    writeTreeLine(lines, prefix, isLast, isRoot, this.label());
  }

  trace(record: unknown, lines: string[], prefix: string, isLast: boolean, isRoot: boolean): boolean {
    return traceLeaf(this, record, lines, prefix, isLast, isRoot, this.label());
  }

  explainTree(order?: number): ExplainNode {
    return makeExplainNode("operator", this.label(), this.priority(), [], {
      order,
      operator: this.negate ? "$nin" : "$in",
    });
  }

  traceTree(record: unknown, order?: number): TraceNode {
    return traceLeafTreeNode(this, record, "operator", this.label(), {
      order,
      operator: this.negate ? "$nin" : "$in",
    });
  }
}

export class InConvNode implements MatcherNode {
  constructor(
    private readonly base: InNode,
    private readonly cfg: CompileConfig,
  ) {}

  private contains(v: unknown): boolean {
    if (v === MISSING || v === undefined) {
      return this.base.hasNull;
    }
    if (v !== null) {
      const converted = this.cfg.applyConverter(v);
      if (converted !== v) {
        return this.base.contains(converted);
      }
    }
    if (this.base.lookup && typeof v !== "object") {
      return lookupContains(this.base.lookup, v);
    }
    if (this.base.lookup) {
      if (lookupContains(this.base.lookup, v)) {
        return true;
      }
      for (let i = 0; i < this.base.lookup.fallback.length; i++) {
        if (valuesEqualConv(v, this.base.lookup.fallback[i], this.cfg)) {
          return true;
        }
      }
      return false;
    }
    for (let i = 0; i < this.base.items.length; i++) {
      if (valuesEqualConv(v, this.base.items[i], this.cfg)) {
        return true;
      }
    }
    return false;
  }

  match(record: unknown): boolean {
    let found = false;
    if (Array.isArray(record)) {
      for (let i = 0, len = record.length; i < len; i++) {
        if (this.contains(record[i])) {
          found = true;
          break;
        }
      }
    } else {
      found = this.contains(record);
    }
    return found !== this.base.negate;
  }

  priority(): number {
    return this.base.priority();
  }

  explain(lines: string[], prefix: string, isLast: boolean, isRoot: boolean): void {
    this.base.explain(lines, prefix, isLast, isRoot);
  }

  trace(record: unknown, lines: string[], prefix: string, isLast: boolean, isRoot: boolean): boolean {
    return traceLeaf(this, record, lines, prefix, isLast, isRoot, this.base.label());
  }

  explainTree(order?: number): ExplainNode {
    return this.base.explainTree(order);
  }

  traceTree(record: unknown, order?: number): TraceNode {
    return traceLeafTreeNode(this, record, "operator", this.base.label(), {
      order,
      operator: this.base.negate ? "$nin" : "$in",
    });
  }
}
