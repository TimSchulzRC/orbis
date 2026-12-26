// What a group of a view stands for (a status, a project, a place …), as a value: for an entry dragged
// into it, and for a new one made there.

import type { Index } from "@orbis/core/graph";
import type { Group } from "@orbis/core/groups";
import { type Item, type ItemInit, propByName, type StatusGroup } from "@orbis/core/model";
import { firstOfGroup, hasOptions, isAboveProp, statusProp } from "@orbis/core/traits";
import type { Repo } from "@orbis/sync";
import { repo as current } from "../repo";
import { setStatus } from "./Row";
import type { Look } from "./view-props";

/**
 * Gives an entry the value of a group it is dragged into (a board column, a group of a table).
 * Undefined where the grouping is nothing to set: a place, a type, a property its type lacks. A
 * single relation takes the group's entry, wherever it is stored (a task's project: its place).
 */
export function groupSetter(
	item: Item,
	by: string,
	g: Group,
	repo: Repo = current,
): (() => void) | undefined {
	const schema = repo.index().schemaOf(item);
	if (by === "statusGroup") {
		const first = g.key ? firstOfGroup(schema, g.key as StatusGroup) : undefined;
		return first && (() => void setStatus(item, first.id, repo));
	}
	const rel = propByName(schema, by, (p) => p.kind === "relation" && !p.multiple);
	if (rel)
		return () => {
			if (g.ref) return void repo.setRelation(item.id, rel, g.ref, true);
			for (const x of repo.index().relValues(item, rel)) repo.setRelation(item.id, rel, x, false);
		};
	const person = propByName(schema, by, (p) => p.kind === "person");
	if (person) {
		// nothing new for somebody who left
		const members = repo.index().members();
		if (!(g.people ?? []).every((id) => members.some((p) => p.id === id))) return undefined;
		return () => repo.setProp(item.id, person.id, g.people ?? null);
	}
	const prop = by === "status" ? statusProp(schema) : propByName(schema, by, hasOptions);
	const opt = prop?.options?.find((o) => o.name === g.label);
	if (prop && opt && prop.id === statusProp(schema)?.id)
		return () => void setStatus(item, opt.id, repo);
	if (prop && opt) return () => repo.setProp(item.id, prop.id, prop.multiple ? [opt.id] : opt.id);
	if (prop && !g.key) return () => repo.setProp(item.id, prop.id, null);
	return undefined;
}

/** What "+ New" starts from: the view's type and its fixed values. */
export function newInit(add: NonNullable<Look["add"]>): ItemInit {
	return { ...add.init, type: add.type, props: { ...(add.init?.props ?? {}) } };
}

/** The entry `init` with the value of group g set, so a new entry lands in that group. */
export function groupInit(init: ItemInit, by: string | undefined, g: Group, ix: Index) {
	if (!by || !g.key) return init;
	const out: ItemInit = { ...init, props: { ...init.props } };
	const schema = ix.types.get(out.type ?? "")?.schema;
	if (by === "status" && g.option) out.props![statusProp(schema)?.id ?? ""] = g.option.id;
	else if (by === "statusGroup") {
		const option = firstOfGroup(schema, g.key as StatusGroup);
		if (option) out.props![statusProp(schema)!.id] = option.id;
	} else if (by === "type") out.type = g.key;
	else if (by === "path" && g.path?.length) out.parent = g.path.at(-1);
	else if (g.option) {
		const prop = propByName(schema, by);
		if (prop) out.props![prop.id] = prop.multiple ? [g.option.id] : g.option.id;
	} else if (g.people) {
		const prop = propByName(schema, by);
		if (prop) out.props![prop.id] = g.people;
	} else if (g.ref && (by === "above" || by === "area")) out.parent = g.ref;
	else if (g.ref) {
		// a relation that follows the place is the place; a mirror's value lives on the other side
		const prop = propByName(schema, by, (x) => x.kind === "relation" && !x.mirror);
		if (isAboveProp(prop)) out.parent = g.ref;
		else if (prop) out.rels = { ...out.rels, [prop.id]: [g.ref] };
	}
	// sorted by its group: the mark of a loose note that is done would keep it out of the inbox later
	if (out.type || out.parent) delete out.inbox;
	return out;
}
