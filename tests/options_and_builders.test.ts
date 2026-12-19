import assert from "node:assert/strict";
import test from "node:test";
import {
  MISSING,
  MatcherOptions,
  MongoryInvalidConditionError,
  MongoryInvalidOptionError,
  mongoryAnd as and,
  compileMatcher as compile,
  mongory,
  mongoryNor as nor,
  mongoryNot as not,
  mongoryOr as or,
} from "../src/index.js";

class Money {
  constructor(
    public readonly currency: string,
    public readonly amount: number,
  ) {}
}

class ObjectId {
  constructor(private readonly hex: string) {}
  toHexString(): string {
    return this.hex;
  }
}

interface CustomBox {
  readonly kind: "box";
  readonly inner: unknown;
}

const isBox = (v: unknown): v is CustomBox =>
  typeof v === "object" && v !== null && (v as CustomBox).kind === "box";

test("MatcherOptions preset composition, override precedence, and option errors", () => {
  const base: MatcherOptions = {
    converters: [[ObjectId, (id: ObjectId) => id.toHexString()]],
    fields: {
      fullName: (u: { first: string; last: string }) => `${u.first} ${u.last}`,
    },
  };
  // Later converter in array overrides earlier converter for the same type
  const overridden: MatcherOptions = {
    ...base,
    converters: [
      ...(base.converters ?? []),
      [ObjectId, (id: ObjectId) => id.toHexString().toUpperCase()],
    ],
  };

  assert.equal(compile({}, null).match({}), true);
  assert.equal(compile({}, undefined).match({}), true);

  const m = compile({ id: "ABC", fullName: "Ann Lee" }, overridden);
  assert.equal(m.match({ id: new ObjectId("abc"), first: "Ann", last: "Lee" }), true);

  // Invalid options produce MongoryInvalidOptionError (not MongoryInvalidConditionError)
  for (const badOpt of [
    "not-an-object" as unknown as MatcherOptions,
    { converters: [[Object as never, () => 1]] },
    { converters: [["nope" as never, () => 1]] },
    { converters: [[ObjectId, "not-fn" as never]] },
    { fields: { "": () => 1 } },
    { fields: { badGetter: "not-fn" as never } },
    { fields: { badTarget: ["nope" as never, () => 1] } },
    { fields: { badObjGetter: { get: "not-fn" as never } } },
    { fieldResolvers: ["nope" as never] },
    { fieldResolvers: [["nope" as never, () => 1]] },
    { fieldResolvers: [{ resolve: "not-fn" as never }] },
    { operators: { noDollar: { compile: () => () => true } } },
    { operators: { $: { compile: () => () => true } } },
    { operators: { $eq: { compile: () => () => true } } },
    { operators: { $nor: { compile: () => () => true } } },
    { operators: { $regex: { compile: () => () => true } } },
    { operators: { $options: { compile: () => () => true } } },
    { operators: { $custom: { compile: null as never } } },
  ]) {
    assert.throws(() => compile({}, badOpt as MatcherOptions), (err: unknown) => {
      assert.ok(err instanceof MongoryInvalidOptionError);
      assert.equal(err instanceof MongoryInvalidConditionError, false);
      return true;
    });
  }
});

