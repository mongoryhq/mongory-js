/**
 * Layer: match (runtime array matchers)
 *
 * Implements `$elemMatch`, `$every` (`ArrayElementsNode`), and `$size` (`SizeNode`).
 */

import { ExplainNode, TraceNode } from "../types.js";
import { formatTraceValue, snapshotTraceValue } from "../utils/format.js";
import {
  childPrefixFor,
  explainBranch,
  makeExplainNode,
  makeTraceNode,
  markTreeSkipped,
  statusLabel,
  traceStatus,
  traceWrapped,
  traceWrappedTree,
  writeTreeLine,
} from "./explain.js";
import { MatcherNode, PriorityParent } from "./node.js";

function traceArrayElements(
  record: unknown,
  lines: string[],
  prefix: string,
  isLast: boolean,
  isRoot: boolean,
  op: "ElemMatch" | "Every",
  inner: MatcherNode,
  stopOn: boolean,
): boolean {
  if (!Array.isArray(record) || record.length === 0) {
    writeTreeLine(lines, prefix, isLast, isRoot, `[FAIL] ${op} | value=${formatTraceValue(record)}`);
    return false;
  }
  const childPrefix = childPrefixFor(prefix, isLast, isRoot);
  const childLines: string[] = [];
  let matched = !stopOn;

  for (let i = 0; i < record.length; i++) {
    const elem = record[i];
    const elemLast = i === record.length - 1;
    const elemChildPrefix = childPrefixFor(childPrefix, elemLast, false);
    const elemLines: string[] = [];
    const res = inner.trace(elem, elemLines, elemChildPrefix, true, false);
    writeTreeLine(
      childLines,
      childPrefix,
      elemLast,
      false,
      `[${statusLabel(res)}] [${i}] | value=${formatTraceValue(elem)}`,
    );
    for (const l of elemLines) {
      childLines.push(l);
    }
    if (res === stopOn) {
      matched = stopOn;
      const rem = record.length - i - 1;
      if (rem > 0) {
        writeTreeLine(
          childLines,
          childPrefix,
          true,
          false,
          `[SKIP] ${rem} remaining element(s) (short-circuited)`,
        );
      }
      break;
    }
  }

  writeTreeLine(lines, prefix, isLast, isRoot, `[${statusLabel(matched)}] ${op} | value=${formatTraceValue(record)}`);
  for (const l of childLines) {
    lines.push(l);
  }
  return matched;
}

export class ArrayElementsNode implements MatcherNode, PriorityParent {
  private parent?: PriorityParent;

  constructor(
    private readonly op: "ElemMatch" | "Every",
    private readonly inner: MatcherNode,
    private readonly stopOn: boolean,
  ) {
    inner.setParent?.(this);
  }

  setParent(parent: PriorityParent): void {
    this.parent = parent;
  }

  onChildPriorityChanged(): void {
    this.parent?.onChildPriorityChanged();
  }

  match(record: unknown): boolean {
    if (!Array.isArray(record) || record.length === 0) {
      return false;
    }
    for (let i = 0; i < record.length; i++) {
      if (this.inner.match(record[i]) === this.stopOn) {
        return this.stopOn;
      }
    }
    return !this.stopOn;
  }

  priority(): number {
    return 8 + 2 * this.inner.priority();
  }

  explain(lines: string[], prefix: string, isLast: boolean, isRoot: boolean): void {
    explainBranch(lines, prefix, isLast, isRoot, this.op, [this.inner]);
  }

  trace(record: unknown, lines: string[], prefix: string, isLast: boolean, isRoot: boolean): boolean {
    return traceArrayElements(record, lines, prefix, isLast, isRoot, this.op, this.inner, this.stopOn);
  }

  private nodeKind(): "elemMatch" | "every" {
    return this.op === "ElemMatch" ? "elemMatch" : "every";
  }

  private opName(): "$elemMatch" | "$every" {
    return this.op === "ElemMatch" ? "$elemMatch" : "$every";
  }

  explainTree(order?: number): ExplainNode {
    return makeExplainNode(this.nodeKind(), this.op, this.priority(), [this.inner.explainTree()], {
      order,
      operator: this.opName(),
    });
  }

  traceTree(record: unknown, order?: number): TraceNode {
    const kind = this.nodeKind();
    const operator = this.opName();
    if (!Array.isArray(record) || record.length === 0) {
      const reason = Array.isArray(record) ? "empty-array" : "non-array";
      return makeTraceNode(
        kind,
        false,
        this.op,
        this.priority(),
        record,
        [markTreeSkipped(this.inner.explainTree(), reason)],
        { order, operator, detail: reason },
      );
    }

    const childTrees: TraceNode[] = [];
    let matched = !this.stopOn;

    for (let i = 0; i < record.length; i++) {
      const elem = record[i];
      const elemTree = this.inner.traceTree(elem);
      const passed = elemTree.status === "pass";
      childTrees.push({
        kind: "element",
        status: traceStatus(passed),
        label: `[${i}]`,
        priority: elemTree.priority,
        index: i,
        valueText: formatTraceValue(elem),
        value: snapshotTraceValue(elem),
        exists: true,
        children: [elemTree],
      });
      if (passed === this.stopOn) {
        matched = this.stopOn;
        const rem = record.length - i - 1;
        if (rem > 0) {
          childTrees.push({
            kind: "skip",
            status: "skip",
            label: `${rem} remaining element(s) (short-circuited)`,
            priority: this.inner.priority(),
            skippedCount: rem,
            detail: "short-circuited",
            children: [],
          });
        }
        break;
      }
    }

    return makeTraceNode(kind, matched, this.op, this.priority(), record, childTrees, {
      order,
      operator,
    });
  }
}

export class SizeNode implements MatcherNode, PriorityParent {
  private parent?: PriorityParent;

  constructor(private readonly inner: MatcherNode) {
    inner.setParent?.(this);
  }

  setParent(parent: PriorityParent): void {
    this.parent = parent;
  }

  onChildPriorityChanged(): void {
    this.parent?.onChildPriorityChanged();
  }

  match(record: unknown): boolean {
    return Array.isArray(record) && this.inner.match(record.length);
  }

  priority(): number {
    return 1 + Math.floor(this.inner.priority() / 2);
  }

  explain(lines: string[], prefix: string, isLast: boolean, isRoot: boolean): void {
    explainBranch(lines, prefix, isLast, isRoot, "Size", [this.inner]);
  }

  trace(record: unknown, lines: string[], prefix: string, isLast: boolean, isRoot: boolean): boolean {
    if (!Array.isArray(record)) {
      writeTreeLine(lines, prefix, isLast, isRoot, `[FAIL] Size | value=${formatTraceValue(record)}`);
      return false;
    }
    return traceWrapped(record.length, lines, prefix, isLast, isRoot, `Size(len=${record.length})`, this.inner, false);
  }

  explainTree(order?: number): ExplainNode {
    return makeExplainNode("size", "Size", this.priority(), [this.inner.explainTree()], {
      order,
      operator: "$size",
    });
  }

  traceTree(record: unknown, order?: number): TraceNode {
    if (!Array.isArray(record)) {
      return makeTraceNode(
        "size",
        false,
        "Size",
        this.priority(),
        record,
        [markTreeSkipped(this.inner.explainTree(), "non-array")],
        { order, operator: "$size", detail: "non-array" },
      );
    }
    return traceWrappedTree(
      this,
      record.length,
      "size",
      `Size(len=${record.length})`,
      this.inner,
      false,
      { order, operator: "$size" },
    );
  }
}
