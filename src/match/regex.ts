/**
 * Layer: match (runtime regex matcher)
 *
 * Implements `$regex` using a precompiled, stateless `RegExp`.
 */

import { ExplainNode, TraceNode } from "../types.js";
import { makeExplainNode, traceLeaf, traceLeafTreeNode, writeTreeLine } from "./explain.js";
import { MatcherNode } from "./node.js";

export class RegexNode implements MatcherNode {
  constructor(private readonly re: RegExp) {}

  match(record: unknown): boolean {
    return typeof record === "string" && this.re.test(record);
  }

  priority(): number {
    return this.re.source.startsWith("^") ? 8 : 20;
  }

  private label(): string {
    return `Regex(${this.re.toString()})`;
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
      operator: "$regex",
    });
  }

  traceTree(record: unknown, order?: number): TraceNode {
    return traceLeafTreeNode(this, record, "operator", this.label(), {
      order,
      operator: "$regex",
    });
  }
}
