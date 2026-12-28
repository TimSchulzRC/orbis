// The types Orbis offers ready-made: picked one by one for a new workspace or under "New type".
// Once added they are ordinary data. To offer another one: its key in SYS, a group and its spec.
import { sameValue } from "./equal";
import { LANGS, type Lang, translate, words } from "./i18n";
import {
	type Capabilities,
	type ItemInit,
	initType,
	type PropDef,
	setSchemaField,
	setTabs,
	type TypeSchema,
	titleKey,
	upsertProp,
	type ViewTab,
} from "./model";
import { pluralOf } from "./plural";
import type { Writer } from "./setup";
import { keyBetween } from "./sortkey";

/**
 * The ids of the presets a workspace starts with; fixed, so two devices setting it up make the
 * same types. Added later, a preset gets a new id: one deleted for good can never be written again.
 */
export const SYS = {
	project: "sys:project",
	task: "sys:task",
	person: "sys:person",
	company: "sys:company",
	book: "sys:book",
	movie: "sys:movie",
} as const;
export type PresetKey = keyof typeof SYS;
export const PRESETS = Object.keys(SYS) as PresetKey[];
/** What a new workspace starts with unless others are named; an empty list is a choice too. */
export const DEFAULT_PRESETS: readonly PresetKey[] = ["project", "task"];
export const isPreset = (key: unknown): key is PresetKey => PRESETS.includes(key as PresetKey);

/** What they are for, as the choice shows them; the name is `setup.group.<id>`. */
export const PRESET_GROUPS: { id: string; presets: PresetKey[] }[] = [
	{ id: "projects", presets: ["project", "task"] },
	{ id: "contacts", presets: ["person", "company"] },
	{ id: "leisure", presets: ["book", "movie"] },
];

/** Property ids of the shipped "Blocked by" and "Waiting for". */
export const BLOCKED_BY = "p_blocked";
export const WAITING_FOR = "p_waiting";

type Prop = Omit<PropDef, "sort">;
type Tab = Omit<ViewTab, "pos">;
export interface PresetSpec {
	name: string;
	plural: string;
	icon: string;
	color: string;
	description: string;
	capabilities: Capabilities;
	properties: Prop[];
	tabs: Tab[];
}

/** The presets a workspace has: a property or view that needs another type is there only with it. */
type Present = Partial<Record<PresetKey, { id: string; name: string }>>;

const nameOf = (lang: Lang, key: PresetKey) => translate(lang, `setup.${key}.name`);
const allPresent = (lang: Lang): Present =>
	Object.fromEntries(PRESETS.map((k) => [k, { id: SYS[k], name: nameOf(lang, k) }]));

/**
 * Names and columns are in the workspace's language. A view named like its kind has no name, so it
 * follows the UI language.
 */
