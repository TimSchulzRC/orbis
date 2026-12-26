// Types: what a workspace has (schema), its first setup, defining and changing types, and previews
// of what deleting or converting one would do.

import { todayISO } from "@orbis/core/date";
import { type Lang, translate } from "@orbis/core/i18n";
import { matchOption } from "@orbis/core/input";
import {
	type ComputedDef,
	displayTitle,
	initType,
	newId,
	type OptionDef,
	type Patch,
	type PropDef,
	type PropKind,
	SETTINGS_ID,
	type StatusGroup,
	setCapability,
	setMeta,
	setSchemaField,
	setTabs,
	shortId,
	type TypeItem,
	type TypeSchema,
	titleKey,
	upsertProp,
	type Value,
} from "@orbis/core/model";
import { freshColor } from "@orbis/core/palette";
import { isMe, ME, matchPerson, valueNames } from "@orbis/core/people";
import { ruleOwners, workspaceRules } from "@orbis/core/rules";
import { runSetup, typeTabs } from "@orbis/core/setup";
import { keyBetween } from "@orbis/core/sortkey";
import {
	caps,
	defaultStatusOptions,
	fromNumbers,
	isSettable,
	kindPatch,
	optionIds,
	setsOf,
	statusProp,
	TODAY,
} from "@orbis/core/traits";
import { previewTagToType, typeUsage } from "@orbis/core/typeops";
import {
	followKindChange,
	followPropChange,
	followTypeRename,
	mirrorsOf,
	setMirror,
} from "@orbis/core/typerefs";
import { OpError, type Ops } from "../ops";
import type {
	CapInput,
	ConvertInput,
	DefineTypeInput,
	PropInput,
	UpdateTypeInput,
} from "../schemas";
import { cut } from "./text";
import { propNamed, toValue } from "./values";
import { toTabs, viewInfo } from "./views";

export function schema(ops: Ops) {
	const ix = ops.ix;
	const types = ix.typesInOrder().map((t) => typeInfo(ops, t));
	const setUp = !!ops.store.records.get(SETTINGS_ID);
	return {
		ui_language: ops.store.lang(),
		today: todayISO(),
		...(!setUp
			? {
					not_set_up: `This workspace is not set up yet${types.length ? "" : ", so it has no types"}. Call setup (language de or en) to create the default types (project, task) and the settings – the same the app does when it opens the workspace. Or ask the user to open it in the app once.`,
				}
			: !types.length
				? {
						no_types:
							"This workspace has no types (they were deleted). Define them with define_type, or ask the user to restore the default types in the app (Settings).",
					}
				: {}),
		types,
		members: types.some((t) => t.properties.some((p) => p.kind === "person"))
			? ix.members().map((p) => (p.id === ops.me ? `${p.name} (me)` : p.name))
			: undefined,
		rules_for_agents: {
			workspace: workspaceRules(ix)?.text,
			owners: ruleOwners(ix).map((i) => ({
				id: i.id,
				title: displayTitle(i),
				path: ix.pathText(ix.ancestors(i.id)) || undefined,
				first_line: cut(i.rules.trim().split("\n")[0]!.trim(), 160),
			})),
			note: "Binding. They apply to the owner and everything below it. Answers that touch items end with the ones that apply; get an owner for its full text.",
		},
		notes: [
			"Items without a type, without a parent and not pinned land in the inbox, and so do files without a parent that no note uses. Entries made in the inbox or sorted there stay in it with their type and place until the user marks them done; a done status or pinning takes them out too. A note done there without a type and a place stays out and is listed on the page Notes. Everyone has their own inbox; assigning an entry to somebody else puts it into theirs.",
			"Every type has its page: a list of its entries with views as tabs (see views; change them with update_type).",
			"Belonging comes from children (part of); [[links]] are only mentions.",
			"Pinned items form the top of the sidebar and count as a place.",
			'Property values are given by property name; options by name; relations by title or id; people by name, or "me" for the user you work for.',
		],
	};
}

/**
 * The first setup of a workspace no app has set up yet: the default types in `lang` and the
 * settings, as the app writes them. Refused once the settings exist, so it never runs after the
 * app's (which waits until it is in step with the server and then sees them).
 */
export function setup(ops: Ops, lang: Lang, origin: string): string {
	if (ops.store.records.get(SETTINGS_ID))
		throw new OpError(
			`This workspace is set up already (language ${ops.store.lang()}). Its types are in schema; change them with define_type / update_type.`,
		);
	runSetup(ops.writer(origin), lang, origin);
	const ix = ops.ix;
	return `Set up in ${lang === "de" ? "German" : "English"}. Types: ${ix
		.typesInOrder()
		.map((t) => `${t.schema.name} (${ix.typePlural(t.id)})`)
		.join(", ")}. Read schema for their properties and capabilities.`;
}

