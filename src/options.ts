import {
  APPLY_OPTION,
  BUILTIN_OPERATORS,
  CompileConfig,
  CompileOption,
} from "./config.js";
import { MongoryInvalidOptionError } from "./errors.js";
import { Constructor, CustomOperator, TypeGuard } from "./types.js";
import { isConstructorTarget, isPlainObject } from "./utils/guards.js";

export type { CompileOption } from "./config.js";

export type ConverterSpec<T = any> =
  | readonly [Constructor<T & object> | TypeGuard<T>, (value: T) => unknown]
  | { readonly target: Constructor<T & object> | TypeGuard<T>; readonly convert: (value: T) => unknown };

export type FieldSpec<T = any> =
  | ((record: T) => unknown)
  | readonly [Constructor<T & object> | TypeGuard<T>, (record: T) => unknown]
  | { readonly target?: Constructor<T & object> | TypeGuard<T>; readonly get: (record: T) => unknown };

export type FieldResolverSpec<T = any> =
  | ((record: T, field: string) => unknown)
  | readonly [Constructor<T & object> | TypeGuard<T>, (record: T, field: string) => unknown]
  | { readonly target?: Constructor<T & object> | TypeGuard<T>; readonly resolve: (record: T, field: string) => unknown };

/**
 * Plain options object accepted directly by {@link mongory}, {@link compileMatcher},
 * {@link matchCondition}, and {@link withOptions}.
 */
export interface MatcherOptions {
  maxDepth?: number;
  maxNodes?: number;
  converters?: ReadonlyArray<ConverterSpec>;
  fields?: Readonly<Record<string, FieldSpec>>;
  fieldResolvers?: ReadonlyArray<FieldResolverSpec>;
  operators?: Readonly<Record<string, CustomOperator>>;
}

export type CompileOptionInput = CompileOption | MatcherOptions | null | undefined;

function makeOption(apply: (cfg: CompileConfig) => void): CompileOption {
  return { [APPLY_OPTION]: apply };
}

function toTypePredicate(target: unknown, optionName: string, cfg: CompileConfig): ((v: unknown) => boolean) | undefined {
  if (typeof target !== "function") {
    cfg.addError(`${optionName} target must be a class constructor or type-guard function`);
    return undefined;
  }
  if (target === Object) {
    cfg.addError(`${optionName} does not allow Object as a catch-all type`);
    return undefined;
  }
  if (isConstructorTarget(target)) {
    return (v: unknown) => v instanceof target;
  }
  return target as (v: unknown) => boolean;
}

/**
 * Bundles multiple compile options into a reusable preset, applying them from
 * left to right (later options override earlier duplicates). Null/undefined entries
 * are ignored.
 */
export function withOptions(...options: Array<CompileOptionInput>): CompileOption {
  const snapshot = options.slice();
  return makeOption((cfg) => {
    for (const opt of snapshot) {
      applySingleOption(cfg, opt);
    }
  });
}

/**
 * Overrides the default condition nesting depth limit (`64`).
 * A value `<= 0` disables the depth limit.
 */
export function withMaxDepth(depth: number): CompileOption {
  return makeOption((cfg) => {
    if (typeof depth !== "number" || !Number.isInteger(depth)) {
      cfg.addError(`withMaxDepth requires an integer, got ${String(depth)}`);
      return;
    }
    cfg.maxDepth = depth;
  });
}

/**
 * Overrides the default compiled AST node limit (`4096`).
 * A value `<= 0` disables the node limit.
 */
export function withMaxNodes(nodes: number): CompileOption {
  return makeOption((cfg) => {
    if (typeof nodes !== "number" || !Number.isInteger(nodes)) {
      cfg.addError(`withMaxNodes requires an integer, got ${String(nodes)}`);
      return;
    }
    cfg.maxNodes = nodes;
  });
}

/**
 * Registers a compile-scoped value converter for a class constructor or type guard.
 * Applied once at comparison points on records and during normalization on built-in
 * condition arguments (preserving raw arguments passed to custom operators).
 */
export function withConverter<T extends object>(
  ctor: Constructor<T>,
  convert: (value: T) => unknown,
): CompileOption;
export function withConverter<T>(
  guard: TypeGuard<T>,
  convert: (value: T) => unknown,
): CompileOption;
export function withConverter(
  target: Constructor | TypeGuard<unknown>,
  convert: (value: never) => unknown,
): CompileOption {
  return makeOption((cfg) => {
    const guard = toTypePredicate(target, "withConverter", cfg);
    if (!guard) {
      return;
    }
    if (typeof convert !== "function") {
      cfg.addError("withConverter converter must be a function");
      return;
    }
    cfg.converters.push({
      guard,
      convert: convert as (value: unknown) => unknown,
    });
  });
}

