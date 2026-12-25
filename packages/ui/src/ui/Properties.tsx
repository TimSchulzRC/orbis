// Schema changes never delete values; values of removed properties stay on the page as rows to remove.

import type { Item, PropDef, TypeSchema } from "@orbis/core/model";
import { valueNames } from "@orbis/core/people";
import {
	defaultOption,
	hasValue,
	isProgressProp,
	isSingle,
	isStatusProp,
	statusOf,
	visibleProps,
} from "@orbis/core/traits";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { useIndex } from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { repo } from "../repo";
import { FreeValueText } from "./FreeProps";
import { StatusPill } from "./item-look";
import { PersonField } from "./People";
import { PropertyField, SelectMenu } from "./PropertyField";
import { Button, IconButton, REVEAL } from "./primitives";
import { RelationField } from "./RelationField";
import { StatusMenu } from "./Row";
import { PageTags } from "./Tags";

function displayValue(item: Item, p: PropDef): string {
	const value = item.props[p.id];
	const ix = repo.index();
	if (item.rels[p.id]?.length)
		return item.rels[p.id]!.map((id) => ix.get(id)?.title ?? id).join(", ");
	if (value === undefined) return "";
	return valueNames(ix, p, value)?.join(", ") ?? String(value);
}

/**
 * A click on the empty space of an empty field starts the input, as if it hit the "–": it focuses
 * the text field or presses the button that opens the menu, editor or picker.
 */
function startInput(e: React.MouseEvent<HTMLDivElement>) {
	if (e.target !== e.currentTarget) return;
	const control = e.currentTarget.querySelector<HTMLElement>(
		"input:not([tabindex='-1']), textarea, button",
	);
	if (control instanceof HTMLButtonElement) control.click();
	else control?.focus();
}

