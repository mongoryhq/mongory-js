/**
 * Layer: config (shared compile & runtime extension configuration)
 *
 * Holds `CompileConfig` and its hook registries (converters, field getters,
 * field resolvers, custom operators) so both `src/compile/` and `src/match/`
 * can read configuration without depending on the public `with*` option DSL.
 */

import {
  CustomOperator,
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_NODES,
  MISSING,
} from "./types.js";

export const APPLY_OPTION = Symbol("mongory.applyOption");

export const BUILTIN_OPERATORS: ReadonlySet<string> = new Set([
  "$eq",
  "$ne",
  "$gt",
  "$gte",
  "$lt",
  "$lte",
  "$in",
  "$nin",
  "$exists",
  "$present",
  "$and",
  "$or",
  "$nor",
  "$not",
  "$elemMatch",
  "$every",
  "$size",
  "$regex",
  "$options",
]);

export interface ConverterEntry {
  guard: (value: unknown) => boolean;
  convert: (value: unknown) => unknown;
}

export interface FieldGetterEntry {
  guard?: (value: unknown) => boolean;
  get: (record: unknown) => unknown;
}

export interface FieldResolverEntry {
  guard?: (value: unknown) => boolean;
  resolve: (record: unknown, field: string) => unknown;
}

/**
 * Opaque option object passed to `compile` or `match`.
 */
export interface CompileOption {
  readonly [APPLY_OPTION]: (cfg: CompileConfig) => void;
}

export class CompileConfig {
  maxDepth = DEFAULT_MAX_DEPTH;
  maxNodes = DEFAULT_MAX_NODES;
  readonly optionErrors: string[] = [];
  readonly converters: ConverterEntry[] = [];
  readonly fieldGetters = new Map<string, FieldGetterEntry[]>();
  readonly fieldResolvers: FieldResolverEntry[] = [];
  readonly customOperators = new Map<string, CustomOperator>();

  addError(msg: string): void {
    this.optionErrors.push(msg);
  }

  hasExtensions(): boolean {
    return (
      this.converters.length > 0 ||
      this.fieldGetters.size > 0 ||
      this.fieldResolvers.length > 0 ||
      this.customOperators.size > 0
    );
  }

  hasConverters(): boolean {
    return this.converters.length > 0;
  }

  hasFieldHooks(): boolean {
    return this.fieldGetters.size > 0 || this.fieldResolvers.length > 0;
  }

  applyConverter(value: unknown): unknown {
    if (value === MISSING || value === null || value === undefined || this.converters.length === 0) {
      return value;
    }
    // Iterate newest-first so later options win on overlapping guards.
    for (let i = this.converters.length - 1; i >= 0; i--) {
      const entry = this.converters[i];
      if (entry.guard(value)) {
        return entry.convert(value);
      }
    }
    return value;
  }

  resolveCustomField(record: object, field: string): { handled: boolean; value: unknown } {
    const getters = this.fieldGetters.get(field);
    if (getters) {
      for (let i = getters.length - 1; i >= 0; i--) {
        const g = getters[i];
        if (!g.guard || g.guard(record)) {
          const v = g.get(record);
          return { handled: true, value: v === undefined ? MISSING : v };
        }
      }
    }
    for (let i = this.fieldResolvers.length - 1; i >= 0; i--) {
      const r = this.fieldResolvers[i];
      if (!r.guard || r.guard(record)) {
        const res = r.resolve(record, field);
        if (res !== undefined) {
          return { handled: true, value: res };
        }
      }
    }
    return { handled: false, value: MISSING };
  }
}
