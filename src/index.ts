/** P0 deals in native values. No defaulting, aliases, cross-provider conversion or credential handling. */
export const fields = Object.freeze(['provider', 'model', 'effort'] as const);
export type Field = (typeof fields)[number];
export type Route = Readonly<Record<Field, string>>;
export type State = 'match' | 'mismatch' | 'unknown';
export type Check = { decision: 'allow' | 'deny'; fields: Record<Field, State> };

function present(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.trim() === value &&
    !/[\x00-\x1F\x7F]/.test(value)
  );
}
function read(input: unknown, key: Field): unknown {
  return input !== null && typeof input === 'object' && !Array.isArray(input) && Object.hasOwn(input, key)
    ? (input as Record<Field, unknown>)[key]
    : undefined;
}

/** Use only after resolving all aliases and defaults against a trusted host catalog. */
export function pin(input: unknown): Route {
  const values = {} as Record<Field, string>;
  for (const key of fields) {
    const value = read(input, key);
    if (!present(value) || /^(?:auto|default|inherit|\*)$/i.test(value))
      throw new TypeError('Unresolved ' + key);
    values[key] = value;
  }
  return Object.freeze(values);
}

export function compare(expected: Route, observed: unknown): Check {
  const fixed = pin(expected);
  const states = {} as Record<Field, State>;
  for (const key of fields) {
    const value = read(observed, key);
    states[key] = !present(value) ? 'unknown' : value === fixed[key] ? 'match' : 'mismatch';
  }
  return { decision: fields.every((key) => states[key] === 'match') ? 'allow' : 'deny', fields: states };
}

/** Aggregate one evidence layer only. The caller supplies deduplicated, independently attributed attempts. */
export function summarize(expected: Route, attempts: readonly unknown[], total: number | null) {
  const fixed = pin(expected);
  if (total !== null && (!Number.isSafeInteger(total) || total < attempts.length)) {
    throw new RangeError('Inconsistent attempt count');
  }
  const checks = attempts.map((observed) => compare(fixed, observed));
  const status = {} as Record<Field, State>;
  for (const key of fields) {
    const mismatch = checks.some((check) => check.fields[key] === 'mismatch');
    const complete =
      checks.length > 0 &&
      total === checks.length &&
      checks.every((check) => check.fields[key] === 'match');
    status[key] = mismatch ? 'mismatch' : complete ? 'match' : 'unknown';
  }
  return { status, seen: checks.length, total };
}

/** A receipt stream must be scoped to a single worker and evidence source by the caller. */
export function summarizeReceipts(
  expected: Route,
  receipts: readonly { id: string; observed: unknown }[],
  total: number | null,
) {
  const byId = new Map<string, unknown>();
  for (const { id, observed } of receipts) {
    if (!present(id)) throw new TypeError('Missing receipt ID');
    if (byId.has(id)) {
      if (fields.some((key) => read(byId.get(id), key) !== read(observed, key))) {
        throw new Error('Conflicting receipts for one ID');
      }
      continue;
    }
    byId.set(id, observed);
  }
  return summarize(expected, [...byId.values()], total);
}