export function typeInfo(ops: Ops, t: TypeItem) {
	const s = t.schema;
	const c = caps(s);
	const due = s.properties.find((p) => p.id === c.due)?.name;
	const ix = ops.index();
	return {
		id: t.id,
		name: s.name,
		description: s.description || undefined,
		properties: s.properties.map((p) => propInfo(ops, p, t)),
		capabilities: {
			due_date: due ? `"${due}" (overdue / this week)` : undefined,
			updates: c.updates ? "dated progress notes via add_update" : undefined,
			status_sets: statusSets(ops, s),
		},
		entries: ix.itemsOfType(t.id).length,
		list: ix.typePlural(t.id),
		views: typeTabs(t, ops.store.lang()).map((v) => viewInfo(ops, v)),
	};
}

/** {"Editing": {"Editor": "Noah Keller", "Recorded on": "today"}}, for the options that set something. */
function statusSets(ops: Ops, s: TypeSchema) {
	const ix = ops.index();
	const text = (p: PropDef, v: Value) => {
		if (p.kind === "date" || p.kind === "checkbox") return v;
		const names = optionIds(v).flatMap((x) => (x === ME ? ME : (valueNames(ix, p, [x]) ?? [])));
		return names.join(", ");
	};
	const sets = (statusProp(s)?.options ?? []).flatMap((o) => {
		const values = setsOf(s, o, ix).map(({ prop, value }) => [prop.name, text(prop, value)]);
		return values.length ? [[o.name, Object.fromEntries(values)]] : [];
	});
	return sets.length ? Object.fromEntries(sets) : undefined;
}

function propInfo(ops: Ops, p: PropDef, t: TypeItem) {
	const ix = ops.index();
	return {
		id: p.id,
		name: p.name,
		kind: p.kind,
		description: p.description || undefined,
		options: p.options?.map((o) =>
			p.kind === "status" ? `${o.name} (${o.group ?? "todo"})` : o.name,
		),
		multiple: p.multiple || undefined,
		default: p.default ? p.options?.find((o) => o.id === p.default)?.name : undefined,
		target: p.target || undefined,
		inverse: p.inverseName || undefined,
		symmetric: p.symmetric || undefined,
		above: p.above ? ix.typeName(p.above) : undefined,
		other_side: p.kind === "relation" ? otherSide(ops, p, t.id) : undefined,
		blocks: p.blocks || undefined,
		range: p.range || undefined,
		computed: p.computed ? computedText(ops, p.computed, t.schema) : undefined,
	};
}

/** "Project › Tasks" */
function otherSide(ops: Ops, p: PropDef, type: string): string | undefined {
	const ix = ops.index();
	const text = (on: string, prop: PropDef) => `${ix.typeName(on)} › ${prop.name}`;
	if (p.mirror) {
		const source = ix.mirrored(p);
		return `${source ? text(p.mirror.type, source) : "gone"} (its other side)`;
	}
	const mirror = mirrorsOf(ix, type, p.id)[0];
	return mirror && text(mirror.type, mirror.prop);
}

/** "progress", "progress of Task", "count of Task" or "progress: Current page of Pages". */
function computedText(ops: Ops, c: ComputedDef, s: TypeSchema): string {
	if (fromNumbers(c)) {
		const name = (id?: string) => s.properties.find((p) => p.id === id)?.name ?? "(none)";
		return `progress: ${name(c.value)} of ${name(c.total)}`;
	}
	return `${c.fn}${c.of ? ` of ${ops.index().typeName(c.of)}` : ""}`;
}

export function defineType(ops: Ops, input: DefineTypeInput, origin: string) {
	const name = input.name.trim();
	if (!name) throw new OpError("name is required.");
	const ix = ops.ix;
	if (ix.typeByName(input.name))
		throw new OpError(`A type "${input.name}" exists already. Use update_type.`);
	const { id } = ops.change(newId(), origin, (doc) =>
		initType(
			doc,
			{
				name,
				icon: input.icon,
				color: input.color ?? freshColor([...ix.types.values()].map((x) => x.schema.color)),
				description: input.description,
			},
			{ createdBy: origin },
		),
	);
	return updateType(
		ops,
		id,
		{ add_properties: input.properties, capabilities: input.capabilities },
		origin,
	);
}

