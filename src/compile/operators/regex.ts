/**
 * Layer: compile — regex operator builder (`$regex` + `$options`)
 */

import { ConvValueNode, MatcherNode } from "../../match/node.js";
import { RegexNode } from "../../match/regex.js";
import { describeType } from "../../utils/guards.js";
import { cloneStatelessRegExp } from "../../utils/regex.js";
import { CompileContext, invalidCondition } from "../context.js";

const VALID_OPTIONS = new Set(["i", "m", "s"]);

export function parseRegexOptions(options: unknown): string {
  if (options === undefined) {
    return "";
  }
  if (typeof options !== "string") {
    throw invalidCondition(`$options needs a string, got ${describeType(options)}`);
  }
  let hasI = false;
  let hasM = false;
  let hasS = false;
  for (const ch of options) {
    if (!VALID_OPTIONS.has(ch)) {
      throw invalidCondition(`unsupported $options flag ${JSON.stringify(ch)}`);
    }
    if (ch === "i") hasI = true;
    if (ch === "m") hasM = true;
    if (ch === "s") hasS = true;
  }
  return `${hasI ? "i" : ""}${hasM ? "m" : ""}${hasS ? "s" : ""}`;
}

export function buildRegexNode(ctx: CompileContext, condition: unknown, options: unknown): MatcherNode {
  const flags = parseRegexOptions(options);
  let re: RegExp;

  if (condition instanceof RegExp) {
    if (flags !== "") {
      throw invalidCondition("$options cannot modify a compiled RegExp");
    }
    re = cloneStatelessRegExp(condition);
  } else if (typeof condition === "string") {
    try {
      re = new RegExp(condition, flags);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw invalidCondition(`$regex: ${msg}`);
    }
  } else {
    throw invalidCondition(`$regex needs a string or RegExp, got ${describeType(condition)}`);
  }

  const node = ctx.addNodeMatcher(new RegexNode(re));
  if (ctx.hasConverters()) {
    return new ConvValueNode(ctx.cfg, node);
  }
  return node;
}
