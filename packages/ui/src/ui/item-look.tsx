import { todayISO } from "@orbis/core/date";
import type { Index } from "@orbis/core/graph";
import { fmtRelative, fmtShortDate, type T } from "@orbis/core/i18n";
import {
	type Item,
	META_TYPE,
	type OptionDef,
	type PropDef,
	type StatusGroup,
	type TypeSchema,
} from "@orbis/core/model";
import { isInInbox } from "@orbis/core/placement";
import { dueOf, dueProp, isDone } from "@orbis/core/traits";
import { CircleCheck } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "../components/ui/badge";
import { useIndexValue, useItemHref } from "../hooks";
import { titleOf, tr, useT } from "../i18n";
import { cn } from "../lib/utils";
import { repo } from "../repo";
import { FILE_ICONS, ICON, INBOX_ICON, NOTE_ICON, TYPE_ICON } from "./icons";
import { Button } from "./primitives";

export const pal = (color?: string) => `var(--pal-${color ?? "slate"}, var(--pal-slate))`;

export const tint = (c: string) => ({
	color: `color-mix(in srgb, ${c} 62%, var(--text))`,
	background: `color-mix(in srgb, ${c} 12%, transparent)`,
});

const GROUP_COLOR: Record<StatusGroup, string> = {
	todo: "var(--faint)",
	active: "var(--t-inbox)",
	done: "var(--ok)",
};

export const statusColor = (option: OptionDef, done = option.group === "done") =>
	done ? "var(--ok)" : option.color && option.color !== "gray" ? pal(option.color) : undefined;

/** The colour an option is shown in, in a pill as elsewhere. */
export const optionColor = (option: OptionDef, group = option.group ?? "todo") =>
	option.color ? pal(option.color) : GROUP_COLOR[group];

export interface Look {
	icon: typeof INBOX_ICON;
	color: string;
	/** "schema" is an entry of a user type, named by `name` */
	kind: "file" | "type" | "inbox" | "note" | "schema";
	name?: string;
}

export function itemLook(item: Item, ix: Index = repo.index()): Look {
	if (item.kind === "file")
		return {
			icon: FILE_ICONS[item.file?.filetype ?? "other"] ?? FILE_ICONS.other!,
			color: "var(--t-file)",
			kind: "file",
		};
	if (item.schema && item.type === META_TYPE)
		return {
			icon: ICON[item.schema.icon] ?? TYPE_ICON,
			color: pal(item.schema.color),
			kind: "type",
		};
	const schema = ix.schemaOf(item);
	if (schema)
		return {
			icon: ICON[schema.icon] ?? ICON.circle!,
			color: pal(schema.color),
			kind: "schema",
			name: schema.name,
		};
	if (isInInbox(item, ix)) return { icon: INBOX_ICON, color: "var(--t-inbox)", kind: "inbox" };
	return { icon: NOTE_ICON, color: "var(--t-note)", kind: "note" };
}

/** `inboxAsNote` labels inbox entries as notes. */
export function kindLabel(look: Look, t: T, opts: { inboxAsNote?: boolean } = {}): string {
	if (look.kind === "schema") return look.name ?? "";
	return t(`kind.${look.kind === "inbox" && opts.inboxAsNote ? "note" : look.kind}`);
}

/** Pass `ix` when the item is in another workspace than the open one (the sidebar shows others). */
export function ItemIcon({
	item,
	size = 16,
	className,
	ix,
}: {
	item: Item;
	size?: number;
	className?: string;
	ix?: Index;
}) {
	const { t } = useT();
	const look = useIndexValue((here) => itemLook(item, ix ?? here));
	return (
		<look.icon
			aria-label={kindLabel(look, t)}
			className={cn("shrink-0", className)}
			size={size}
			style={{ color: look.color }}
		/>
	);
}

export function TypeGlyph({ schema, size = 16 }: { schema?: TypeSchema; size?: number }) {
	const Icon = (schema && ICON[schema.icon]) || ICON.circle!;
	return (
		<Icon aria-hidden className="shrink-0" size={size} style={{ color: pal(schema?.color) }} />
	);
}

export function TypeChip({ schema, onClick }: { schema: TypeSchema; onClick: () => void }) {
	return (
		<button
			className="tap-y inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium"
			onClick={onClick}
			style={tint(pal(schema.color))}
			type="button"
		>
			<TypeGlyph schema={schema} size={12} />
			{schema.name}
		</button>
	);
}

/** Distinct shapes per group, so a status reads without colour: ring, half circle, check. */
export function StatusGlyph({
	option,
	size = 16,
	className,
}: {
	option: OptionDef;
	size?: number;
	className?: string;
}) {
	const group = option.group ?? "todo";
	if (group === "done") return <CircleCheck aria-hidden className={className} size={size} />;
	return (
		<svg
			aria-hidden
			className={className}
			fill="none"
			height={size}
			stroke="currentColor"
			strokeWidth={2}
			viewBox="0 0 24 24"
			width={size}
		>
			<circle cx="12" cy="12" r="10" />
			{group === "active" && <path d="M12 6a6 6 0 0 0 0 12z" fill="currentColor" stroke="none" />}
		</svg>
	);
}

