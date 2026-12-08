/**
 * Layer: utils (non-matcher pure helpers)
 *
 * Stateless `RegExp` cloning helper (strips stateful `g`/`y` flags so compiled
 * matchers remain pure across repeated calls).
 */

export function cloneStatelessRegExp(re: RegExp): RegExp {
  const flags = re.flags.replace(/[gy]/g, "");
  return new RegExp(re.source, flags);
}