test("converters work symmetrically without infinite loops and cover $in/$present/null", () => {
  class HopA {
    constructor(public readonly n: number) {}
  }
  class HopB {
    constructor(public readonly label: string) {}
  }
  const noChainOpt: MatcherOptions = {
    converters: [
      [HopA, () => new HopB("step1")],
      [HopB, (b: HopB) => b.label],
    ],
  };

  // Non-chaining: HopB("final") -> "final" at compile, HopA(1) converts once to HopB("step1") and stops
  const mNoChain = compile({ id: new HopB("final") }, noChainOpt);
  assert.equal(mNoChain.match({ id: new HopA(1) }), false);
  assert.equal(mNoChain.match({ id: new HopB("final") }), true);

  // One-hop converter to non-plain value object still matches structurally
  const mOneHop = compile({ id: new HopB("step1") }, { converters: [[HopA, () => new HopB("step1")]] });
  assert.equal(mOneHop.match({ id: new HopA(1) }), true);

  // Converter turning a container class into an array supports implicit array matching and $size
  class TagList {
    constructor(public readonly tags: string[]) {}
  }
  const tagMatcher = compile(
    { tags: "ts", countCheck: { $size: 2 } },
    {
      converters: [[TagList, (t: TagList) => t.tags]],
      fields: { countCheck: (r: { tags: TagList }) => r.tags },
    },
  );
  // Also direct converter array container on $size inside Eq/array field
  const tagArr = compile(
    { tags: "ts", lenOk: { $exists: true } },
    { converters: [[TagList, (t: TagList) => t.tags]] },
  );
  assert.equal(tagArr.match({ tags: new TagList(["go", "ts"]), lenOk: true }), true);
  assert.equal(tagMatcher.trace({ tags: new TagList(["go", "ts"]) }).matched, true);
  assert.equal(
    compile({ tags: "py" }, { converters: [[TagList, (t: TagList) => t.tags]] }).match({
      tags: new TagList(["go", "ts"]),
    }),
    false,
  );

  const many = Array.from({ length: 20 }, (_, i) => `k-${i}`);
  const opts: MatcherOptions = {
    converters: [
      [isBox, (b: CustomBox) => b.inner],
      [ObjectId, (id: ObjectId) => id.toHexString()],
    ],
  };

  const cond = {
    id: new ObjectId("k-19"),
    score: { $gte: 10 },
    tag: { $in: many },
    empty: null,
    opt: { $present: false },
  };
  const m = compile(cond, opts);
  const rec = {
    id: new ObjectId("k-19"),
    score: { kind: "box", inner: 15 },
    tag: { kind: "box", inner: "k-3" },
    empty: { kind: "box", inner: null },
    opt: { kind: "box", inner: "" },
  };
  assert.equal(m.match(rec), true);
  assert.equal(m.trace(rec).matched, true);

  // Nested objects and arrays inside $eq / $in / $nin with converter
  const nestedDocMatcher = compile(
    {
      doc: { $eq: { id: "oid-1", tags: ["oid-2"] } },
      list: { $in: [...many, { id: "oid-1" }] },
    },
    opts,
  );
  const nestedRec = {
    doc: { id: new ObjectId("oid-1"), tags: [new ObjectId("oid-2")] },
    list: [{ id: new ObjectId("oid-1") }],
  };
  assert.equal(nestedDocMatcher.match(nestedRec), true);
  assert.equal(nestedDocMatcher.trace(nestedRec).matched, true);
  assert.equal(
    compile({ list: { $in: [{ id: "oid-1" }] } }, opts).match({ list: [{ id: new ObjectId("oid-9") }] }),
    false,
  );
  assert.equal(
    compile({ doc: { $ne: { id: "oid-1" } } }, opts).match({ doc: { id: new ObjectId("oid-2") } }),
    true,
  );
});

test("fields and fieldResolvers precedence, Map support, and MISSING", () => {
  class Order {
    secret = "should-hide";
    subtotal = 100;
  }
  const opts: MatcherOptions = {
    fields: {
      tax: [Order, (o: Order) => o.subtotal * 0.1], // higher precedence than resolver
    },
    fieldResolvers: [
      [
        Order,
        (_o: Order, field: string) => {
          if (field === "secret") return MISSING;
          if (field === "tax") return 8;
          return undefined; // fall through
        },
      ],
      [Map, (m: Map<unknown, unknown>, field: string) => (m.has(field) ? m.get(field) : MISSING)],
    ],
  };

  const orderMatcher = compile(
    { subtotal: 100, tax: 10, secret: { $exists: false } },
    opts,
  );
  const order = new Order();
  assert.equal(orderMatcher.match(order), true);
  assert.equal(orderMatcher.trace(order).matched, true);

  const mapMatcher = compile({ role: "admin", absent: { $exists: false } }, opts);
  const mapRec = new Map<string, unknown>([["role", "admin"]]);
  assert.equal(mapMatcher.match(mapRec), true);
});