/**
 * Registers a custom field getter scoped to this compile call, optionally
 * restricted to records matching a class constructor or type guard.
 * Precedence: `withField` > `withFieldResolver` > own object property.
 */
export function withField<T = Record<string, unknown>>(
  name: string,
  getter: (record: T) => unknown,
): CompileOption;
export function withField<T extends object>(
  target: Constructor<T> | TypeGuard<T>,
  name: string,
  getter: (record: T) => unknown,
): CompileOption;
export function withField(
  arg1: string | Constructor | TypeGuard<unknown>,
  arg2: ((record: never) => unknown) | string,
  arg3?: (record: never) => unknown,
): CompileOption {
  return makeOption((cfg) => {
    let guard: ((v: unknown) => boolean) | undefined;
    let name: unknown;
    let getter: unknown;

    if (typeof arg1 === "string" && arg3 === undefined) {
      name = arg1;
      getter = arg2;
    } else {
      guard = toTypePredicate(arg1, "withField", cfg);
      if (!guard) {
        return;
      }
      name = arg2;
      getter = arg3;
    }

    if (typeof name !== "string" || name.length === 0) {
      cfg.addError("withField field name must be a non-empty string");
      return;
    }
    if (typeof getter !== "function") {
      cfg.addError(`withField(${JSON.stringify(name)}) getter must be a function`);
      return;
    }
    let list = cfg.fieldGetters.get(name);
    if (!list) {
      list = [];
      cfg.fieldGetters.set(name, list);
    }
    list.push({ guard, get: getter as (record: unknown) => unknown });
  });
}

/**
 * Registers a dynamic field resolver scoped to this compile call, optionally
 * restricted to records matching a class constructor or type guard.
 * Returning `undefined` falls through to earlier resolvers / own property lookup;
 * returning {@link MISSING} hides the field; any other value is used as the field value.
 */
export function withFieldResolver<T = Record<string, unknown>>(
  resolver: (record: T, field: string) => unknown,
): CompileOption;
export function withFieldResolver<T extends object>(
  target: Constructor<T> | TypeGuard<T>,
  resolver: (record: T, field: string) => unknown,
): CompileOption;
export function withFieldResolver(
  arg1: ((record: never, field: string) => unknown) | Constructor | TypeGuard<unknown>,
  arg2?: (record: never, field: string) => unknown,
): CompileOption {
  return makeOption((cfg) => {
    let guard: ((v: unknown) => boolean) | undefined;
    let resolver: unknown;

    if (arg2 === undefined) {
      resolver = arg1;
    } else {
      guard = toTypePredicate(arg1, "withFieldResolver", cfg);
      if (!guard) {
        return;
      }
      resolver = arg2;
    }

    if (typeof resolver !== "function") {
      cfg.addError("withFieldResolver resolver must be a function");
      return;
    }
    cfg.fieldResolvers.push({
      guard,
      resolve: resolver as (record: unknown, field: string) => unknown,
    });
  });
}

/**
 * Registers a custom `$`-prefixed operator scoped strictly to this compile call.
 * Cannot override built-in operators (`$eq`, `$regex`, etc.).
 */
export function withOperator(name: string, operator: CustomOperator): CompileOption {
  return makeOption((cfg) => {
    if (typeof name !== "string" || !name.startsWith("$") || name.length <= 1) {
      cfg.addError(`operator name ${JSON.stringify(name)} must start with "$"`);
      return;
    }
    if (BUILTIN_OPERATORS.has(name)) {
      cfg.addError(`cannot override built-in operator ${JSON.stringify(name)}`);
      return;
    }
    if (!operator || typeof operator.compile !== "function") {
      cfg.addError(`operator ${JSON.stringify(name)} has invalid compile function`);
      return;
    }
    cfg.customOperators.set(name, {
      compile: operator.compile,
      matchElements: Boolean(operator.matchElements),
      priority: operator.priority,
    });
  });
}

const ALLOWED_OPTION_KEYS = new Set([
  "maxDepth",
  "maxNodes",
  "converters",
  "fields",
  "fieldResolvers",
  "operators",
]);