export function StatusPill({
	option,
	small,
	group,
	label,
}: {
	option?: OptionDef;
	small?: boolean;
	group?: StatusGroup;
	label?: ReactNode;
}) {
	if (!option) return null;
	const statusGroup = group ?? option.group;
	const color = optionColor(option, statusGroup);
	return (
		<Badge className={cn("gap-1.5", small && "px-1.5 py-0")} style={tint(color)}>
			{statusGroup ? (
				<StatusGlyph option={{ ...option, group: statusGroup }} size={12} />
			) : (
				<span className="size-1.5 rounded-full" style={{ background: color }} />
			)}
			{label ?? option.name}
		</Badge>
	);
}

/** A tag; `onOpen` makes its name a button (the page's tags open the palette with "#tag"). */
export function Tag({
	tag,
	onRemove,
	onOpen,
}: {
	tag: string;
	onRemove?: () => void;
	onOpen?: () => void;
}) {
	const { t } = useT();
	const name = (
		<>
			<span className="text-muted-foreground">#</span>
			{tag}
		</>
	);
	return (
		<span className="group/tag inline-flex items-center rounded-md bg-surface-2 px-1.5 py-0.5 text-xs text-muted-foreground">
			{onOpen ? (
				<Button className="hover:text-fg" onClick={onOpen} variant="plain">
					{name}
				</Button>
			) : (
				name
			)}
			{onRemove && (
				<Button
					aria-label={t("tag.remove", { tag })}
					className="-mr-1 ml-0.5 rounded px-1 text-muted-foreground opacity-0 transition-opacity hover:bg-hover hover:text-fg focus:opacity-100 group-hover/tag:opacity-100 pointer-coarse:opacity-100"
					onClick={onRemove}
					variant="plain"
				>
					×
				</Button>
			)}
		</span>
	);
}

/**
 * `draggable={false}` where the link sits in something dragged itself (the browser would drag the link).
 * `prefix` is read out before the title only ("Project: Website"), for a chip without a visible label.
 */
export function ItemLink({
	item,
	className,
	draggable,
	prefix,
}: {
	item: Item;
	className?: string;
	draggable?: boolean;
	prefix?: string;
}) {
	const { t } = useT();
	const hrefOf = useItemHref();
	return (
		<a
			className={cn("inline-flex min-w-0 items-center gap-1.5 hover:underline", className)}
			draggable={draggable}
			href={hrefOf(item.id)}
		>
			{prefix && <span className="sr-only">{prefix}: </span>}
			<ItemIcon item={item} size={14} />
			<span className="truncate">{titleOf(item, t)}</span>
		</a>
	);
}

export function BelowList({ items, className }: { items: Item[]; className?: string }) {
	const { t } = useT();
	const hrefOf = useItemHref();
	if (!items.length) return null;
	return (
		<div className={className}>
			<p className="mb-1.5 text-xs font-semibold text-muted-foreground">{t("below.title")}</p>
			<ul className="space-y-1 text-sm">
				{items.map((c) => (
					<li className="flex items-center gap-2" key={c.id}>
						<ItemIcon item={c} size={14} />{" "}
						<a className="truncate hover:underline" href={hrefOf(c.id)}>
							{titleOf(c, t)}
						</a>
					</li>
				))}
			</ul>
		</div>
	);
}

export function InTray({ item, ix }: { item: Item; ix: Index }) {
	if (!isInInbox(item, ix)) return null;
	return (
		<span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-inbox/45 px-1.5 text-[11px] font-medium leading-[18px] text-warn">
			<span aria-hidden className="size-1.5 rounded-full bg-inbox" /> {tr("tray.inTray")}
		</span>
	);
}

export function RelTime({ ts }: { ts: number }) {
	const { lang } = useT();
	return <time dateTime={new Date(ts).toISOString()}>{fmtRelative(lang, ts)}</time>;
}

/** How a due date stands out: red once it has passed, amber on its day; nothing on others or once done. */
function dueTone(due: string, done?: boolean): string | undefined {
	if (done) return undefined;
	const today = todayISO();
	if (due === today) return "font-medium text-warn";
	return due < today ? "font-medium text-danger" : undefined;
}

/** The same for a property's field, if it is the one that says when the entry is due. */
export function dueToneOf(item: Item, prop: PropDef, schema?: TypeSchema): string | undefined {
	const due = dueProp(schema)?.id === prop.id && dueOf(item, schema);
	return due ? dueTone(due, isDone(item, schema)) : undefined;
}

export function DueLabel({ due, done }: { due: string; done?: boolean }) {
	const { t, lang } = useT();
	const isToday = due === todayISO();
	return (
		<span
			className={cn(
				"whitespace-nowrap text-xs tabular-nums",
				dueTone(due, done) ?? "text-muted-foreground",
			)}
		>
			{isToday ? t("time.today") : fmtShortDate(lang, due)}
		</span>
	);
}

export const EmptyDash = () => <span className="text-faint">–</span>;
