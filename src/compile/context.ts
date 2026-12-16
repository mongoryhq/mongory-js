/**
 * Layer: compile (compilation context & limit tracking)
 *
 * Tracks recursion depth, node budget, field-path nesting, and operator
 * builder hooks during query compilation. Never used during hot-path matching.
 */

import { CompileConfig } from "../config.js";
import { MongoryInvalidConditionError, MongoryLimitExceededError } from "../errors.js";
import { MatcherNode } from "../match/node.js";
import { Condition } from "../types.js";

export type OperatorBuilder = (ctx: CompileContext, condition: unknown) => MatcherNode;

export interface TreeBuilderHooks {
  buildHashCondition(ctx: CompileContext, condition: Condition): MatcherNode;
  buildLiteral(ctx: CompileContext, condition: unknown): MatcherNode;
}

export class CompileContext {
  readonly cfg: CompileConfig;
  readonly hooks: TreeBuilderHooks;
  readonly builders: ReadonlyMap<string, OperatorBuilder>;
  readonly enforceLimits: boolean;
  depth = 0;
  nodes = 0;
  fieldDepth = 0;

  constructor(
    cfg: CompileConfig,
    hooks: TreeBuilderHooks,
    builders: ReadonlyMap<string, OperatorBuilder>,
    enforceLimits = true,
  ) {
    this.cfg = cfg;
    this.hooks = hooks;
    this.builders = builders;
    this.enforceLimits = enforceLimits;
  }

  withoutLimits(): CompileContext | undefined {
    if (!this.cfg.hasExtensions()) {
      return undefined;
    }
    return new CompileContext(this.cfg, this.hooks, this.builders, false);
  }

  hasConverters(): boolean {
    return this.cfg.hasConverters();
  }

  addNode(): void {
    if (!this.enforceLimits || this.cfg.maxNodes <= 0) {
      return;
    }
    if (this.nodes >= this.cfg.maxNodes) {
      throw new MongoryLimitExceededError(
        `mongory: invalid condition: matcher node count exceeds max nodes ${this.cfg.maxNodes}`,
      );
    }
    this.nodes++;
  }

  addNodeMatcher<T extends MatcherNode>(node: T): T {
    this.addNode();
    return node;
  }

  enter(): number {
    const prev = this.depth;
    this.depth++;
    if (this.enforceLimits && this.cfg.maxDepth > 0 && this.depth > this.cfg.maxDepth) {
      throw new MongoryLimitExceededError(
        `mongory: invalid condition: condition depth ${this.depth} exceeds max depth ${this.cfg.maxDepth}`,
      );
    }
    return prev;
  }

  leave(prev: number): void {
    this.depth = prev;
  }

  inField(): boolean {
    return this.fieldDepth > 0;
  }

  enterField(): void {
    this.fieldDepth++;
  }

  leaveField(): void {
    if (this.fieldDepth > 0) {
      this.fieldDepth--;
    }
  }

  resetField(): number {
    const saved = this.fieldDepth;
    this.fieldDepth = 0;
    return saved;
  }

  restoreField(saved: number): void {
    this.fieldDepth = saved;
  }
}

export function invalidCondition(message: string): MongoryInvalidConditionError {
  return new MongoryInvalidConditionError(`mongory: invalid condition: ${message}`);
}