export function presetSpec(
	key: PresetKey,
	lang: Lang,
	has: Present = allPresent(lang),
): PresetSpec {
	const t = (k: string) => translate(lang, `setup.${k}`);
	const p = (k: string) => t(`prop.${k}`);
	const v = (k: string) => t(`view.${k}`);
	/** `value`, if the workspace has that preset. */
	const withType = <T>(other: PresetKey, value: (id: string) => T): T[] => {
		const id = has[other]?.id;
		return id ? [value(id)] : [];
	};
	const targets = (...keys: PresetKey[]) =>
		keys
			.flatMap((k) => has[k]?.name ?? [])
			.map((n) => `${words(lang, "q.key.type")[0]}:${/[\s()|"]/.test(n) ? `"${n}"` : n}`)
			.join(" | ");
	const look = (icon: string, color: string) => ({
		name: t(`${key}.name`),
		plural: t(`${key}.plural`),
		icon,
		color,
		description: t(`${key}.description`),
	});
	const priority: Prop = {
		id: "p_priority",
		name: p("priority"),
		kind: "select",
		options: [
			{ id: "pr_high", name: t("priority.high"), color: "red" },
			{ id: "pr_medium", name: t("priority.medium"), color: "amber" },
			{ id: "pr_low", name: t("priority.low"), color: "green" },
		],
	};
	const blockedBy: Prop = {
		id: BLOCKED_BY,
		name: p("blockedBy"),
		kind: "relation",
		multiple: true,
		target: targets("task", "project"),
		inverseName: p("blocking"),
		blocks: true,
	};
	/** Counts the tasks below; without tasks everything with a status. */
	const progress: Prop = {
		id: "p_progress",
		name: p("progress"),
		kind: "computed",
		computed: has.task ? { fn: "progress", of: has.task.id } : { fn: "progress" },
	};
	const rating: Prop = {
		id: "p_rating",
		name: p("rating"),
		kind: "select",
		options: [5, 4, 3, 2, 1].map((n) => ({
			id: `rt_${n}`,
			name: "★".repeat(n),
			color: "amber",
		})),
	};

	switch (key) {
		case "project": {
			const columns = [
				p("status"),
				"area",
				p("period"),
				p("priority"),
				p("progress"),
				p("blockedBy"),
			];
			return {
				...look("folder-kanban", "green"),
				capabilities: { updates: true, template: { body: "" } },
				properties: [
					{
						id: "p_status",
						name: p("status"),
						kind: "status",
						default: "st_backlog",
						options: [
							{ id: "st_backlog", name: t("status.backlog"), group: "todo", color: "gray" },
							{ id: "st_planning", name: t("status.planning"), group: "active", color: "blue" },
							{ id: "st_active", name: t("status.inProgress"), group: "active", color: "amber" },
							{ id: "st_paused", name: t("status.paused"), group: "active", color: "violet" },
							{ id: "st_done", name: t("status.done"), group: "done", color: "green" },
							{ id: "st_canceled", name: t("status.canceled"), group: "done", color: "red" },
						],
					},
					priority,
					// the other side of a task's "Projekt": adding a task here places it in the project
					...withType(
						"task",
						(type): Prop => ({
							id: "p_tasks",
							name: p("tasks"),
							kind: "relation",
							multiple: true,
							mirror: { type, prop: "p_project" },
						}),
					),
					{ id: "p_period", name: p("period"), kind: "date", range: true },
					{ id: "p_summary", name: p("summary"), kind: "text" },
					progress,
					blockedBy,
				],
				tabs: [
					{
						id: "v_active",
						name: v("active"),
						kind: "table",
						group: "status",
						hideEmpty: true,
						hiddenGroups: ["st_backlog", "st_done", "st_canceled"],
						columns,
					},
					{ id: "v_timeline", kind: "timeline", group: "statusGroup", date: p("period") },
					{ id: "v_board", kind: "board", group: "status", columns: [p("period"), p("status")] },
					{
						id: "v_all",
						name: v("all"),
						kind: "table",
						sort: [{ key: "status" }, { key: "updated", desc: true }],
						columns,
					},
					{ id: "v_calendar", kind: "calendar", date: p("period") },
				],
			};
		}
		case "task": {
			const open: Pick<Tab, "where"> = { where: { status: "open" } };
			const columns = [p("status"), p("priority"), p("blockedBy"), p("blocking"), p("due"), "tags"];
			return {
				...look("circle-check", "slate"),
				capabilities: { due: "p_due" },
				properties: [
					{
						id: "p_status",
						name: p("status"),
						kind: "status",
						default: "st_todo",
						options: [
							{ id: "st_todo", name: t("status.notStarted"), group: "todo", color: "gray" },
							{ id: "st_active", name: t("status.inProgress"), group: "active", color: "amber" },
							{ id: "st_paused", name: t("status.paused"), group: "active", color: "violet" },
							{ id: "st_done", name: t("status.done"), group: "done", color: "green" },
							{ id: "st_dropped", name: t("status.dropped"), group: "done", color: "brown" },
							{ id: "st_archived", name: t("status.archived"), group: "done", color: "gray" },
						],
					},
					priority,
					// the nearest project above, also for a sub-task: setting it places the task
					...withType(
						"project",
						(above): Prop => ({
							id: "p_project",
							name: p("project"),
							kind: "relation",
							above,
						}),
					),
					{ id: "p_due", name: p("due"), kind: "date" },
					progress,
					blockedBy,
					{ id: WAITING_FOR, name: p("waitingFor"), kind: "text", blocks: true },
				],
				tabs: [
					has.project
						? {
								id: "v_byproject",
								name: v("byProject"),
								kind: "table",
								...open,
								group: p("project"),
								hideEmpty: true,
								sort: [{ key: "due" }],
								columns,
							}
						: {
								id: "v_open",
								name: v("open"),
								kind: "table",
								...open,
								sort: [{ key: "due" }],
								columns,
							},
					{
						id: "v_progress",
						name: v("progress"),
						kind: "board",
						group: "status",
						hiddenGroups: ["st_dropped", "st_archived"],
						...(has.project ? { subgroup: p("project") } : {}),
						sort: [{ key: p("priority") }],
						columns: [p("due")],
					},
					{
						id: "v_priority",
						name: p("priority"),
						kind: "board",
						...open,
						group: p("priority"),
						sort: [{ key: "status" }],
						columns: ["subtasks"],
					},
					{
						id: "v_all",
						name: v("all"),
						kind: "table",
						sort: [{ key: "status" }, { key: "due" }],
						columns: [
							"above",
							p("status"),
							p("priority"),
							p("due"),
							p("blockedBy"),
							p("blocking"),
							p("waitingFor"),
							"tags",
							"area",
						],
					},
				],
			};
		}
		case "person": {
			const company = withType("company", () => p("company"));
			return {
				...look("user", "teal"),
				capabilities: { updates: true },
				properties: [
					{ id: "p_role", name: p("role"), kind: "text" },
					...withType(
						"company",
						(): Prop => ({
							id: "p_company",
							name: p("company"),
							kind: "relation",
							target: targets("company"),
						}),
					),
					{ id: "p_email", name: p("email"), kind: "text" },
					{ id: "p_phone", name: p("phone"), kind: "text" },
				],
				tabs: [
					{
						id: "v_all",
						name: v("all"),
						kind: "table",
						sort: [{ key: "title" }],
						columns: [...company, p("role"), p("email"), p("phone"), "tags"],
					},
				],
			};
		}
		case "company": {
			const people = withType("person", () => p("people"));
			return {
				...look("building-2", "indigo"),
				capabilities: { updates: true },
				properties: [
					// no status: a customer would count as running and show on Today
					{
						id: "p_relationship",
						name: p("relationship"),
						kind: "select",
						options: [
							{ id: "co_lead", name: t("relationship.lead"), color: "amber" },
							{ id: "co_customer", name: t("relationship.customer"), color: "green" },
							{ id: "co_partner", name: t("relationship.partner"), color: "blue" },
							{ id: "co_supplier", name: t("relationship.supplier"), color: "violet" },
							{ id: "co_former", name: t("relationship.former"), color: "gray" },
						],
					},
					...withType(
						"person",
						(type): Prop => ({
							id: "p_people",
							name: p("people"),
							kind: "relation",
							multiple: true,
							mirror: { type, prop: "p_company" },
						}),
					),
					{ id: "p_website", name: p("website"), kind: "url" },
				],
				tabs: [
					{
						id: "v_all",
						name: v("all"),
						kind: "table",
						sort: [{ key: "title" }],
						columns: [p("relationship"), ...people, p("website"), "tags"],
					},
					{ id: "v_board", kind: "board", group: p("relationship"), columns: people },
				],
			};
		}
		case "book":
			return {
				...look("book", "brown"),
				capabilities: {},
				properties: [
					{ id: "p_author", name: p("author"), kind: "text" },
					{
						id: "p_status",
						name: p("reading"),
						kind: "status",
						default: "rd_want",
						options: [
							{ id: "rd_want", name: t("reading.want"), group: "todo", color: "gray" },
							{ id: "rd_now", name: t("reading.now"), group: "active", color: "amber" },
							{ id: "rd_done", name: t("reading.done"), group: "done", color: "green" },
						],
					},
					rating,
					{ id: "p_page", name: p("page"), kind: "number" },
					{ id: "p_pages", name: p("pages"), kind: "number" },
					{
						id: "p_progress",
						name: p("progress"),
						kind: "computed",
						computed: { fn: "progress", value: "p_page", total: "p_pages" },
					},
				],
				tabs: [
					{
						id: "v_all",
						name: v("all"),
						kind: "table",
						sort: [{ key: "status" }, { key: "title" }],
						columns: [p("author"), p("reading"), p("progress"), p("rating")],
					},
					{
						id: "v_board",
						kind: "board",
						group: "status",
						columns: [p("author"), p("progress"), p("rating")],
					},
				],
			};
		case "movie":
			return {
				...look("film", "red"),
				capabilities: {},
				properties: [
					{
						id: "p_status",
						name: p("status"),
						kind: "status",
						default: "wt_want",
						options: [
							{ id: "wt_want", name: t("watching.want"), group: "todo", color: "gray" },
							{ id: "wt_done", name: t("watching.done"), group: "done", color: "green" },
						],
					},
					rating,
					{ id: "p_year", name: p("year"), kind: "number" },
				],
				tabs: [
					{
						id: "v_all",
						name: v("all"),
						kind: "table",
						sort: [{ key: "status" }, { key: "title" }],
						columns: [p("status"), p("rating"), p("year")],
					},
					{ id: "v_board", kind: "board", group: "status", columns: [p("year"), p("rating")] },
				],
			};
	}
}

