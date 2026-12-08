/**
 * Layer: compile — custom operator builder (`withOperator`)
 */

import { CustomOpNode } from "../../match/custom.js";
import { MatcherNode } from "../../match/node.js";
import { CustomOperator, Predicate } from "../../types.js";
import { CompileContext, invalidCondition } from "../context.js";

export function buildCustomOpNode(
  ctx: CompileContext,
  name: string,
  op: CustomOperator,
  arg: unknown,
): MatcherNode {
  ctx.addNode();
  let pred: Predicate;
  try {
    pred = op.compile(arg);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw invalidCondition(`${name}: ${msg}`);
  }
  if (typeof pred !== "function") {
    throw invalidCondition(`${name}: compile returned non-function predicate`);
  }
  return new CustomOpNode(name, arg, pred, op.priority);
}
