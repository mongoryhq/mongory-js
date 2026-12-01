import assert from "node:assert/strict";
import test from "node:test";
import * as rootModule from "../src/index.js";
import defaultMongory, {
  Matcher,
  MongoryInvalidConditionError,
  compileMatcher,
  matchCondition,
  mongory,
  withConverter,
  withField,
  withFieldResolver,
} from "../src/index.js";

test("public exports avoid generic bare names while supporting namespace and named entrypoints", () => {
  assert.equal(defaultMongory, mongory);
  assert.equal(typeof mongory.compile, "function");
  assert.equal(typeof mongory.match, "function");
  assert.equal(typeof mongory.and, "function");
  assert.equal(typeof mongory.or, "function");
  assert.equal(typeof mongory.filterLimit, "function");

  for (const commonName of ["and", "or", "compile", "match", "filter", "filterLimit", "find", "any", "count"]) {
    assert.equal(Object.hasOwn(rootModule, commonName), false, `unexpected bare export ${commonName}`);
  }
});

test("top-level empty conditions match everything and non-documents fail", () => {
  for (const empty of [undefined, null, {}]) {
    const m = compileMatcher(empty);
    assert.ok(m instanceof Matcher);
    assert.equal(m.match({ name: "Ann" }), true);
    assert.equal(m.match(null), true);
    assert.equal(m.match(undefined), true);
    assert.equal(m.match(42), true);
    assert.equal(m.match([]), true);
  }

  for (const invalid of [42, "str", true, [], new Date(), /abc/, () => {}]) {
    assert.throws(
      () => compileMatcher(invalid as unknown as Record<string, unknown>),
      MongoryInvalidConditionError,
    );
  }
});

test("matcher unbound methods, namespace helpers, and collection helpers", () => {
  const users = [
    { name: "Ann", age: 30 },
    { name: "Bob", age: 15 },
    { name: "Cid", age: 25 },
    { name: "Dan", age: 40 },
  ];
  const m = mongory.compile({ age: { $gte: 18 } });

  assert.deepEqual(users.filter(m.match), [
    { name: "Ann", age: 30 },
    { name: "Cid", age: 25 },
    { name: "Dan", age: 40 },
  ]);
  assert.equal(users.some(m.match), true);

  assert.deepEqual(mongory.filter(users, m), [users[0], users[2], users[3]]);
  assert.deepEqual(m.filter(new Set(users)), [users[0], users[2], users[3]]);
  assert.deepEqual(m.filterLimit(new Set(users), 2), [users[0], users[2]]);
  assert.deepEqual(m.find(new Set(users)), users[0]);
  assert.equal(m.any(new Set(users)), true);
  assert.equal(m.any(new Set([{ age: 10 }])), false);
  assert.equal(m.count(new Set(users)), 3);
  assert.deepEqual(mongory.filterLimit(users, m, 2), [users[0], users[2]]);
  assert.deepEqual(m.filterLimit(users, 0), []);
  assert.deepEqual(m.filterLimit(users, NaN), []);
  assert.deepEqual(m.filterLimit(users, -1), [users[0], users[2], users[3]]);
  assert.deepEqual(m.filterLimit(users, Infinity), [users[0], users[2], users[3]]);
  assert.deepEqual(mongory.find(users, m), users[0]);
  assert.equal(m.find([]), undefined);
  assert.equal(mongory.any(users, m), true);
  assert.equal(m.any([{ age: 10 }]), false);
  assert.equal(mongory.count(users, m), 3);
  assert.equal(m.count(users), 3);
  assert.equal(matchCondition({ age: { $lt: 18 } }, users[1]), true);
  assert.equal(mongory.match({ age: { $lt: 18 } }, users[1]), true);
});

