// Tool input schemas: the MCP server validates with them, ops/ uses the inferred types.

import { PROP_KINDS, VIEW_KINDS } from "@orbis/core/model";
import { z } from "zod";

const values = z.record(z.string(), z.any());

const viewInput = z.object({
	name: z.string().optional(),
	view: z.enum(VIEW_KINDS).optional(),
	query: z
		.string()
		.optional()
		.describe(
			'filter added to the type, plus sort:, group: (status|statusgroup|type|project|area|path|property), columns:, e.g. "status:active group:status sort:due columns:Status,area,Period,Progress"',
		),
	subgroup: z.string().optional().describe("boards: rows by this field (e.g. project)"),
	hide_empty_groups: z.boolean().optional(),
	hidden_groups: z
		.array(z.string())
		.optional()
		.describe('groups to hide by name, e.g. ["Backlog", "Done"]'),
	group_order: z
		.array(z.string())
		.optional()
		.describe(
			'groups in this order by name, e.g. ["In progress", "Backlog", "Done"]; unnamed groups keep their place. Default: active, then todo, then done (boards: todo, active, done)',
		),
	date: z.string().optional().describe("calendar/timeline: the date property"),
});
export type ViewInput = z.infer<typeof viewInput>;

const propInput = z.object({
	name: z.string().optional(),
	kind: z
		.enum(PROP_KINDS)
		.optional()
		.describe(
			'"status": a single choice whose options sit in the groups todo, active, done; a type has at most one. "person": members of the workspace',
		),
	description: z.string().optional(),
	options: z
		.array(z.string())
		.optional()
		.describe('for select: names; for status: "Name (todo|active|done)"'),
	multiple: z
		.boolean()
		.optional()
		.describe("relation: several targets; select: several options; person: several people"),
	default: z
		.string()
		.nullable()
		.optional()
		.describe(
			"select with one value or status: the option new entries get; it can then not be emptied (the status always has one). null: may be empty",
		),
	target: z.string().optional().describe("relation target as a query, e.g. type:Person"),
	inverse: z.string().optional().describe("name shown on the target, e.g. Books"),
	above: z
		.string()
		.nullable()
		.optional()
		.describe(
			"relation: a type. The value is the nearest entry of that type above and follows the place; setting it places the entry below it (a task's project). null: an ordinary relation",
		),
	other_side: z
		.object({
			type: z.string().optional().describe("default: the type in above"),
			name: z.string().optional().describe("default: this type's plural"),
		})
		.nullable()
		.optional()
		.describe(
			"relation: also a property on the other type (Projekt › Tasks for Task › Projekt). Both sides always agree, setting either one writes the link. null: one way only",
		),
	symmetric: z.boolean().optional(),
	range: z.boolean().optional(),
	computed: z
		.string()
		.optional()
		.describe(
			'"progress", "progress:Type", "count:Type", or "progress:Value/Total" from two number properties of the entry itself (e.g. "progress:Current page/Pages")',
		),
	blocks: z
		.boolean()
		.optional()
		.describe(
			"relation or text: the item counts as blocked while it is set (a relation: while a linked item is open)",
		),
});
export type PropInput = z.infer<typeof propInput>;

export const capInput = z
	.object({
		due_date: z.string().nullable().optional().describe("name of a date property"),
		updates: z.boolean().optional(),
		template: z.string().nullable().optional(),
		status_sets: z
			.record(
				z.string(),
				z.record(z.string(), z.union([z.string(), z.boolean(), z.array(z.string())])).nullable(),
			)
			.optional()
			.describe(
				'what entries get when their status changes to an option, by option name: {"Editing": {"Editor": "Noah", "Recorded on": "today"}}. Date properties take "today", people a member or "me" (whoever changes the status), selects an option, checkboxes true/false. Also for entries created in that status; it overwrites, but a value given in the same call wins. Replaces what the named options set before, null clears; other options stay as they are',
			),
	})
	// unknown keys fail loudly instead of being dropped
	.strict();
export type CapInput = z.infer<typeof capInput>;

export const getInput = z.object({
	ref: z.string(),
	include_body: z.boolean().optional().describe("false: no body and no file text, only the facts"),
	section: z
		.string()
		.optional()
		.describe(
			'one section of the body (a file: of its text) with its subsections: a heading, case-insensitive, or a path like "Status > Offene Punkte"',
		),
	offset: z
		.number()
		.int()
		.min(0)
		.optional()
		.describe(
			"read the body (or file text) from this character, counted from the start of the whole text (as the outline gives it)",
		),
	max_chars: z
		.number()
		.int()
		.min(200)
		.max(100000)
		.optional()
		.describe("characters per page (default 12000)"),
	outline: z
		.boolean()
		.optional()
		.describe("add the headings (level, offset, size) to whatever else is returned"),
	full: z.boolean().optional().describe("the whole body (or section), however long"),
	children_offset: z
		.number()
		.int()
		.min(0)
		.optional()
		.describe("children come 60 at a time: skip this many"),
	updates_offset: z
		.number()
		.int()
		.min(0)
		.optional()
		.describe("the 15 newest updates come first: skip this many newest ones"),
	comments_offset: z
		.number()
		.int()
		.min(0)
		.optional()
		.describe("conversations come 15 at a time, open ones first: skip this many"),
});
export type GetOptions = Omit<z.infer<typeof getInput>, "ref">;

