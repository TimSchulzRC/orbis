// The order of the workspaces on this device, across servers. Each server knows only the order of
// its own; where they stand between those of other servers is kept in the list itself.

interface Placed {
	id: string;
	server?: string;
}

/**
 * `list` with `server`'s workspaces as it now gives them (`fresh`, in its order): they fill the
 * places its workspaces had, the other servers' stay where they are. One new here comes right
 * before the next one its server lists, or else after the one before it; a server's first ones come last.
 */
export function withFresh<S extends Placed>(list: S[], fresh: S[], server?: string): S[] {
	const now = new Map(fresh.map((s) => [s.id, s]));
	const known = new Set(list.filter((s) => s.server === server).map((s) => s.id));
	const kept = [...now.values()].filter((s) => known.has(s.id));
	const next = list
		// also another server's with the same id
		.filter((s) => (s.server === server) === now.has(s.id))
		.map((s) => (s.server === server ? kept.shift()! : s));
	const added = [...now.values()];
	for (const [i, s] of added.entries()) {
		if (known.has(s.id)) continue;
		const following = added.slice(i + 1).find((o) => known.has(o.id));
		const before = added[i - 1];
		const at = following
			? next.indexOf(following)
			: before
				? next.indexOf(before) + 1
				: next.length;
		next.splice(at, 0, s);
	}
	return next;
}