test("numeric precision: bigint, -0, NaN, Infinity", () => {
  // 2^53 = 9007199254740992 vs 2^53 + 1 = 9007199254740993n
  assert.equal(matchCondition({ id: 9007199254740992 }, { id: 9007199254740993n }), false);
  assert.equal(matchCondition({ id: { $gt: 9007199254740992 } }, { id: 9007199254740993n }), true);
  assert.equal(matchCondition({ id: { $lt: 9007199254740993n } }, { id: 9007199254740992 }), true);
  assert.equal(matchCondition({ id: 9007199254740993n }, { id: 9007199254740993n }), true);
  assert.equal(matchCondition({ n: 42n }, { n: 42 }), true);
  assert.equal(matchCondition({ n: 42 }, { n: 42n }), true);
  assert.equal(matchCondition({ n: { $gt: 10 } }, { n: 20n }), true);
  assert.equal(matchCondition({ n: { $gte: 20 } }, { n: 20n }), true);
  assert.equal(matchCondition({ n: { $lt: 10 } }, { n: 5n }), true);
  assert.equal(matchCondition({ n: { $lte: 10 } }, { n: 10n }), true);
  assert.equal(matchCondition({ n: { $gt: -3.5 } }, { n: -3n }), true);
  assert.equal(matchCondition({ n: { $lt: 3.5 } }, { n: 3n }), true);
  assert.equal(matchCondition({ n: { $gt: Infinity } }, { n: 10n ** 100n }), false);
  assert.equal(matchCondition({ n: { $lt: Infinity } }, { n: 10n ** 100n }), true);

  // -0 vs 0
  assert.equal(matchCondition({ n: 0 }, { n: -0 }), true);
  assert.equal(matchCondition({ n: -0 }, { n: 0 }), true);

  // NaN matches nothing for $eq/$gt/$gte/$lt/$lte/$in, matches $ne/$nin
  assert.equal(matchCondition({ n: NaN }, { n: NaN }), false);
  assert.equal(matchCondition({ n: { $ne: NaN } }, { n: NaN }), true);
  assert.equal(matchCondition({ n: { $gt: 0 } }, { n: NaN }), false);
  assert.equal(matchCondition({ n: { $lt: 0 } }, { n: NaN }), false);
  assert.equal(matchCondition({ n: { $in: [NaN, 1] } }, { n: NaN }), false);
  assert.equal(matchCondition({ n: { $nin: [NaN, 1] } }, { n: NaN }), true);
});

test("Date and Uint8Array comparisons", () => {
  const t1 = new Date("2026-01-01T00:00:00Z");
  const t2 = new Date("2026-01-02T00:00:00Z");
  const m = compileMatcher({ at: { $gte: t1, $lt: t2 } });
  const mRange = compileMatcher({ at: { $gt: t1, $lte: t2 } });
  assert.equal(m.match({ at: new Date("2026-01-01T12:00:00Z") }), true);
  assert.equal(mRange.match({ at: new Date(t2.getTime()) }), true);
  assert.equal(mRange.match({ at: new Date(t1.getTime()) }), false);
  assert.equal(mRange.match({ at: "not-a-date" }), false);
  assert.equal(matchCondition({ s: { $gte: "b", $lte: "d" } }, { s: "c" }), true);
  assert.equal(matchCondition({ s: { $gt: "a" } }, { s: 123 }), false);
  assert.equal(m.match({ at: new Date(t2.getTime()) }), false);
  assert.equal(m.match({ at: new Date(NaN) }), false);
  assert.equal(matchCondition({ "at.getTime": { $exists: true } }, { at: t1 }), false);
  assert.equal(matchCondition({ at: { $present: true } }, { at: t1 }), true);

  // Uint8Array is binary scalar, NOT list
  const id = new Uint8Array([1, 2, 3]);
  assert.equal(matchCondition({ id: new Uint8Array([1, 2, 3]) }, { id }), true);
  assert.equal(matchCondition({ id: new Uint8Array([1, 2, 4]) }, { id }), false);
  assert.equal(matchCondition({ id: 1 }, { id }), false);
  assert.equal(matchCondition({ "id.0": 1 }, { id }), false);
  assert.equal(matchCondition({ id: { $size: 3 } }, { id }), false);
});

test("RegExp statelessness, flag validation, and syntax errors", () => {
  // Stateful /g and /y must be stripped so repeated matches stay pure
  const globalRe = /foo/g;
  const stickyRe = /foo/y;
  const m1 = compileMatcher({ name: globalRe });
  const m2 = compileMatcher({ name: { $regex: stickyRe } });
  for (let i = 0; i < 5; i++) {
    assert.equal(m1.match({ name: "x foo" }), true);
    assert.equal(m2.match({ name: "bar foo" }), true);
  }
  assert.equal(globalRe.lastIndex, 0);

  // Repeated flags deduplicated cleanly
  assert.equal(matchCondition({ name: { $regex: "^ann$", $options: "ii" } }, { name: "ANN" }), true);
  assert.equal(matchCondition({ name: { $regex: "a.b", $options: "smi" } }, { name: "X\nA\nB" }), true);

  // RegExp + non-empty $options fails; invalid regex syntax fails
  assert.throws(
    () => compileMatcher({ name: { $regex: /foo/, $options: "i" } }),
    MongoryInvalidConditionError,
  );
  assert.throws(
    () => compileMatcher({ name: { $regex: "[" } }),
    MongoryInvalidConditionError,
  );
});