export function updateType(ops: Ops, ref: string, input: UpdateTypeInput, origin: string) {
	const t = ops.resolveType(ref);
	const props = planProps(ops, t.schema, input);
	const tabs = input.views && toTabs(ops, input.views, t);
	ops.change(t.id, origin, (doc) => {
		if (input.name) {
			setSchemaField(doc, "name", input.name);
			setMeta(doc, { title: input.name });
		}
		if (input.plural !== undefined) setSchemaField(doc, "plural", input.plural);
		if (tabs) setTabs(doc, tabs);
		if (input.description !== undefined) setSchemaField(doc, "description", input.description);
		if (input.icon) setSchemaField(doc, "icon", input.icon);
		if (input.color) setSchemaField(doc, "color", input.color);
		let last = t.schema.properties.at(-1)?.sort ?? null;
		for (const { id, def } of props.added) {
			last = keyBetween(last, null);
			upsertProp(doc, id, { ...def, sort: last });
		}
		for (const { id, def } of props.changed) upsertProp(doc, id, def);
		for (const p of props.removed) upsertProp(doc, p.id, { removed: true });
	});
	followProps(ops, t.id, props, origin);
	if (input.name && input.name !== t.schema.name)
		followTypeRename(ops.writer(origin), ops.ix, t.schema.name, input.name);
	if (input.capabilities) setCapabilities(ops, t.id, input.capabilities, origin);
	return typeInfo(ops, ops.ix.types.get(t.id)!);
}

/** A property an update_type call adds or changes: what to write, and how it was. */
interface PropEdit {
	id: string;
	input: PropInput;
	was?: PropDef;
	def: Patch<Omit<PropDef, "id">>;
}

/** The property edits of a call, read before anything is written, so a mistake changes nothing. */
interface PropPlan {
	added: PropEdit[];
	changed: (PropEdit & { was: PropDef })[];
	removed: PropDef[];
}

function planProps(ops: Ops, s: TypeSchema, input: UpdateTypeInput): PropPlan {
	const named = (name: string) => {
		const p = s.properties.find((x) => titleKey(x.name) === titleKey(name) || x.id === name);
		if (!p) throw new OpError(`Type ${s.name} has no property "${name}".`);
		return p;
	};
	const adds = (input.add_properties ?? []).map((p) => ({ id: shortId("p"), input: p }));
	const changes = (input.change_properties ?? []).map((p) => {
		const was = named(p.property);
		return { id: was.id, input: p, was };
	});

	// what a progress from numbers can name: the type's number properties after this call
	const after: { id: string; name: string; kind?: PropKind }[] = [
		...s.properties.map((p) => ({ id: p.id, name: p.name, kind: p.kind })),
		...adds.map((a) => ({ id: a.id, name: a.input.name ?? "", kind: a.input.kind })),
	];
	for (const c of changes) {
		const p = after.find((x) => x.id === c.id)!;
		p.name = c.input.name ?? p.name;
		p.kind = c.input.kind ?? p.kind;
	}
	const numbers = after.filter((p) => p.kind === "number");

	// a type has one status
	let status: Pick<PropDef, "id" | "name"> | undefined = statusProp(s);
	const defOf = (id: string, p: PropInput, was?: PropDef): PropEdit["def"] => {
		const isStatus = (p.kind ?? was?.kind) === "status";
		if (isStatus && status && status.id !== id)
			throw new OpError(`${s.name} has a status already ("${status.name}"); a type has one.`);
		const def = propPatch(ops, p, was);
		if (isStatus) status ??= { id, name: p.name ?? was?.name ?? "" };
		return { ...def, computed: p.computed ? toComputed(ops, p.computed, numbers) : undefined };
	};
	return {
		added: adds.map((a) => {
			const { name, kind } = a.input;
			if (!name || !kind) throw new OpError("New properties need name and kind.");
			if (s.properties.some((x) => titleKey(x.name) === titleKey(name)))
				throw new OpError(`Property "${name}" exists already; use change_properties.`);
			return { ...a, def: defOf(a.id, a.input) };
		}),
		changed: changes.map((c) => ({ ...c, def: defOf(c.id, c.input, c.was) })),
		removed: (input.remove_properties ?? []).map(named),
	};
}

/** An option given as "Name (group)" or "Name (group, state)". */
const OPTION_PARTS = /^(.*?)(?:\s*\((todo|active|done)\))?$/;