/**
 * The type that already does a preset's job: one with its name in any language, the user's own too.
 * A renamed one is something else, so the preset can be added again.
 */
export function presetType(
	ix: { typeByName(name: string): string | undefined },
	key: PresetKey,
): string | undefined {
	for (const lang of LANGS) {
		const id = ix.typeByName(nameOf(lang, key));
		if (id) return id;
	}
	return undefined;
}

/**
 * Adds the presets that `find` does not know yet and connects them with those it does (a task's
 * project, a company's people). `newId` gives each its id; one written before is skipped. Returns
 * the new ids.
 */
export function addPresets(
	w: Writer,
	lang: Lang,
	keys: readonly PresetKey[],
	{
		find,
		newId,
		...init
	}: {
		find: (key: PresetKey) => string | undefined;
		newId: (key: PresetKey) => string;
	} & Pick<ItemInit, "createdBy" | "source" | "created">,
): string[] {
	const before: Present = {};
	for (const key of PRESETS) {
		const id = find(key);
		const type = id && w.get(id);
		if (type && !type.deleted && type.schema) before[key] = { id: type.id, name: type.schema.name };
	}
	const after: Present = { ...before };
	const added: PresetKey[] = [];
	for (const key of PRESETS) {
		if (!keys.includes(key) || before[key]) continue;
		const id = newId(key);
		if (w.get(id)) continue;
		after[key] = { id, name: nameOf(lang, key) };
		added.push(key);
	}
	for (const [key, { id }] of Object.entries(before))
		connect(
			w,
			id,
			presetSpec(key as PresetKey, lang, before),
			presetSpec(key as PresetKey, lang, after),
		);
	const ids = added.map((k) => after[k]!.id);
	for (const key of added) {
		const { tabs, properties, plural, ...spec } = presetSpec(key, lang, after);
		// an own type may have another property of the relation's name: then there is no other side
		const works = ({ mirror: m }: Prop) =>
			!m || ids.includes(m.type) || schemaOf(w, m.type)?.properties.some((p) => p.id === m.prop);
		w.change(after[key]!.id, (doc) => {
			initType(doc, { ...spec, properties: properties.filter(works) }, init);
			// one that is guessed anyway stays unset, so it follows a new name
			if (plural !== pluralOf(spec.name, lang)) setSchemaField(doc, "plural", plural);
			setTabs(doc, tabs);
		});
	}
	return ids;
}