test("operators preserve raw args/values, honor MatchElements, and inherit in arrays (B1-B4)", () => {
  const moneyOpt: MatcherOptions = {
    converters: [[Money, (m: Money) => m.amount]], // converter must NOT strip Money before $moneyGte
    operators: {
      $moneyGte: {
        matchElements: true,
        priority: 4,
        compile(arg) {
          if (!(arg instanceof Money)) {
            throw new Error("$moneyGte requires Money instance");
          }
          return (val, exists) =>
            exists && val instanceof Money && val.currency === arg.currency && val.amount >= arg.amount;
        },
      },
      $alwaysPresent: {
        matchElements: false,
        compile() {
          return (_val, exists) => exists;
        },
      },
    },
  };

  // Invalid custom op condition throws MongoryInvalidConditionError
  assert.throws(
    () => compile({ price: { $moneyGte: 100 } }, moneyOpt),
    MongoryInvalidConditionError,
  );

  // Raw Money arg + raw Money record + scalar converter coexistence + array element match (B2 & B3)
  const m = compile(
    {
      price: { $moneyGte: new Money("USD", 100), $gte: 100 },
      prices: { $moneyGte: new Money("USD", 50) },
      pricesList: { $alwaysPresent: true },
    },
    moneyOpt,
  );

  const good = {
    price: new Money("USD", 120),
    prices: [new Money("TWD", 500), new Money("USD", 60)],
    pricesList: [],
  };
  const wrongCurrency = {
    price: new Money("TWD", 120),
    prices: [new Money("USD", 60)],
    pricesList: [],
  };

  assert.equal(m.match(good), true);
  assert.equal(m.trace(good).matched, true);
  assert.equal(m.match(wrongCurrency), false);
  assert.equal(m.trace(wrongCurrency).matched, false);

  // Missing vs explicit null passed to Predicate(value, exists)
  const seenArgs: Array<{ val: unknown; exists: boolean }> = [];
  const probe = compile(
    {
      field: { $probe: true },
    },
    {
      operators: {
        $probe: {
          compile() {
            return (val, exists) => {
              seenArgs.push({ val, exists });
              return exists;
            };
          },
        },
      },
    },
  );
  assert.equal(probe.match({}), false);
  assert.equal(probe.match({ field: null }), true);
  assert.deepEqual(seenArgs, [
    { val: undefined, exists: false },
    { val: null, exists: true },
  ]);
});

test("and and or combinators semantics, immutability, deduplication, and empty semantics", () => {
  const c1: Record<string, unknown> = { status: "active", price: { $gte: 10 } };
  const c2: Record<string, unknown> = { price: { $lte: 50 }, "meta.tier": "gold" };
  const combined = and(null, undefined, {}, c1, c2, { status: "active" });

  // Caller inputs untouched
  assert.deepEqual(c1.price, { $gte: 10 });
  assert.deepEqual(c2.price, { $lte: 50 });

  assert.deepEqual(combined, {
    status: "active",
    price: { $gte: 10, $lte: 50 },
    "meta.tier": "gold",
  });

  // Regex + $options must NOT merge across clauses by key disjointness
  const regexConflict = and({ name: { $regex: "^a" } }, { name: { $options: "i" } });
  assert.throws(() => compile(regexConflict), MongoryInvalidConditionError);

  // Key conflicts preserved inside $and
  const conflict = and({ a: 1 }, { a: 2 });
  assert.equal(compile(conflict).match({ a: 1 }), false);

  // Or semantics: empty/nil skipped, explicit {} absorbs, no branches -> fail-closed
  assert.deepEqual(or(), { $or: [] });
  assert.equal(compile(or()).match({ a: 1 }), false);
  assert.deepEqual(or(null, undefined, { $or: [] }), { $or: [] });
  assert.deepEqual(or({ status: "a" }, {}, { status: "b" }), {});
  assert.equal(compile(or({ status: "a" }, {}, { status: "b" })).match({}), true);
  assert.deepEqual(or({ $or: [{ a: 1 }, { b: 2 }] }, { a: 1 }, null), { $or: [{ a: 1 }, { b: 2 }] });
  assert.deepEqual(mongory.and({ a: 1 }, { b: 2 }), { a: 1, b: 2 });
  assert.deepEqual(mongory.or({ a: 1 }, { b: 2 }), { $or: [{ a: 1 }, { b: 2 }] });
});

test("null conditions and lifted negations with converters and field resolvers", () => {
  class Nullable {
    constructor(readonly value: unknown) {}
  }
  const conv: MatcherOptions = { converters: [[Nullable, (n: Nullable) => n.value]] };
  for (const cond of [{ a: { $eq: null } }, { a: { $in: [null, 1] } }]) {
    const m = compile(cond, conv);
    assert.equal(m.match({}), true, JSON.stringify(cond));
    assert.equal(m.match({ a: new Nullable(null) }), true, JSON.stringify(cond));
    assert.equal(m.match({ a: new Nullable(2) }), false, JSON.stringify(cond));
  }
  assert.equal(compile({ a: { $in: [1] } }, conv).match({}), false);
  assert.equal(compile({ a: { $ne: null } }, conv).match({ a: new Nullable(null) }), false);

  // With field resolvers any object may hold fields; null and scalars still never do
  const resolver: MatcherOptions = {
    fieldResolvers: [[Map, (m: Map<unknown, unknown>, field: string) => (m.has(field) ? m.get(field) : MISSING)]],
  };
  const ne = compile({ role: { $ne: null } }, resolver);
  assert.equal(ne.match(new Map([["role", "user"]])), true);
  assert.equal(ne.match(new Map<string, unknown>([["role", null]])), false);
  assert.equal(ne.match(new Map()), false);
  assert.equal(ne.match(null), false);
  assert.equal(ne.match(7), false);
});