/** What to write for a property as given; `was`: as it is, for one that exists. */
function propPatch(ops: Ops, p: PropInput, was: PropDef | undefined): PropEdit["def"] {
	const kind = p.kind ?? was?.kind;
	const options = p.options?.map((o) => {
		const m = OPTION_PARTS.exec(o)!;
		const existing = was?.options?.find((x) => x.name === m[1]);
		const group = (m[2] as StatusGroup | undefined) ?? existing?.group ?? "todo";
		return {
			id: existing?.id ?? shortId("o"),
			name: m[1]!.trim(),
			group: kind === "status" ? group : undefined,
			color: existing?.color ?? "gray",
			sets: kind === "status" ? existing?.sets : undefined,
		};
	});
	if (kind === "status" && options?.length === 0)
		throw new OpError("A status needs at least one option.");
	let def: string | null | undefined;
	if (p.default === null || p.default === "") def = null;
	else if (p.default !== undefined) {
		const key = titleKey(p.default);
		def = (options ?? was?.options)?.find((o) => titleKey(o.name) === key)?.id;
		if (!def)
			throw new OpError(`Default "${p.default}" is not an option of "${p.name ?? was?.name}".`);
	}
	const above = p.above ? ops.resolveType(p.above).id : p.above === undefined ? undefined : null;
	const out = {
		name: p.name,
		kind,
		description: p.description,
		options,
		multiple: above ? null : p.multiple,
		above,
		default: def,
		target: p.target,
		inverseName: p.inverse,
		symmetric: p.symmetric,
		range: p.range,
		blocks: p.blocks,
	};
	// entering or leaving the status: groups and a default come or go
	if (kind && kind !== was?.kind && (kind === "status" || was?.kind === "status"))
		return {
			...out,
			...kindPatch(
				{ options: options ?? was?.options, default: def ?? was?.default },
				kind,
				defaultStatusOptions((k) => translate(ops.store.lang(), k)),
			),
		};
	if (kind === "status") return { ...out, multiple: null, default: def ?? undefined };
	return out;
}

/**
 * "progress", "progress:Type", "count:Type", or "progress:Current page/Pages": `value` of `total`,
 * two number properties of the entry (`numbers`: the type's, by name).
 */
function toComputed(ops: Ops, text: string, numbers: { id: string; name: string }[]): ComputedDef {
	const [head = "", ...rest] = text.split(":");
	const arg = rest.join(":").trim();
	const fn = head.trim().toLowerCase().startsWith("count") ? "count" : "progress";
	if (!arg) return { fn };
	if (fn === "count" || !arg.includes("/")) return { fn, of: ops.resolveType(arg).id };
	const number = (name: string) => {
		const p = numbers.find((x) => titleKey(x.name) === titleKey(name.trim()));
		if (!p)
			throw new OpError(
				`"${name.trim()}" is no number property of this type (${numbers.map((x) => x.name).join(", ") || "it has none"}).`,
			);
		return p.id;
	};
	const [value, total] = arg.split("/");
	return { fn, value: number(value!), total: number(total!) };
}

/** What else changes with a type's properties: texts that name them, and the other sides of relations. */
function followProps(ops: Ops, type: string, props: PropPlan, origin: string) {
	const w = ops.writer(origin);
	const lang = ops.store.lang();
	const now = (id: string) => ops.ix.types.get(type)!.schema.properties.find((p) => p.id === id);
	// views, query blocks and relation targets name properties by text
	const renamed = (prop: PropDef, to: string | null) =>
		followPropChange(w, ops.ix, { type, prop: prop.id, from: prop.name, to }, lang);
	for (const { was, input } of props.changed)
		if (input.name && input.name !== was.name) renamed(was, input.name);
	for (const p of props.removed) renamed(p, null);
	// a relation's other side lives on the other type; a removed relation takes it along
	for (const p of props.removed) setMirror(w, ops.ix, type, p.id, null, lang);
	for (const { id, input } of [...props.added, ...props.changed]) {
		const side = input.other_side;
		if (side === undefined) continue;
		const on = otherSideType(ops, now(id)!, side);
		setMirror(w, ops.ix, type, id, on, lang, side?.name);
	}
	for (const { id, was } of props.changed) {
		const p = now(id);
		if (!p) continue;
		followKindChange(w, ops.ix, type, was, p, lang);
		// following another type takes the other side away from the old one, as in the editor
		if (p.above && mirrorsOf(ops.ix, type, id).some((m) => m.type !== p.above))
			setMirror(w, ops.ix, type, id, null, lang);
	}
}

/** The type that gets the other side of relation `p`; null: none. */
function otherSideType(
	ops: Ops,
	p: PropDef,
	side: NonNullable<PropInput["other_side"]> | null,
): string | null {
	if (p.kind !== "relation" || p.mirror)
		throw new OpError(`"${p.name}" is no relation of its own, so it has no other side.`);
	if (!side) return null;
	const on = side.type ? ops.resolveType(side.type).id : p.above;
	if (!on) throw new OpError(`The other side of "${p.name}" needs a type (other_side.type).`);
	if (p.above && on !== p.above)
		throw new OpError(
			`"${p.name}" follows the place to ${ops.ix.typeName(p.above)}, so its other side is there.`,
		);
	return on;
}