/** `empty`: the whole value cell starts the input (startInput). */
function BlockRow({
	label,
	title = label,
	empty,
	children,
}: {
	label: string;
	title?: string;
	empty?: boolean;
	children: React.ReactNode;
}) {
	return (
		<>
			<div
				className="flex min-h-[34px] items-center truncate rounded-md px-1.5 text-sm text-muted-foreground pointer-coarse:min-h-11"
				title={title}
			>
				<span className="truncate">{label}</span>
			</div>
			{/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: a larger target for the mouse; the field's own control takes the keyboard */}
			<div
				className={cn(
					"group flex min-h-[34px] min-w-0 flex-wrap items-center gap-1.5 rounded-md px-1.5 text-sm hover:bg-hover/60 pointer-coarse:min-h-11",
					empty && "cursor-pointer",
				)}
				onClick={empty ? startInput : undefined}
			>
				{children}
			</div>
		</>
	);
}

/**
 * `first` goes before the badges, `afterTags` right after the tags, `end` at the right edge, `links`
 * in a row of its own below them (a divider follows), `progress` above the rows, `inProgress` the ids of the
 * properties it shows, which then get no row. `noEndLine`: what follows sets itself apart (the update
 * card), so the block ends without a line.
 */
interface PageHead {
	first?: React.ReactNode;
	afterTags?: React.ReactNode;
	end?: React.ReactNode;
	links?: React.ReactNode;
	progress?: React.ReactNode;
	inProgress?: string[];
	noEndLine?: boolean;
}

/**
 * Status, single selections, people and relations read as badges by themselves at the top, so they need no
 * label: a selection and people show its name in the chip, a relation in the tooltip. "Edit type" orders them
 * apart from the rest.
 */
export const isBadge = (p: PropDef) => isSingle(p) || p.kind === "relation" || p.kind === "person";

/**
 * A page adds no property its type lacks. Those with a value show: the badges in a row at the top,
 * everything else below as rows with its name, each in the type's order. The empty ones wait at
 * the very bottom behind "n more properties", again in the type's order, as rows to fill in.
 * Tags are no property and follow the badges (see PageTags).
 */
export function PropertyBlock({
	item,
	schema,
	head = {},
}: {
	item: Item;
	schema?: TypeSchema;
	head?: PageHead;
}) {
	const { t } = useT();
	const ix = useIndex();
	const visible = schema
		? visibleProps(item, schema, ix).filter(
				(p) => !isProgressProp(p) && !head.inProgress?.includes(p.id),
			)
		: [];
	// a select with a default always shows one, stored or not
	const used = (p: PropDef) => hasValue(item, p, ix) || !!defaultOption(p);
	const badges = visible.filter((p) => isBadge(p) && used(p));
	const shown = visible.filter((p) => !isBadge(p) && used(p));
	const unused = visible.filter((p) => !used(p));
	// open for this page only: the next page starts closed again
	const [openFor, setOpenFor] = useState<string>();
	const open = openFor === item.id;
	const leftovers = schema
		? schema.removedProperties.filter(
				(p) => item.props[p.id] !== undefined || item.rels[p.id]?.length,
			)
		: [];
	const free = Object.entries(item.extra);
	const rows = shown.length || free.length || leftovers.length || unused.length;
	const remove = (name: string, onClick: () => void) => (
		<IconButton
			className={cn("ml-auto text-faint", REVEAL.any)}
			icon={X}
			iconSize={12}
			label={t("props.removeFree", { name })}
			onClick={onClick}
			size="xs"
		/>
	);
	const row = (p: PropDef, empty = false) => (
		<BlockRow empty={empty} key={p.id} label={p.name} title={p.description || p.name}>
			<PropertyField item={item} prop={p} />
		</BlockRow>
	);
	return (
		<div className="group/props">
			<div className="mt-3 flex flex-wrap items-center gap-1.5">
				{head.first}
				{badges.map((p) => (
					<span className="inline-flex" key={p.id}>
						{isStatusProp(schema, p) ? (
							<StatusBadge item={item} />
						) : p.kind === "relation" ? (
							<span className="inline-flex flex-wrap items-center gap-1.5">
								<RelationField badge item={item} prop={p} />
							</span>
						) : p.kind === "person" ? (
							<PersonField badge item={item} prop={p} />
						) : (
							<SelectBadge item={item} prop={p} />
						)}
					</span>
				))}
				<PageTags item={item} />
				{head.afterTags}
				{head.end && <span className="ml-auto inline-flex items-center gap-0.5">{head.end}</span>}
			</div>
			{head.links}
			<div className="mt-3 border-t border-line" />
			{head.progress}
			{rows > 0 && (
				<div className="-mx-1.5 mt-4 grid grid-cols-[160px_minmax(0,1fr)] gap-x-1 max-md:grid-cols-[124px_minmax(0,1fr)]">
					{/* one keyed list: a row filled in below the toggle moves up with its state (an open date range) */}
					{[
						...shown.map((p) => row(p)),
						...free.map(([n, v]) => (
							<BlockRow key={`free:${n}`} label={n}>
								<FreeValueText value={v} />
								{remove(n, () => repo.setExtra(item.id, n, null))}
							</BlockRow>
						)),
						...leftovers.map((p) => (
							<BlockRow key={`old:${p.id}`} label={p.name} title={t("props.more")}>
								<span className="text-muted-foreground">{displayValue(item, p)}</span>
								{remove(p.name, () => repo.setProp(item.id, p.id, null))}
							</BlockRow>
						)),
						...(open ? unused : []).map((p) => row(p, true)),
						unused.length > 0 && (
							// a quiet link below all rows: "Mehr" opens the empty ones above it, "Weniger" closes them
							<Button
								aria-expanded={open}
								className="col-span-2 flex min-h-[34px] items-center justify-self-start rounded-md px-1.5 text-left text-sm text-faint underline-offset-2 hover:text-muted-foreground hover:underline pointer-coarse:min-h-11"
								key="unused"
								onClick={() => setOpenFor(open ? undefined : item.id)}
								type="button"
								variant="plain"
							>
								{t(open ? "props.showLess" : "props.showMore")}
							</Button>
						),
					]}
				</div>
			)}
			{!head.noEndLine && (!!head.progress || rows > 0) && (
				<div className="mt-4 border-t border-line" />
			)}
		</div>
	);
}

function StatusBadge({ item }: { item: Item }) {
	const { t } = useT();
	const ix = useIndex();
	const status = statusOf(item, ix.schemaOf(item));
	if (!status) return null;
	return (
		<StatusMenu
			item={item}
			trigger={(p) => (
				<Button
					variant="plain"
					{...p}
					aria-label={t("row.status", { name: status.option.name })}
					className="tap-y inline-flex"
				>
					<StatusPill group={status.group} option={status.option} />
				</Button>
			)}
		/>
	);
}

/** Shows the property's name before the value ("Stage Draft"). */
function SelectBadge({ item, prop }: { item: Item; prop: PropDef }) {
	const { t } = useT();
	const opt = prop.options?.find((o) => o.id === item.props[prop.id]);
	const label = !opt ? null : (
		<>
			<span className="opacity-70">{prop.name}</span> {opt.name}
		</>
	);
	return (
		<SelectMenu
			item={item}
			prop={prop}
			trigger={(p) => (
				<Button
					variant="plain"
					{...p}
					aria-label={t("props.set", { name: prop.name })}
					className="tap-y inline-flex"
					title={prop.description || prop.name}
				>
					{opt ? (
						<StatusPill label={label} option={opt} />
					) : (
						<span className="inline-flex items-center gap-1 rounded-full border border-dashed border-line px-2 py-0.5 text-xs text-muted-foreground hover:text-fg">
							<Plus size={11} /> {prop.name}
						</span>
					)}
				</Button>
			)}
		/>
	);
}
