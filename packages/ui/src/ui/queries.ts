import { todayISO } from "@orbis/core/date";
import { type Index, perIndex } from "@orbis/core/graph";
import { type QueryDef, runQuery } from "@orbis/core/query";
import { useMemo } from "react";
import { useIndex } from "../hooks";

const answers = perIndex(() => new Map<string, ReturnType<typeof runQuery>>());

/** What a query finds, looked up once until an entry changes: a view, its menus and the inbox ask for the same. */
export function findEntries(def: QueryDef, ix: Index, thisId?: string) {
	const known = answers(ix);
	const key = JSON.stringify([def, thisId, todayISO()]);
	const answer = known.get(key) ?? runQuery(def, { ix, thisId });
	known.set(key, answer);
	return answer;
}

export function useQuery(def: QueryDef, thisId?: string) {
	const ix = useIndex();
	const ctx = useMemo(() => ({ ix, thisId }), [ix, thisId]);
	return { ...findEntries(def, ix, thisId), ctx };
}