function setCapabilities(ops: Ops, type: string, c: CapInput, origin: string) {
	const s = ops.ix.types.get(type)!.schema;
	const dueDate = (name: string) => {
		const p = s.properties.find((x) => titleKey(x.name) === titleKey(name));
		if (p?.kind !== "date") throw new OpError(`"${name}" must be a date property of ${s.name}.`);
		return p.id;
	};
	const sp = statusProp(s);
	const options = c.status_sets && withSets(ops, s, c.status_sets);
	ops.change(type, origin, (doc) => {
		if (sp && options) upsertProp(doc, sp.id, { options });
		if (c.due_date !== undefined)
			setCapability(doc, "due", c.due_date ? dueDate(c.due_date) : null);
		if (c.updates !== undefined) setCapability(doc, "updates", c.updates || null);
		if (c.template !== undefined)
			setCapability(doc, "template", c.template === null ? null : { body: c.template });
	});
}

export function deletePreview(ops: Ops, ref: string) {
	const t = ops.resolveType(ref);
	const u = typeUsage(ops.index(), t.id);
	return {
		type: t.schema.name,
		entries: u.items.length,
		would_land_in_inbox: u.inboxAfterRemove,
		used_in_queries: u.queries.map((q) => q.title),
		relations: u.relations.map((r) => r.name),
		progress: u.progress.map((p) => p.name),
		note: "Deleting is confirmed in the app (type page › … › Delete type): into a tag, into another type, or remove. Values stay as free properties.",
	};
}

/** Preview only; the user runs the conversion in the app. */
export function convertPreview(ops: Ops, input: ConvertInput) {
	const t = ops.resolveType(input.type);
	const ix = ops.ix;
	if (input.direction === "tag_to_type") {
		if (!input.tag) throw new OpError("tag is required.");
		const p = previewTagToType(ix, input.tag, t.id);
		return {
			would_become_type: p.untyped.map((id) => ix.get(id)!.title),
			conflicts_with_other_types: p.typedOther.map((id) => ops.label(ix.get(id)!)),
			already: p.already.length,
			note: `Run it in the app: type "${t.schema.name}" › … › "Take over items from a tag".`,
		};
	}
	const u = typeUsage(ix, t.id);
	return {
		would_lose_type: u.items.length,
		values_become_free_properties: true,
		relations_become_refs: true,
		used_in_queries: u.queries.map((q) => q.title),
		progress_filters: u.progress.map((p) => p.name),
		land_in_inbox: u.inboxAfterRemove,
		note: `Run it in the app: type "${t.schema.name}" › … › "Turn into a tag".`,
	};
}

/** The options of the type's status with what they set besides, as given by name. */
function withSets(
	ops: Ops,
	s: TypeSchema,
	given: NonNullable<CapInput["status_sets"]>,
): OptionDef[] {
	const sp = statusProp(s);
	if (!sp) throw new OpError(`${s.name} has no status.`);
	const sets = new Map(
		Object.entries(given).map(([option, values]) => [
			matchOption(sp, option).id,
			Object.fromEntries(
				Object.entries(values ?? {}).map(([name, raw]) => {
					const p = propNamed(s, name);
					return [p.id, setValue(ops, p, raw)];
				}),
			),
		]),
	);
	return (sp.options ?? []).map((o) => {
		const next = sets.get(o.id);
		return next ? { ...o, sets: Object.keys(next).length ? next : undefined } : o;
	});
}

/** A value a status sets: as for an entry, but "today" and "me" keep their meaning. */
function setValue(ops: Ops, p: PropDef, raw: string | boolean | string[]): Value {
	if (!isSettable(p))
		throw new OpError(
			`A status cannot set "${p.name}" (${p.kind}), only dates, people, selects and checkboxes.`,
		);
	if (p.kind === "date") {
		if (["today", "heute"].includes(String(raw).trim().toLowerCase())) return TODAY;
		throw new OpError(`A status sets "${p.name}" to "today", nothing else.`);
	}
	if (p.kind === "person") {
		const names = Array.isArray(raw) ? raw : String(raw).split(",");
		if (names.length > 1 && !p.multiple) throw new OpError(`"${p.name}" takes one person.`);
		return names.map((x) => (isMe(x) ? ME : matchPerson(ops.ix, x)));
	}
	const { value } = toValue(ops, p, raw, undefined);
	if (value === undefined || value === null) throw new OpError(`"${p.name}" needs a value.`);
	return value;
}