test("B5 dotted-key leaf collisions, escaped dots, and __proto__ safety", () => {
  // Colliding leaf branches do not overwrite each other
  const m = compileMatcher({ a: 1, "a.b": 2 });
  assert.equal(m.match({ a: 1 }), false);
  assert.equal(m.match({ a: { b: 2 } }), false);

  const rangeAndEq = compileMatcher({ "a.$gt": 1, a: 5 });
  assert.equal(rangeAndEq.match({ a: 5 }), true);
  assert.equal(rangeAndEq.match({ a: 0 }), false);

  // Same-key escaped dot vs dotted path
  const escaped = compileMatcher({ "a\\.b.c": 10 });
  assert.equal(escaped.match({ "a.b": { c: 10 } }), true);
  assert.equal(escaped.match({ a: { b: { c: 10 } } }), false);

  // Prototype pollution and Object.prototype keys must be blocked on records and conditions
  const plainRec = { name: "Ann" };
  assert.equal(matchCondition({ toString: { $exists: true } }, plainRec), false);
  assert.equal(matchCondition({ constructor: { $exists: true } }, plainRec), false);

  const protoCond = JSON.parse('{"__proto__.polluted": true}');
  const protoMatcher = compileMatcher(protoCond);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(protoMatcher.match(plainRec), false);
  assert.equal(protoMatcher.match(JSON.parse('{"__proto__": {"polluted": true}}')), true);
});

test("undefined own properties and class instance records", () => {
  class User {
    constructor(
      public readonly name: string,
      public readonly age?: number,
    ) {}
  }
  const ann = new User("Ann", 30);
  const bob = new User("Bob", undefined);

  assert.equal(matchCondition({ name: "Ann", age: { $gte: 18 } }, ann), true);
  assert.equal(matchCondition({ age: { $exists: false } }, bob), true);
  assert.equal(matchCondition({ age: { $exists: true } }, bob), false);
  assert.equal(matchCondition({ age: null }, bob), true);
  assert.equal(matchCondition({ age: { $eq: null } }, bob), true);
  assert.equal(matchCondition({ age: { $eq: null } }, { age: null }), true);
});

test("compile snapshots input conditions against caller mutation", () => {
  const tags = ["go", "ts"];
  const cond: Record<string, unknown> = { tags: { $in: tags } };
  const m = compileMatcher(cond);
  tags.push("evil");
  cond.tags = "evil";
  assert.equal(m.match({ tags: "ts" }), true);
  assert.equal(m.match({ tags: "evil" }), false);
});

test("field-level empty $elemMatch still needs an element", () => {
  const m = compileMatcher({ tags: { $elemMatch: {} } });
  assert.equal(m.match({ tags: [] }), false);
  assert.equal(m.match({ tags: [1] }), true);
  assert.equal(m.match({ tags: [{}] }), true);
  assert.equal(m.match({}), false);
});

test("null conditions match explicit null and missing; null negations apply to the whole path", () => {
  // $eq: null and a null $in item behave like literal null
  for (const cond of [{ a: null }, { a: { $eq: null } }, { a: { $in: [null, 7] } }]) {
    assert.equal(matchCondition(cond, {}), true, JSON.stringify(cond));
    assert.equal(matchCondition(cond, { a: null }), true, JSON.stringify(cond));
    assert.equal(matchCondition(cond, { a: [1, null] }), true, JSON.stringify(cond));
    assert.equal(matchCondition(cond, { a: 1 }), false, JSON.stringify(cond));
  }

  // Nested $ne: null and $nin with null are NOT of the positive form over the path
  const ne = compileMatcher({ "a.b": { $ne: null } });
  for (const rec of [{}, { a: 1 }, { a: [{ b: 1 }, {}] }, { a: { b: [1, null] } }]) {
    assert.equal(ne.match(rec), false, JSON.stringify(rec));
  }
  assert.equal(ne.match({ a: { b: 2 } }), true);
  assert.equal(ne.match({ a: [{ b: 1 }] }), true);
  const nin = compileMatcher({ a: { b: { $nin: [1, null] } } });
  assert.equal(nin.match({ a: [{ b: 2 }, {}] }), false);
  assert.equal(nin.match({ a: [{ b: 2 }] }), true);
  assert.equal(nin.match({ a: 1 }), false);

  // Positive parts and non-null negations stay on the field next to the lifted negation
  const mixed = compileMatcher({ a: { b: { $gt: 1, $ne: null }, c: { $ne: 5 } } });
  assert.equal(mixed.match({ a: { b: 3, c: 4 } }), true);
  assert.equal(mixed.match({ a: { b: 3, c: 5 } }), false);
  assert.equal(mixed.match({ a: [{ b: 3, c: 4 }, { c: 4 }] }), false);
  const twoNegs = compileMatcher({ a: { $ne: null, $nin: [null, 2] } });
  assert.equal(twoNegs.explainTree().kind, "and");
  assert.equal(twoNegs.match({ a: 3 }), true);
  assert.equal(twoNegs.match({ a: 2 }), false);

  // The lifted negation never matches a record that cannot hold fields
  for (const rec of [null, 1, "x", new Date(0)]) {
    assert.equal(ne.match(rec), false, String(rec));
    assert.equal(ne.trace(rec).matched, false, String(rec));
    assert.equal(ne.traceTree(rec).matched, false, String(rec));
  }
  const elem = compileMatcher({ a: { $elemMatch: { b: { $ne: null } } } });
  assert.equal(elem.match({ a: [1, 2] }), false);
  assert.equal(elem.match({ a: [1, { b: 0 }] }), true);

  // Nested fields pass MISSING down to any condition
  assert.equal(matchCondition({ "a.b": { $ne: 5 } }, { a: 1 }), true);
  assert.equal(matchCondition({ "a.b": { $present: false } }, { a: 1 }), true);
});

