// Fractional sort keys: a key between any two keys always exists, so two devices can reorder
// offline and the result still merges (ties are broken by id).
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

function midpoint(a: string, b: string | null): string {
	if (b !== null) {
		let n = 0;
		while ((a[n] ?? "0") === b[n]) n++;
		if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
	}
	const da = a ? DIGITS.indexOf(a[0]!) : 0;
	const db = b !== null ? DIGITS.indexOf(b[0]!) : DIGITS.length;
	if (db - da > 1) return DIGITS[Math.round((da + db) / 2)]!;
	if (b && b.length > 1) return b.slice(0, 1);
	return DIGITS[da]! + midpoint(a.slice(1), null);
}

export function keyBetween(a?: string | null, b?: string | null): string {
	const lo = a ?? "";
	const hi = b ?? null;
	if (hi !== null && lo >= hi) return `${lo}V`; // broken order (concurrent edits): stay after a
	return midpoint(lo, hi);
}

export function keysFor(n: number): string[] {
	const out: string[] = [];
	let prev: string | null = null;
	for (let i = 0; i < n; i++) {
		prev = keyBetween(prev, null);
		out.push(prev);
	}
	return out;
}

/**
 * The key for an entry put at `at` among `keys` (in order, without it): one between its new
 * neighbours. Two neighbours can have the same key (whatever is placed without one gets the same),
 * and no key lies between them: then all get fresh ones, `all`, the new entry's at `at`.
 */
export function keyAt(keys: readonly string[], at: number): { key: string; all?: string[] } {
	const lo = keys[at - 1] ?? null;
	const hi = keys[at] ?? null;
	const key = keyBetween(lo, hi);
	if ((lo === null || key > lo) && (hi === null || key < hi)) return { key };
	const all = keysFor(keys.length + 1);
	return { key: all[at]!, all };
}

/** Plain code-unit order, not localeCompare: sort keys and ISO dates need it. */
export function cmpKey(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

export function nextPinKey(items: Iterable<{ pinned?: string }>): string {
	let last: string | null = null;
	for (const i of items) if (i.pinned && (last === null || i.pinned > last)) last = i.pinned;
	return keyBetween(last, null);
}