test("array container converter still works on unrelated fields when custom operators are registered", () => {
  class LocalTagList {
    constructor(readonly tags: string[]) {}
  }
  const opts: MatcherOptions = {
    converters: [[LocalTagList, (t: LocalTagList) => t.tags]],
    operators: {
      $moneyGte: {
        compile(arg) {
          if (!(arg instanceof Money)) throw new Error("needs Money");
          return (val, exists) =>
            exists && val instanceof Money && val.currency === arg.currency && val.amount >= arg.amount;
        },
      },
      $isTagList: {
        compile() {
          return (val, exists) => exists && val instanceof LocalTagList;
        },
      },
    },
  };

  // Unrelated field `tags` converts LocalTagList -> Array for implicit array matching
  const m = compile({ tags: "ts", price: { $moneyGte: new Money("USD", 100) } }, opts);
  const ok = { tags: new LocalTagList(["go", "ts"]), price: new Money("USD", 120) };
  const badTags = { tags: new LocalTagList(["go", "rb"]), price: new Money("USD", 120) };
  assert.equal(m.match(ok), true);
  assert.equal(m.trace(ok).matched, true);
  assert.equal(m.traceTree(ok).matched, true);
  assert.equal(m.match(badTags), false);

  // Field directly using a custom operator (including inside $not/$and/$or/$nor) keeps raw LocalTagList
  const rawDirect = compile({ tags: { $isTagList: true } }, opts);
  assert.equal(rawDirect.match({ tags: new LocalTagList(["ts"]) }), true);
  const rawNot = compile({ tags: { $not: { $isTagList: true } } }, opts);
  assert.equal(rawNot.match({ tags: new LocalTagList(["ts"]) }), false);
  const rawOr = compile({ tags: { $or: [{ $isTagList: true }, { $eq: "fallback" }] } }, opts);
  assert.equal(rawOr.match({ tags: new LocalTagList(["ts"]) }), true);
});