test("$ne: null outside a field path negates the null condition", () => {
  assert.equal(matchCondition({ a: { $not: { $ne: null } } }, {}), true);
  assert.equal(matchCondition({ a: { $not: { $ne: null } } }, { a: 1 }), false);
  assert.equal(matchCondition({ a: { $elemMatch: { $ne: null } } }, { a: [null, 1] }), true);
  assert.equal(matchCondition({ a: { $elemMatch: { $ne: null } } }, { a: [null] }), false);
});

test("null and negation edge regressions across splitNegations, arrays, converters, and field hooks", () => {
  // Bug #2: sibling undefined under splitNegations is preserved, not dropped
  const withUndefSibling = compileMatcher({ a: { b: { $ne: null }, c: undefined } });
  assert.equal(withUndefSibling.match({ a: { b: 1, c: 2 } }), false);
  assert.equal(withUndefSibling.match({ a: { b: 1, c: null } }), true);
  assert.equal(withUndefSibling.match({ a: { b: 1 } }), true);

  // Bug #3: NullNode scans arrays when reached via composite operators ($or / $and)
  const orNull = compileMatcher({ a: { $or: [{ $eq: null }, { $gt: 5 }] } });
  assert.equal(orNull.match({ a: [null, 0] }), true);
  assert.equal(orNull.match({ a: [1, 2] }), false);
  const andNeNull = compileMatcher({ a: { $and: [{ $ne: null }, { $size: 2 }] } });
  assert.equal(andNeNull.match({ a: [1, null] }), false);
  assert.equal(andNeNull.match({ a: [1, 2] }), true);

  // Bug #3: NullConvNode applies converters to scalars and array elements
  class Box {
    constructor(public readonly value: unknown) {}
  }
  const boxOpt = withConverter(Box, (b) => b.value);
  const convEqNull = compileMatcher({ a: { $eq: null } }, boxOpt);
  assert.equal(convEqNull.match({ a: new Box(null) }), true);
  assert.equal(convEqNull.match({ a: [1, new Box(null)] }), true);
  assert.equal(convEqNull.match({ a: [1, new Box(2)] }), false);
  assert.equal(convEqNull.match({ a: new Box(2) }), false);
  assert.equal(convEqNull.trace({ a: [1, new Box(null)] }).matched, true);
  assert.equal(convEqNull.traceTree({ a: [1, new Box(null)] }).matched, true);
  const convNeNull = compileMatcher({ a: { $ne: null } }, boxOpt);
  assert.equal(convNeNull.match({ a: [1, new Box(null)] }), false);
  assert.equal(convNeNull.match({ a: [1, new Box(2)] }), true);

  // Bug #5: withField / withFieldResolver only treat unhandled non-plain objects as non-documents
  class Holder {
    constructor(public readonly x: number | null) {}
  }
  const hookNe = compileMatcher(
    { a: { $ne: null } },
    withField(Holder, "a", (h) => h.x),
    withFieldResolver(Map, (m, k) => m.get(k)),
  );
  for (const nonDoc of [new Date(0), /abc/, new Set([1]), new Uint8Array([1]), new Map([["other", 1]])]) {
    assert.equal(hookNe.match(nonDoc), false, String(nonDoc));
    assert.equal(hookNe.trace(nonDoc).matched, false, String(nonDoc));
    assert.equal(hookNe.traceTree(nonDoc).matched, false, String(nonDoc));
  }
  assert.equal(hookNe.match(new Holder(1)), true);
  assert.equal(hookNe.match(new Holder(null)), false);
  assert.equal(hookNe.match(new Map([["a", 1]])), true);
  assert.equal(hookNe.match(new Map([["a", null]])), false);

  // Bug #8 & #11: top-level array records with undefined condition or extensions
  assert.equal(compileMatcher({ a: undefined }).match({ a: [1, null] }), true);
  assert.equal(compileMatcher({ "a.b": { $ne: undefined } }).match({ a: 1 }), false);
  const extArr = compileMatcher({ tags: { a: { b: { $ne: null } } } }, boxOpt);
  assert.equal(extArr.match({ tags: [{ a: { b: new Box(1) } }] }), true);
  assert.equal(extArr.match({ tags: [{ a: { b: new Box(null) } }] }), false);
});
