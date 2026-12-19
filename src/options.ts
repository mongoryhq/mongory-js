import { BUILTIN_OPERATORS, CompileConfig } from "./config.js";
import { MongoryInvalidOptionError } from "./errors.js";
import { Constructor, CustomOperator, TypeGuard } from "./types.js";
import { isConstructorTarget, isPlainObject } from "./utils/guards.js";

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
 * and {@link matchCondition}.
 */
export interface MatcherOptions {
  maxDepth?: number;
  maxNodes?: number;
  converters?: ReadonlyArray<ConverterSpec>;
  fields?: Readonly<Record<string, FieldSpec>>;
  fieldResolvers?: ReadonlyArray<FieldResolverSpec>;
  operators?: Readonly<Record<string, CustomOperator>>;
}

function toTypePredicate(
  target: unknown,
  optionName: string,
  cfg: CompileConfig,
): ((v: unknown) => boolean) | undefined {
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

function addConverter(cfg: CompileConfig, target: unknown, convert: unknown): void {
  const guard = toTypePredicate(target, "converters", cfg);
  if (!guard) {
    return;
  }
  if (typeof convert !== "function") {
    cfg.addError("converters convert must be a function");
    return;
  }
  cfg.converters.push({
    guard,
    convert: convert as (value: unknown) => unknown,
  });
}

function addField(
  cfg: CompileConfig,
  name: string,
  getter: unknown,
  target?: unknown,
): void {
  let guard: ((v: unknown) => boolean) | undefined;
  if (target !== undefined) {
    guard = toTypePredicate(target, "fields", cfg);
    if (!guard) {
      return;
    }
  }
  if (typeof name !== "string" || name.length === 0) {
    cfg.addError("fields name must be a non-empty string");
    return;
  }
  if (typeof getter !== "function") {
    cfg.addError(`fields[${JSON.stringify(name)}] getter must be a function`);
    return;
  }
  let list = cfg.fieldGetters.get(name);
  if (!list) {
    list = [];
    cfg.fieldGetters.set(name, list);
  }
  list.push({ guard, get: getter as (record: unknown) => unknown });
}

function addFieldResolver(cfg: CompileConfig, resolver: unknown, target?: unknown): void {
  let guard: ((v: unknown) => boolean) | undefined;
  if (target !== undefined) {
    guard = toTypePredicate(target, "fieldResolvers", cfg);
    if (!guard) {
      return;
    }
  }
  if (typeof resolver !== "function") {
    cfg.addError("fieldResolvers resolver must be a function");
    return;
  }
  cfg.fieldResolvers.push({
    guard,
    resolve: resolver as (record: unknown, field: string) => unknown,
  });
}

function addOperator(cfg: CompileConfig, name: string, operator: unknown): void {
  if (typeof name !== "string" || !name.startsWith("$") || name.length <= 1) {
    cfg.addError(`operator name ${JSON.stringify(name)} must start with "$"`);
    return;
  }
  if (BUILTIN_OPERATORS.has(name)) {
    cfg.addError(`cannot override built-in operator ${JSON.stringify(name)}`);
    return;
  }
  const op = operator as CustomOperator | null | undefined;
  if (!op || typeof op.compile !== "function") {
    cfg.addError(`operator ${JSON.stringify(name)} has invalid compile function`);
    return;
  }
  cfg.customOperators.set(name, {
    compile: op.compile,
    matchElements: Boolean(op.matchElements),
    priority: op.priority,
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
    if (typeof obj.maxDepth !== "number" || !Number.isInteger(obj.maxDepth)) {
      cfg.addError(`maxDepth requires an integer, got ${String(obj.maxDepth)}`);
    } else {
      cfg.maxDepth = obj.maxDepth;
    }
  }
  if (obj.maxNodes !== undefined) {
    if (typeof obj.maxNodes !== "number" || !Number.isInteger(obj.maxNodes)) {
      cfg.addError(`maxNodes requires an integer, got ${String(obj.maxNodes)}`);
    } else {
      cfg.maxNodes = obj.maxNodes;
    }
  }
  if (obj.converters !== undefined) {
    if (!Array.isArray(obj.converters)) {
      cfg.addError("converters option must be an array");
    } else {
      for (const entry of obj.converters) {
        if (Array.isArray(entry) && entry.length === 2) {
          addConverter(cfg, entry[0], entry[1]);
        } else if (isPlainObject(entry)) {
          addConverter(cfg, entry.target, entry.convert);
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
          addField(cfg, name, spec);
        } else if (Array.isArray(spec) && spec.length === 2) {
          addField(cfg, name, spec[1], spec[0]);
        } else if (isPlainObject(spec)) {
          addField(cfg, name, spec.get, spec.target);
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
          addFieldResolver(cfg, entry);
        } else if (Array.isArray(entry) && entry.length === 2) {
          addFieldResolver(cfg, entry[1], entry[0]);
        } else if (isPlainObject(entry)) {
          addFieldResolver(cfg, entry.resolve, entry.target);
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
        addOperator(cfg, name, op);
      }
    }
  }
}

export function resolveCompileConfig(options?: MatcherOptions | null): CompileConfig {
  const cfg = new CompileConfig();
  if (options !== null && options !== undefined) {
    if (isPlainObject(options)) {
      applyOptionsObject(cfg, options as Record<string, unknown>);
    } else {
      cfg.addError("invalid compile option");
    }
  }
  if (cfg.optionErrors.length > 0) {
    throw new MongoryInvalidOptionError(`mongory: invalid option: ${cfg.optionErrors.join("; ")}`);
  }
  return cfg;
}