test("callable mongory(cond, plainOptions), generic typing, unbound methods, and ES5 constructors", () => {
  interface User {
    name: string;
    age: number;
    tags: string[];
  }
  const users: User[] = [
    { name: "Ann", age: 30, tags: ["ts"] },
    { name: "Bob", age: 15, tags: ["rb"] },
    { name: "Cid", age: 25, tags: ["go"] },
  ];

  // Sift-style callable predicate directly in Array#filter/find/some
  const isAdult = mongory<User>({ age: { $gte: 18 } });
  assert.equal(typeof isAdult, "function");
  assert.equal(isAdult instanceof mongory.Matcher, true);
  assert.deepEqual(
    users.filter(isAdult).map((u) => u.name),
    ["Ann", "Cid"],
  );
  assert.equal(isAdult(users[0]), true);
  assert.equal(isAdult(users[1]), false);
  assert.equal(isAdult.traceTree(users[0]).tree.status, "pass");

  // Unbound collection helpers work safely when destructured
  const { filter, filterLimit, find, any, count } = isAdult;
  assert.equal(filter(users).length, 2);
  assert.equal(filterLimit(users, 1).length, 1);
  assert.equal(find(users)?.name, "Ann");
  assert.equal(any(users), true);
  assert.equal(count(users), 2);

  // Plain options object: maxDepth, maxNodes, converters, fields, fieldResolvers, operators
  function Es5Box(this: { v: number }, v: number) {
    this.v = v;
  }
  const box = new (Es5Box as unknown as new (v: number) => { v: number })(42);

  const mPlain = mongory(
    {
      box: 42,
      doubled: 20,
      dyn: "ok",
      price: { $minMoney: new Money("USD", 100) },
    },
    {
      maxDepth: 16,
      maxNodes: 64,
      converters: [
        [Es5Box as unknown as new (...args: unknown[]) => object, (b: unknown) => (b as { v: number }).v],
        { target: Money, convert: (m: Money) => m.amount },
      ],
      fields: {
        doubled: (r: Record<string, unknown>) => Number(r.base) * 2,
      },
      fieldResolvers: [(_r: Record<string, unknown>, f: string) => (f === "dyn" ? "ok" : undefined)],
      operators: {
        $minMoney: {
          compile(arg) {
            if (!(arg instanceof Money)) throw new Error("needs Money");
            return (val, exists) =>
              exists && val instanceof Money && val.currency === arg.currency && val.amount >= arg.amount;
          },
        },
      },
    },
  );
  assert.equal(mPlain({ box, base: 10, price: new Money("USD", 120) }), true);
  assert.equal(mPlain({ box, base: 10, price: new Money("TWD", 120) }), false);

  // Unknown key or invalid shape in plain options object raises MongoryInvalidOptionError
  assert.throws(
    () => mongory({}, { maxdepth: 10 } as never),
    MongoryInvalidOptionError,
  );
  assert.throws(
    () => mongory({}, { converters: "bad" } as never),
    MongoryInvalidOptionError,
  );
  assert.throws(
    () => mongory({}, { fields: "bad" } as never),
    MongoryInvalidOptionError,
  );
  assert.throws(
    () => mongory({}, { fieldResolvers: "bad" } as never),
    MongoryInvalidOptionError,
  );
  assert.throws(
    () => mongory({}, { operators: "bad" } as never),
    MongoryInvalidOptionError,
  );
  assert.throws(
    () => mongory({}, { converters: ["bad"] } as never),
    MongoryInvalidOptionError,
  );
  assert.throws(
    () => mongory({}, { fields: { x: 123 } } as never),
    MongoryInvalidOptionError,
  );
  assert.throws(
    () => mongory({}, { fieldResolvers: [123] } as never),
    MongoryInvalidOptionError,
  );

  // Plain options object supports tuple & object specs for fields and fieldResolvers
  class Rec {
    constructor(readonly n: number) {}
  }
  const mTargeted = mongory(
    { a: 2, b: 3, c: 4, d: 5 },
    {
      fields: {
        a: [Rec, (r: Rec) => r.n + 1],
        b: { target: Rec, get: (r: Rec) => r.n + 2 },
        c: { get: (r: Record<string, unknown>) => Number((r as unknown as Rec).n) + 3 },
      },
      fieldResolvers: [
        [Rec, (r: Rec, f: string) => (f === "d" ? r.n + 4 : undefined)],
        { target: Rec, resolve: (_r: Rec, _f: string) => undefined },
        { resolve: (_r: Record<string, unknown>, _f: string) => undefined },
      ],
    },
  );
  assert.equal(mTargeted(new Rec(1)), true);
});

test("nor and not combinators normalize without mutating inputs", () => {
  const banned = { role: "banned" };
  const bot = { role: "bot" };

  // Skips null/undefined, flattens nested $or, deduplicates branches
  const qNor = nor(null, undefined, banned, { $or: [bot, banned] });
  assert.deepEqual(qNor, { $nor: [{ role: "banned" }, { role: "bot" }] });
  assert.equal(mongory.nor, nor);
  assert.equal(mongory.not, not);

  const mNor = mongory(qNor);
  assert.equal(mNor({ role: "member" }), true);
  assert.equal(mNor({ role: "banned" }), false);
  assert.equal(mNor({ role: "bot" }), false);

  // Empty $nor matches everything; explicit {} branch absorbs to match-nothing
  assert.deepEqual(nor(), { $nor: [] });
  assert.deepEqual(nor(null, undefined), { $nor: [] });
  assert.equal(mongory(nor())({ any: 1 }), true);

  assert.deepEqual(nor(banned, {}), { $nor: [{}] });
  assert.equal(mongory(nor(banned, {}))({ role: "member" }), false);

  // not() wraps and clones without mutating caller object
  const active = { active: true };
  const qNot = not(active);
  assert.deepEqual(qNot, { $not: { active: true } });
  active.active = false;
  assert.deepEqual(qNot, { $not: { active: true } });

  const mNot = mongory(qNot);
  assert.equal(mNot({ active: false }), true);
  assert.equal(mNot({ active: true }), false);

  // not(null/undefined/{}) negates match-all -> always false
  assert.deepEqual(not(), { $not: {} });
  assert.deepEqual(not(null), { $not: {} });
  assert.equal(mongory(not())({ active: true }), false);
});