export const commentInput = z.object({
	ref: z.string(),
	text: z
		.string()
		.optional()
		.describe("Markdown; @Name of a member puts the item into their inbox"),
	about: z
		.string()
		.optional()
		.describe("the passage of the body it is about, exactly as it stands there and only once"),
	answer_to: z.string().optional().describe("the id of a comment: answers in its conversation"),
	closed: z
		.boolean()
		.optional()
		.describe("with answer_to: close that conversation as settled, or open it again"),
	delete: z.string().optional().describe("the id of a comment of the user's or your own to delete"),
});
export type CommentInput = z.infer<typeof commentInput>;

export const createInput = z.object({
	title: z.string(),
	type: z.string().optional(),
	body: z.string().optional(),
	tags: z.array(z.string()).optional(),
	refs: z.array(z.string()).optional(),
	parent: z.string().optional(),
	pin: z.boolean().optional().describe("pin to the top of the sidebar (a place of its own)"),
	inbox: z
		.boolean()
		.optional()
		.describe(
			"put it into the user's inbox too, with its type and parent, until they mark it done there (e.g. a to-do for them to work on soon)",
		),
	properties: values.optional(),
	agent_rules: z
		.string()
		.optional()
		.describe(
			"rules for agents (Markdown), binding for this item and everything below it; only when the user asks",
		),
});
export type CreateInput = z.infer<typeof createInput>;

export const updateInput = z.object({
	ref: z.string(),
	title: z.string().optional(),
	type: z.string().nullable().optional(),
	properties: values.optional(),
	free_properties_remove: z
		.array(z.string())
		.optional()
		.describe(
			"names of free properties to remove (values left over from a removed type or property; new ones cannot be added)",
		),
	tags_add: z.array(z.string()).optional(),
	tags_remove: z.array(z.string()).optional(),
	refs_add: z.array(z.string()).optional(),
	refs_remove: z.array(z.string()).optional(),
	body: z.string().optional().describe("with body_mode: replace (the default) needs base_version"),
	body_mode: z.enum(["replace", "append", "prepend"]).optional(),
	old_text: z
		.string()
		.optional()
		.describe("exact text in the body to change (must occur once); safe without base_version"),
	new_text: z.string().optional(),
	base_version: z
		.string()
		.optional()
		.describe(
			"the version from get or from the last write's answer. Required to replace the whole body; checked with any change when given. Stale: nothing changes, the answer says what changed since",
		),
	agent_rules: z
		.string()
		.nullable()
		.optional()
		.describe(
			'replace the item\'s rules for agents (Markdown; null or "" clears); only when the user asks',
		),
});
export type UpdateInput = Omit<z.infer<typeof updateInput>, "ref">;

export const placeInput = z.object({
	ref: z.string(),
	parent: z
		.string()
		.nullable()
		.optional()
		.describe('title or id of the new parent, instead of the current one; null or "": no parent'),
	pin: z.boolean().optional(),
});
export type PlaceInput = Omit<z.infer<typeof placeInput>, "ref">;

export const suggestInput = z.object({
	ref: z.string(),
	type: z.string().optional(),
	parent: z.string().optional(),
	properties: values.optional(),
	note: z.string().optional(),
});
export type SuggestInput = Omit<z.infer<typeof suggestInput>, "ref">;

export const defineTypeInput = z.object({
	name: z.string(),
	description: z.string().optional(),
	icon: z.string().optional(),
	color: z.string().optional(),
	properties: z.array(propInput).optional(),
	capabilities: capInput.optional(),
});
export type DefineTypeInput = z.infer<typeof defineTypeInput>;

export const updateTypeInput = z.object({
	type: z.string(),
	delete_preview: z.boolean().optional(),
	name: z.string().optional(),
	plural: z.string().optional(),
	views: z.array(viewInput).optional(),
	description: z.string().optional(),
	icon: z.string().optional(),
	color: z.string().optional(),
	add_properties: z.array(propInput).optional(),
	change_properties: z.array(propInput.extend({ property: z.string() })).optional(),
	remove_properties: z.array(z.string()).optional(),
	capabilities: capInput.optional(),
});
export type UpdateTypeInput = Omit<z.infer<typeof updateTypeInput>, "type" | "delete_preview">;

export const convertInput = z.object({
	type: z.string(),
	direction: z.enum(["tag_to_type", "type_to_tag"]),
	tag: z.string().optional(),
});
export type ConvertInput = z.infer<typeof convertInput>;

export const attachInput = z.object({
	name: z.string().describe("file name with extension"),
	url: z.string().optional().describe("public http(s) address the server downloads the file from"),
	base64: z
		.string()
		.optional()
		.describe("the content, base64 – only for small files; local files go over the HTTP upload"),
	replace: z
		.string()
		.optional()
		.describe(
			"id or title of an existing file: put the new content into it instead of creating a file (same item, the old content stays in its history)",
		),
	parent: z
		.string()
		.optional()
		.describe(
			"the one place of the file (a file has exactly one parent). Always give it: without it the file lands in the inbox, which agents can't sort afterwards",
		),
	tags: z.array(z.string()).optional(),
	description: z.string().optional(),
});
export type AttachInput = z.infer<typeof attachInput>;
