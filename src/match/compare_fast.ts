/**
 * Layer: match — comparison performance fast paths
 *
 * Specialized primitive matchers (`EqScalarNode`, `OrderNumberNode`,
 * `OrderStringNode`, `OrderDateNode`) selected at compile time when the target
 * literal is a known primitive and no converters interfere.
 *
 * General semantic fallbacks live in `./compare_semantic.ts`.
 */

import { compareNumbers } from "../utils/compare.js";
import { BaseEqNode, BaseOrderNode, OrderKind } from "./compare_semantic.js";

export class EqScalarNode extends BaseEqNode {
  private readonly isNumber: boolean;

  constructor(condition: string | boolean | number, negate: boolean) {
    super(condition, negate);
    this.isNumber = typeof condition === "number";
  }

  private equalsScalar(v: unknown): boolean {
    if (v === this.condition) {
      return true;
    }
    if (this.isNumber && typeof v === "bigint") {
      return compareNumbers(v, this.condition as number) === 0;
    }
    return false;
  }

  match(record: unknown): boolean {
    if (this.equalsScalar(record)) {
      return !this.negate;
    }
    if (Array.isArray(record)) {
      for (let i = 0, len = record.length; i < len; i++) {
        if (this.equalsScalar(record[i])) {
          return !this.negate;
        }
      }
    }
    return this.negate;
  }
}

export class OrderNumberNode extends BaseOrderNode {
  constructor(
    kind: OrderKind,
    private readonly target: number,
  ) {
    super(kind, target);
  }

  match(record: unknown): boolean {
    if (typeof record === "number") {
      switch (this.kind) {
        case OrderKind.Gt:
          return record > this.target;
        case OrderKind.Gte:
          return record >= this.target;
        case OrderKind.Lt:
          return record < this.target;
        case OrderKind.Lte:
          return record <= this.target;
      }
    }
    if (typeof record === "bigint") {
      const cmp = compareNumbers(record, this.target);
      if (cmp === undefined) {
        return false;
      }
      switch (this.kind) {
        case OrderKind.Gt:
          return cmp > 0;
        case OrderKind.Gte:
          return cmp >= 0;
        case OrderKind.Lt:
          return cmp < 0;
        case OrderKind.Lte:
          return cmp <= 0;
      }
    }
    return false;
  }
}

export class OrderStringNode extends BaseOrderNode {
  constructor(
    kind: OrderKind,
    private readonly target: string,
  ) {
    super(kind, target);
  }

  match(record: unknown): boolean {
    if (typeof record !== "string") {
      return false;
    }
    switch (this.kind) {
      case OrderKind.Gt:
        return record > this.target;
      case OrderKind.Gte:
        return record >= this.target;
      case OrderKind.Lt:
        return record < this.target;
      case OrderKind.Lte:
        return record <= this.target;
    }
  }
}

export class OrderDateNode extends BaseOrderNode {
  private readonly targetTs: number;

  constructor(kind: OrderKind, target: Date) {
    super(kind, target);
    this.targetTs = target.getTime();
  }

  match(record: unknown): boolean {
    if (!(record instanceof Date)) {
      return false;
    }
    const ts = record.getTime();
    if (Number.isNaN(ts)) {
      return false;
    }
    switch (this.kind) {
      case OrderKind.Gt:
        return ts > this.targetTs;
      case OrderKind.Gte:
        return ts >= this.targetTs;
      case OrderKind.Lt:
        return ts < this.targetTs;
      case OrderKind.Lte:
        return ts <= this.targetTs;
    }
  }
}
