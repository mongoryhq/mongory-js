export { formatTraceValue, formatValue, snapshotTraceValue } from "./utils/format.js";
import { formatTraceValue, snapshotTraceValue } from "./utils/format.js";
import {
  ExplainNode,
  MISSING,
  MatcherNodeKind,
  TraceNode,
} from "./types.js";

export interface PriorityParent {
  onChildPriorityChanged(): void;
}

export interface MatcherNode {
  match(record: unknown): boolean;
  priority(): number;
  explain(lines: string[], prefix: string, isLast: boolean, isRoot: boolean): void;
  trace(record: unknown, lines: string[], prefix: string, isLast: boolean, isRoot: boolean): boolean;
  explainTree(order?: number): ExplainNode;
  traceTree(record: unknown, order?: number): TraceNode;
  setParent?(parent: PriorityParent): void;
}

export interface NodeTreeMeta {
  order?: number;
  operator?: string;
  field?: string;
  detail?: string;
}

export function childPrefixFor(prefix: string, isLast: boolean, isRoot: boolean): string {
  if (isRoot) {
    return "";
  }
  return isLast ? `${prefix}    ` : `${prefix}│   `;
}

export function writeTreeLine(
  lines: string[],
  prefix: string,
  isLast: boolean,
  isRoot: boolean,
  line: string,
): string {
  if (isRoot) {
    lines.push(line);
    return "";
  }
  lines.push(`${prefix}${isLast ? "└── " : "├── "}${line}`);
  return childPrefixFor(prefix, isLast, false);
}

export function statusLabel(matched: boolean): "PASS" | "FAIL" {
  return matched ? "PASS" : "FAIL";
}

export function traceLeaf(
  node: MatcherNode,
  record: unknown,
  lines: string[],
  prefix: string,
  isLast: boolean,
  isRoot: boolean,
  label: string,
): boolean {
  const matched = node.match(record);
  writeTreeLine(lines, prefix, isLast, isRoot, `[${statusLabel(matched)}] ${label} | value=${formatTraceValue(record)}`);
  return matched;
}

export function explainBranch(
  lines: string[],
  prefix: string,
  isLast: boolean,
  isRoot: boolean,
  label: string,
  children: ReadonlyArray<MatcherNode>,
): void {
  const childPrefix = writeTreeLine(lines, prefix, isLast, isRoot, label);
  for (let i = 0; i < children.length; i++) {
    children[i].explain(lines, childPrefix, i === children.length - 1, false);
  }
}

export function traceGroup(
  record: unknown,
  lines: string[],
  prefix: string,
  isLast: boolean,
  isRoot: boolean,
  op: "And" | "Or" | "Nor",
  children: ReadonlyArray<MatcherNode>,
  stopOn: boolean,
  invert = false,
): boolean {
  if (children.length === 0) {
    const matched = invert ? stopOn : !stopOn;
    writeTreeLine(
      lines,
      prefix,
      isLast,
      isRoot,
      `[${statusLabel(matched)}] ${op} (empty) | value=${formatTraceValue(record)}`,
    );
    return matched;
  }
  const childPrefix = childPrefixFor(prefix, isLast, isRoot);
  const childLines: string[] = [];
  let matched = !stopOn;
  for (let i = 0; i < children.length; i++) {
    const res = children[i].trace(record, childLines, childPrefix, i === children.length - 1, false);
    if (res === stopOn) {
      matched = stopOn;
      const rem = children.length - i - 1;
      if (rem > 0) {
        writeTreeLine(childLines, childPrefix, true, false, `[SKIP] ${rem} remaining branch(es) (short-circuited)`);
      }
      break;
    }
  }
  if (invert) {
    matched = !matched;
  }
  writeTreeLine(lines, prefix, isLast, isRoot, `[${statusLabel(matched)}] ${op} | value=${formatTraceValue(record)}`);
  for (const line of childLines) {
    lines.push(line);
  }
  return matched;
}

export function traceWrapped(
  record: unknown,
  lines: string[],
  prefix: string,
  isLast: boolean,
  isRoot: boolean,
  label: string,
  inner: MatcherNode,
  invert: boolean,
): boolean {
  const childPrefix = childPrefixFor(prefix, isLast, isRoot);
  const childLines: string[] = [];
  let matched = inner.trace(record, childLines, childPrefix, true, false);
  if (invert) {
    matched = !matched;
  }
  writeTreeLine(lines, prefix, isLast, isRoot, `[${statusLabel(matched)}] ${label} | value=${formatTraceValue(record)}`);
  for (const line of childLines) {
    lines.push(line);
  }
  return matched;
}

