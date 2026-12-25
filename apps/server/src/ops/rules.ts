// The rules for agents that end a tool answer.

import { type AgentRule, rulesForAll } from "@orbis/core/rules";
import type { Ops } from "../ops";
import { titleOf } from "./text";

/** A rule longer than this is cut in tool answers, with where to read it in full. */
export const RULE_CAP = 3000;

/**
 * The rules that apply to these items, each once, as the block that ends a tool answer; "" when
 * none apply. Long ones are cut with a pointer, except the owners in `full`.
 */
export function rulesBlock(ops: Ops, ids: Iterable<string>, full: Set<string>): string {
	const rules = rulesForAll(ops.store.index(), ids);
	if (!rules.length) return "";
	const body = rules.map((r) => {
		const cut = r.text.length > RULE_CAP && !(r.owner && full.has(r.owner));
		const text = cut
			? `${r.text.slice(0, RULE_CAP).trimEnd()}\n… (shortened – read it in full with ${r.owner ? `get "${r.owner}"` : "schema"})`
			: r.text;
		return `### ${ruleSource(ops, r)}\n${text}`;
	});
	return `Rules for agents (binding for these items; the user may change them any time, the current text wins over anything remembered):\n${body.join("\n\n")}`;
}

/** Where a rule comes from: the workspace, or the owner's path and title with its id. */
function ruleSource(ops: Ops, r: AgentRule): string {
	if (!r.owner) return "Workspace";
	const ix = ops.store.index();
	const o = ops.store.records.get(r.owner);
	const path = ix.ancestors(r.owner).map((p) => ix.get(p)?.title ?? p);
	return `${[...path, o ? titleOf(o) : r.owner].join(" › ")} [${r.owner}]`;
}
