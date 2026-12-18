# Changelog

## 0.4.0 (2026-12-18)

### Added

- **Callable `mongory(condition, options?)`** entry point, plain `MatcherOptions` object (`maxDepth`, `maxNodes`, `converters`, `fields`, `fieldResolvers`, `operators`), and optional `Matcher<T>` generics for passing matchers straight into `array.filter(...)`.
- **`mongoryNor` and `mongoryNot` combinators** alongside `mongoryAnd` / `mongoryOr`.
- Full API guide in `docs/guide.md` and refreshed README examples.

### Changed

- **Unified `explainTree()` / `traceTree()` schema**: lowercase trace node status (`"pass" | "fail" | "skip"`) aligned with `mongory-spec`.
- Internal modular refactor separating `src/compile/`, `src/match/`, `src/config/`, and `src/utils/`.

### Fixed

- Protect built-in `$nor` from custom operator override and scope array container converter bypass.

## 0.3.0 (2026-12-04)

### Added

- **`$nor` operator** and the `op.nor` constant. Matches when none of the sub-conditions match, and `$nor: []` returns `true`. Works at top level and field level, with `explainTree` / `traceTree` support.

### Changed

- **`null` means explicit null or a missing key (`mongory-spec v0.5.0`)**: `$eq: null` and a `null` item in `$in` now match a missing key, like literal `null`. `$ne: null` and `$nin` with `null` exclude missing keys and, on a path through an array, fail when any element lacks the key. Null conditions apply registered converters.
- **Missing parents**: a nested field whose parent is missing or not an object now counts as missing for every operator (before, only `$exists: false` and literal `null` did). For example `{"a.b": {"$ne": 7}}` matches `{}` and `{"a": 1}`.
- `explainTree` / `traceTree` show a `Not` node wrapping the field for lifted `$ne: null` / `$nin` with `null`.
- **Operator priority weights** are aligned with mongory-core and mongory-go: `$eq` 1, `$ne` / `$exists` / comparisons 2, `$size` = 1 + inner / 2, `$elemMatch` / `$every` = 8 + 2 × inner. Results do not change, but `explain` / `traceTree` ordering may.

### Fixed

- **Empty `$elemMatch` on array fields**: `{ tags: { $elemMatch: {} } }` matched `{ tags: [] }`. An explicit `$elemMatch` now always needs an element, even when its condition is empty, as the top-level form already did.
- Null negation, converter, array, and field-hook edge cases.

### Internal

- Node built-in coverage gate (95% lines / 90% branches), plus `diff-cover` on new code.
- TypeDoc API docs deploy on `v*` tags. README gains a Security & Untrusted Input section.
- Conformance pinned to `mongory-spec v0.5.0`.

## 0.2.0 (2026-11-23)

### Added

- **`mongory-js/op` subpath export**: Added frozen `op` operator constants (`op.eq`, `op.ne`, `op.gt`, `op.gte`, `op.lt`, `op.lte`, `op.in`, `op.nin`, `op.exists`, `op.present`, `op.and`, `op.or`, `op.not`, `op.elemMatch`, `op.every`, `op.size`, `op.regex`, `op.options`) for typo-safe query construction.
- **Fuzz testing & Benchmarks**: Added deterministic randomized fuzz tests (`fuzz.test.mjs`) with CI smoke gate, `docs/performance.md`, and pre-compiled throughput benchmarks comparing against plain JS, `sift`, and `mingo`.
- **Conformance**: Pinned `mongory-spec v0.2.1` conformance fixtures.

## 0.1.1 (2026-11-18)

### Fixed

- Include lazily built `arrayRecord` matcher priority across all enclosing ancestors (`FieldNode`, composite nodes, `$not`, `$elemMatch`, `$every`, `$size`) and structured AST (`explainTree` / `traceTree`).
- Dynamically re-sort enclosing `AllOfNode` and `AnyOfNode` child matchers via copy-on-write snapshot replacement when lazy `arrayRecord` construction increases priority, so subsequent evaluations short-circuit on cheaper branches first.

## 0.1.0 (2026-11-18)

### Added

- Zero-dependency pure TypeScript Mongory query compiler and evaluator targeting ES2022 runtimes (browsers, Node.js >= 20, Bun, Deno, Edge) with dual ESM/CJS builds and TypeScript declarations.
- Full `mongory-spec v0.2.0` conformance across all 17 operators (`$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin`, `$exists`, `$present`, `$and`, `$or`, `$not`, `$elemMatch`, `$every`, `$size`, `$regex` + `$options`).
- Hybrid collision-free API: `mongory` namespace (plus `default` export) alongside tree-shakable named exports (`compileMatcher`, `matchCondition`, `mongoryAnd`, `mongoryOr`, `Matcher`, `MISSING`, error classes, and compile-scoped options).
- Compile-scoped extensibility (`withOptions`, `withConverter`, `withField`, `withFieldResolver`, `withOperator`, `withMaxDepth`, `withMaxNodes`) with no global singleton state.
- Human-readable debugging (`Matcher.explain()`, `Matcher.trace(record)`) and structured JSON-serializable AST/evaluation trees (`Matcher.explainTree()`, `Matcher.traceTree(record)`) for UI and devtools integration.
- Security and performance hardening: cyclic condition rejection, `maxDepth` (`64`) / `maxNodes` (`4096`) limits, `__proto__` guard, bucketed O(1) `$in`/`$nin` `Set` lookup (`>= 16` elements), and monomorphic hot-path scalar/order specialization.