export function valueSnapshotFields(record: unknown): {
  valueText: string;
  value: unknown;
  exists: boolean;
} {
  if (record === MISSING || record === undefined) {
    return { valueText: "<missing>", value: undefined, exists: false };
  }
  return {
    valueText: formatTraceValue(record),
    value: snapshotTraceValue(record),
    exists: true,
  };
}

export function makeExplainNode(
  kind: ExplainNode["kind"],
  label: string,
  priority: number,
  children: ExplainNode[],
  meta?: NodeTreeMeta,
): ExplainNode {
  const node: ExplainNode = { kind, label, priority, children };
  if (meta?.order !== undefined) node.order = meta.order;
  if (meta?.operator !== undefined) node.operator = meta.operator;
  if (meta?.field !== undefined) node.field = meta.field;
  if (meta?.detail !== undefined) node.detail = meta.detail;
  return node;
}

export function makeTraceNode(
  kind: MatcherNodeKind,
  matched: boolean,
  label: string,
  priority: number,
  record: unknown,
  children: TraceNode[],
  meta?: NodeTreeMeta,
): TraceNode {
  const snap = valueSnapshotFields(record);
  const node: TraceNode = {
    kind,
    status: statusLabel(matched),
    label,
    priority,
    valueText: snap.valueText,
    exists: snap.exists,
    children,
  };
  if (snap.exists) node.value = snap.value;
  if (meta?.order !== undefined) node.order = meta.order;
  if (meta?.operator !== undefined) node.operator = meta.operator;
  if (meta?.field !== undefined) node.field = meta.field;
  if (meta?.detail !== undefined) node.detail = meta.detail;
  return node;
}

export function traceLeafTreeNode(
  node: MatcherNode,
  record: unknown,
  kind: ExplainNode["kind"],
  label: string,
  meta?: NodeTreeMeta,
): TraceNode {
  return makeTraceNode(kind, node.match(record), label, node.priority(), record, [], meta);
}

export function markTreeSkipped(explain: ExplainNode, detail = "short-circuited"): TraceNode {
  const out: TraceNode = {
    kind: explain.kind,
    status: "SKIP",
    label: explain.label,
    priority: explain.priority,
    detail,
    children: explain.children.map((c) => markTreeSkipped(c, detail)),
  };
  if (explain.order !== undefined) out.order = explain.order;
  if (explain.operator !== undefined) out.operator = explain.operator;
  if (explain.field !== undefined) out.field = explain.field;
  return out;
}

export function explainGroupTree(
  node: MatcherNode,
  kind: "and" | "or" | "nor",
  opName: "And" | "Or" | "Nor",
  operator: "$and" | "$or" | "$nor",
  children: ReadonlyArray<MatcherNode>,
  order?: number,
): ExplainNode {
  const isEmpty = children.length === 0;
  return makeExplainNode(
    kind,
    isEmpty ? `${opName} (empty)` : opName,
    node.priority(),
    children.map((c, i) => c.explainTree(i)),
    {
      order,
      operator,
      detail: isEmpty ? "empty" : undefined,
    },
  );
}

export function traceGroupTree(
  node: MatcherNode,
  record: unknown,
  kind: "and" | "or" | "nor",
  opName: "And" | "Or" | "Nor",
  operator: "$and" | "$or" | "$nor",
  children: ReadonlyArray<MatcherNode>,
  stopOn: boolean,
  order?: number,
  invert = false,
): TraceNode {
  if (children.length === 0) {
    return makeTraceNode(kind, invert ? stopOn : !stopOn, `${opName} (empty)`, node.priority(), record, [], {
      order,
      operator,
      detail: "empty",
    });
  }
  const childTrees: TraceNode[] = [];
  let matched = !stopOn;
  for (let i = 0; i < children.length; i++) {
    const childTrace = children[i].traceTree(record, i);
    childTrees.push(childTrace);
    if ((childTrace.status === "PASS") === stopOn) {
      matched = stopOn;
      for (let j = i + 1; j < children.length; j++) {
        childTrees.push(markTreeSkipped(children[j].explainTree(j)));
      }
      break;
    }
  }
  if (invert) {
    matched = !matched;
  }
  return makeTraceNode(kind, matched, opName, node.priority(), record, childTrees, {
    order,
    operator,
  });
}

export function traceWrappedTree(
  node: MatcherNode,
  record: unknown,
  kind: ExplainNode["kind"],
  label: string,
  inner: MatcherNode,
  invert: boolean,
  meta?: NodeTreeMeta,
): TraceNode {
  const innerTree = inner.traceTree(record);
  const innerPassed = innerTree.status === "PASS";
  const matched = invert ? !innerPassed : innerPassed;
  return makeTraceNode(kind, matched, label, node.priority(), record, [innerTree], meta);
}