function schemaOf(w: Writer, id: string): TypeSchema | undefined {
	const type = w.get(id);
	return type?.deleted ? undefined : type?.schema;
}

/** Where a property names another type. */
const LINKS = ["above", "mirror", "computed", "target"] as const;

/**
 * A type that was there first gets what the new ones bring to it: the properties that need them,
 * and its links to types and its views where they are still as shipped. What the user changed stays.
 */
function connect(w: Writer, id: string, was: PresetSpec, now: PresetSpec) {
	if (sameValue(was, now)) return;
	/** Points to a type that was deleted. */
	const dead = (p: PropDef) => {
		const type = p.above ?? p.mirror?.type ?? p.computed?.of;
		return !!type && !schemaOf(w, type);
	};
	const oldTabs = schemaOf(w, id)!.views?.map(({ pos: _pos, ...tab }) => tab);
	for (const [i, prop] of now.properties.entries()) {
		const schema = schemaOf(w, id)!;
		const shipped = was.properties.find((p) => p.id === prop.id);
		const mine = schema.properties.find((p) => p.id === prop.id);
		if (mine) {
			const patch = Object.fromEntries(
				LINKS.filter(
					(k) =>
						prop[k] &&
						!sameValue(prop[k], mine[k]) &&
						(sameValue(shipped?.[k], mine[k]) || dead(mine)),
				).map((k) => [k, prop[k]]),
			);
			if (Object.keys(patch).length) w.change(id, (doc) => upsertProp(doc, prop.id, patch));
		} else if (
			!shipped &&
			!schema.properties.some((p) => titleKey(p.name) === titleKey(prop.name))
		) {
			// after the property it follows in the preset, else first
			const ahead = now.properties.slice(0, i).map((p) => p.id);
			const at = schema.properties.findLastIndex((p) => ahead.includes(p.id));
			const sort = keyBetween(
				schema.properties[at]?.sort ?? null,
				schema.properties[at + 1]?.sort ?? null,
			);
			const { id: _id, ...def } = prop;
			w.change(id, (doc) => upsertProp(doc, prop.id, { ...def, removed: null, sort }));
		}
	}
	if (sameValue(oldTabs, was.tabs) && !sameValue(was.tabs, now.tabs))
		w.change(id, (doc) => setTabs(doc, now.tabs));
}
