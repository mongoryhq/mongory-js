# mongory-js API Guide

This guide covers the full public API of `mongory-js`: callable matchers, TypeScript generics, plain options objects and composable `with*` presets, custom extensions, structured `ExplainNode` / `TraceNode` debugging, combinators, and error handling.

## Entrypoints & Callable Matchers

`mongory(condition, ...options)` compiles a query once and returns a callable `Matcher<T>`. You can pass it directly to native `Array` methods or call methods on it:

```ts
import mongory, { compileMatcher, matchCondition, Matcher } from "mongory-js";

const isAdult = mongory({ age: { $gte: 18 } });

isAdult({ age: 21 });            // true
isAdult.match({ age: 21 });      // true
isAdult instanceof Matcher;      // true
users.filter(isAdult);           // callable directly
users.some(isAdult);
```

All `Matcher` methods (`match`, `filter`, `filterLimit`, `find`, `some`, `every`, `count`, `explain`, `trace`, `explainTree`, `traceTree`) are pre-bound on the instance, so passing `matcher.match` as a standalone callback also works.

For backwards compatibility or tree-shaking:
- `mongory.compile(condition, ...options)` and named `compileMatcher(condition, ...options)` are aliases for `mongory(condition, ...options)`.
- `mongory.match(condition, record, ...options)` / `matchCondition(...)` compile and test a single record in one call.

### Collection Helpers

| Method | Behavior |
|---|---|
| `matcher(record)` / `matcher.match(record)` | Returns `boolean` for a single record |
| `matcher.filter(records)` | Works on any `Iterable<T>` (arrays, generators, `Set`) and returns `T[]` |
| `matcher.filterLimit(records, limit)` | Stops iterating once `limit` matches are collected |
| `matcher.find(records)` | Returns the first matching `T` or `undefined` |
| `matcher.some(records)` | Returns `true` on the first match |
| `matcher.every(records)` | Returns `true` if all records match |
| `matcher.count(records)` | Counts matching records without allocating a result array |

### Optional Record Generics

Type parameter `T` defaults to `unknown` so dynamic JSON payloads from APIs or databases work without casting. Supplying `<T>` enables field-name autocompletion for typed records while still allowing dot paths and `$` operators:

```ts
interface Order {
  id: string;
  amount: number;
  tags: string[];
}

const largeOrder = mongory<Order>({
  amount: { $gte: 100 },
  tags: { $in: ["vip", "wholesale"] },
});

const matched: Order[] = orders.filter(largeOrder);
```

## Compile Options

Every option is scoped to a single `mongory(...)` call — there is no global mutable registry.

### Plain `MatcherOptions` Object (Recommended)

```ts
import mongory, { type MatcherOptions } from "mongory-js";

const options: MatcherOptions = {
  maxDepth: 32,          // default: 64 (0 = unlimited)
  maxNodes: 1024,        // default: 4096 (0 = unlimited)
  converters: [
    [Date, (d) => d.getTime()],
    [(v): v is CustomId => v instanceof CustomId, (id) => id.toString()],
  ],
  fields: {
    total: (order: Order) => order.unitPrice * order.qty,
  },
  fieldResolvers: [
    [
      CustomRecord,
      (rec, field) => (rec.has(field) ? rec.get(field) : mongory.MISSING),
    ],
  ],
  operators: {
    $divisibleBy: {
      matchElements: true,
      priority: 2,
      compile(divisor) {
        if (typeof divisor !== "number" || divisor === 0) {
          throw new Error("$divisibleBy requires a non-zero number");
        }
        return (val, exists) => exists && typeof val === "number" && val % divisor === 0;
      },
    },
  },
};

const m = mongory({ total: { $divisibleBy: 5 } }, options);
```

Multiple options objects and `with*` helpers can be passed in the same call; later entries override earlier ones for duplicate keys.

### Composable `with*` Helpers

The functional option builders remain available for reusable presets:

```ts
import {
  compileMatcher,
  withOptions,
  withMaxDepth,
  withMaxNodes,
  withConverter,
  withField,
  withFieldResolver,
  withOperator,
} from "mongory-js";

const domainPreset = withOptions(
  withMaxDepth(32),
  withMaxNodes(1024),
  withConverter(ObjectId, (id) => id.toHexString()),
);

const m = compileMatcher({ id: "65f1..." }, domainPreset);
```

### Extension Semantics

- **`converters`**: Applied symmetrically to both condition values and record values for built-in operators. Targets can be a class/constructor (including ES5 constructors) or a `(value) => boolean` type guard. Custom operators still receive the raw unconverted value.
- **`fields`**: Static per-field getter `(record) => value` (return `mongory.MISSING` to signal an absent field).
- **`fieldResolvers`**: Dynamic per-segment lookup `(record, segment) => value | MISSING`, falling back to normal property lookup when returning `MISSING`.
- **`operators`**: Names must start with `$` and cannot override any of the 18 built-in operators or `$options`. Set `matchElements: true` if implicit array matching should test each element individually (like `$gt`) instead of passing the whole array (like `$size`).

## Combinators & `mongory-js/op`

Use `mongoryAnd`, `mongoryOr`, `mongoryNor`, and `mongoryNot` (also on `mongory.and` / `mongory.or` / `mongory.nor` / `mongory.not`) to compose dynamic queries without mutating inputs, and `mongory-js/op` for typo-safe operator constants:

```ts
import mongory, { mongoryAnd, mongoryNor, mongoryNot, mongoryOr } from "mongory-js";
import { op } from "mongory-js/op";

const cond = mongoryAnd(
  { active: true },
  mongoryOr({ role: "admin" }, { score: { [op.gte]: 90 } }),
  mongoryNor({ status: "banned" }, { status: "bot" }),
  mongoryNot({ archived: true }),
);

const matcher = mongory(cond);
```

## Explain & Trace Schema

Sibling clauses inside `$and`, `$or`, and `$nor` are automatically cost-sorted so cheap comparisons short-circuit before expensive `$regex` or array scans.

```ts
const m = mongory({ name: { $regex: "^A" }, active: true });

m.explain();                   // human-readable plan text
const plan = m.explainTree();  // ExplainNode
const { matched, trace } = m.trace(record);
const { matched: ok, tree } = m.traceTree(record); // TraceNode
```

`ExplainNode` and `TraceNode` follow the cross-language [`mongory-spec` schema](https://github.com/mongoryhq/mongory-spec/blob/main/docs/explain-trace-schema.md) in `camelCase`:

```ts
interface ExplainNode {
  kind: MatcherNodeKind; // "and" | "or" | "nor" | "not" | "field" | "elemMatch" | "every" | "arrayRecord" | "operator" | "custom" | "literal"
  label: string;
  priority: number;
  order?: number;
  operator?: string;
  field?: string;
  detail?: string;
  children?: ExplainNode[];
}

interface TraceNode extends ExplainNode {
  status: "pass" | "fail" | "skip";
  index?: number;
  skippedCount?: number;
  valueText?: string;
  value?: unknown;
  exists?: boolean;
  children?: TraceNode[];
}
```

## Error Handling

All errors inherit from `MongoryError` and carry a `"mongory: ..."` prefix:

| Error Class | When It Is Thrown |
|---|---|
| `MongoryInvalidConditionError` | Unknown `$` operator, bad operator argument, invalid `$regex`/`$options`, circular condition |
| `MongoryLimitExceededError` | Subclass of `MongoryInvalidConditionError`; thrown when `maxDepth` or `maxNodes` is exceeded |
| `MongoryInvalidOptionError` | Invalid compile option (for example overriding a built-in `$` operator or malformed option value) |