function applyOptionsObject(cfg: CompileConfig, obj: Record<string, unknown>): void {
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_OPTION_KEYS.has(key)) {
      cfg.addError(`unknown option ${JSON.stringify(key)}`);
    }
  }
  if (obj.maxDepth !== undefined) {
    withMaxDepth(obj.maxDepth as number)[APPLY_OPTION](cfg);
  }
  if (obj.maxNodes !== undefined) {
    withMaxNodes(obj.maxNodes as number)[APPLY_OPTION](cfg);
  }
  if (obj.converters !== undefined) {
    if (!Array.isArray(obj.converters)) {
      cfg.addError("converters option must be an array");
    } else {
      for (const entry of obj.converters) {
        if (Array.isArray(entry) && entry.length === 2) {
          withConverter(entry[0] as Constructor, entry[1] as (v: object) => unknown)[APPLY_OPTION](cfg);
        } else if (isPlainObject(entry)) {
          withConverter(entry.target as Constructor, entry.convert as (v: object) => unknown)[APPLY_OPTION](cfg);
        } else {
          cfg.addError("converters entry must be [target, convert] or { target, convert }");
        }
      }
    }
  }
  if (obj.fields !== undefined) {
    if (!isPlainObject(obj.fields)) {
      cfg.addError("fields option must be a plain object");
    } else {
      for (const [name, spec] of Object.entries(obj.fields)) {
        if (typeof spec === "function") {
          withField(name, spec as (record: Record<string, unknown>) => unknown)[APPLY_OPTION](cfg);
        } else if (Array.isArray(spec) && spec.length === 2) {
          withField(spec[0] as Constructor, name, spec[1] as (record: object) => unknown)[APPLY_OPTION](cfg);
        } else if (isPlainObject(spec)) {
          if (spec.target !== undefined) {
            withField(spec.target as Constructor, name, spec.get as (record: object) => unknown)[APPLY_OPTION](cfg);
          } else {
            withField(name, spec.get as (record: Record<string, unknown>) => unknown)[APPLY_OPTION](cfg);
          }
        } else {
          cfg.addError(`fields[${JSON.stringify(name)}] must be a getter function, [target, getter], or { target?, get }`);
        }
      }
    }
  }
  if (obj.fieldResolvers !== undefined) {
    if (!Array.isArray(obj.fieldResolvers)) {
      cfg.addError("fieldResolvers option must be an array");
    } else {
      for (const entry of obj.fieldResolvers) {
        if (typeof entry === "function") {
          withFieldResolver(entry as (record: Record<string, unknown>, field: string) => unknown)[APPLY_OPTION](cfg);
        } else if (Array.isArray(entry) && entry.length === 2) {
          withFieldResolver(entry[0] as Constructor, entry[1] as (record: object, field: string) => unknown)[APPLY_OPTION](cfg);
        } else if (isPlainObject(entry)) {
          if (entry.target !== undefined) {
            withFieldResolver(entry.target as Constructor, entry.resolve as (record: object, field: string) => unknown)[APPLY_OPTION](cfg);
          } else {
            withFieldResolver(entry.resolve as (record: Record<string, unknown>, field: string) => unknown)[APPLY_OPTION](cfg);
          }
        } else {
          cfg.addError("fieldResolvers entry must be a resolver function, [target, resolver], or { target?, resolve }");
        }
      }
    }
  }
  if (obj.operators !== undefined) {
    if (!isPlainObject(obj.operators)) {
      cfg.addError("operators option must be a plain object");
    } else {
      for (const [name, op] of Object.entries(obj.operators)) {
        withOperator(name, op as CustomOperator)[APPLY_OPTION](cfg);
      }
    }
  }
}

function applySingleOption(cfg: CompileConfig, opt: unknown): void {
  if (opt === null || opt === undefined) {
    return;
  }
  if (typeof opt === "object" && typeof (opt as CompileOption)[APPLY_OPTION] === "function") {
    (opt as CompileOption)[APPLY_OPTION](cfg);
    return;
  }
  if (isPlainObject(opt)) {
    applyOptionsObject(cfg, opt);
    return;
  }
  cfg.addError("invalid compile option");
}

export function resolveCompileConfig(options: ReadonlyArray<CompileOptionInput>): CompileConfig {
  const cfg = new CompileConfig();
  for (const opt of options) {
    applySingleOption(cfg, opt);
  }
  if (cfg.optionErrors.length > 0) {
    throw new MongoryInvalidOptionError(`mongory: invalid option: ${cfg.optionErrors.join("; ")}`);
  }
  return cfg;
}
