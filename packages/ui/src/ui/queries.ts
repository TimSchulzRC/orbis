import { quarterHour } from "@orbis/core/date";
import { type Index, perIndex } from "@orbis/core/graph";
import type { PropDef } from "@orbis/core/model";
import { type Cond, type QueryDef, runQuery } from "@orbis/core/query";
import { parseQuery } from "@orbis/core/query-text";
import { useMemo } from "react";
import { useIndex } from "../hooks";

const answers = perIndex(() => new Map<string, ReturnType<typeof runQuery>>());

/** What a query finds, looked up once until an entry changes: a view, its menus and the inbox ask for the same. */
export function findEntries(def: QueryDef, ix: Index, thisId?: string) {
	const known = answers(ix);
	// what is due and what is back in the inbox changes with the time
	const key = JSON.stringify([def, thisId, quarterHour()]);
	const answer = known.get(key) ?? runQuery(def, { ix, thisId });
	known.set(key, answer);
	return answer;
}

export function useQuery(def: QueryDef, thisId?: string) {
	const ix = useIndex();
	const ctx = useMemo(() => ({ ix, thisId }), [ix, thisId]);
	return { ...findEntries(def, ix, thisId), ctx };
}

const targets = perIndex(() => new Map<string, Cond | undefined>());

/** What a relation may point to, if its property says so. A table asks for it once per cell. */
export function targetOf({ target }: PropDef, ix: Index): Cond | undefined {
	if (!target) return;
	const known = targets(ix);
	if (!known.has(target)) known.set(target, parseQuery(target, ix).def.where);
	return known.get(target);
}
