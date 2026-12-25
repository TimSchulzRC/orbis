import type { Item, PropDef } from "@orbis/core/model";
import { type EvalCtx, FIELDS, fieldOf } from "@orbis/core/query";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useState } from "react";
import { TableHead, TableHeader, TableRow } from "../components/ui/table";
import { useNarrow } from "../hooks";
import { useT } from "../i18n";
import { moveOnto, startPointerDrag, useReorder } from "../lib/drag";
import { cn } from "../lib/utils";
import { defaultColumns } from "./cells";
import { fieldLabel } from "./groups";
import { Button } from "./primitives";
import { nextSort, sameField, useViewFields } from "./view-fields";
import type { ViewProps } from "./view-props";

/** Bounds for a column width dragged by its border. */
const MIN_WIDTH = 60;
const MAX_WIDTH = 800;

const WIDTH: Record<string, number> = {
	status: 150,
	select: 130,
	multiselect: 170,
	date: 130,
	range: 230,
	person: 170,
	computed: 160,
	relation: 190,
	text: 220,
	number: 100,
	checkbox: 80,
	url: 180,
	item: 170,
	tags: 170,
};

/** A select is as wide as what it holds: one option or several. */
function widthKey(p: PropDef): string {
	if (p.kind === "date" && p.range) return "range";
	return p.kind === "select" && p.multiple ? "multiselect" : p.kind;
}

function defaultWidth(col: string, items: Item[], ctx: EvalCtx): number {
	if (col === "title") return 300;
	if (col === "area") return 130;
	if (col === "above") return 190;
	if (col === "tags") return WIDTH.tags!;
	if ((FIELDS as readonly string[]).includes(col)) return 120;
	for (const i of items.slice(0, 30)) {
		const hit = fieldOf(i, col, ctx.ix);
		if (hit) return WIDTH[hit.prop ? widthKey(hit.prop) : hit.kind] ?? 160;
	}
	return 160;
}

/** The empty last cell of a row: it takes the rest of the width, so a narrow table still spans the page. */
export const FILLER = "border-b border-l border-line p-0";

/**
 * The columns of a table: sorted by with a click on the name, put in order by dragging it, made
 * wider at the border. `head` is the same for the table of every group; its copy is the one that
 * stays at the top of the page, out of the keyboard's way.
 */
export function useColumns({ items, def, ctx, look }: ViewProps) {
	const { t } = useT();
	const fields = useViewFields(def.where, items);
	const cols = def.columns?.length ? def.columns : defaultColumns(items, ctx);
	const order = useReorder(cols, (c, onto) => look?.onLook?.({ columns: moveOnto(cols, c, onto) }));
	// widths: saved per view; while dragging a border only here
	const [live, setLive] = useState<Record<string, number>>({});
	const widths = look?.tab?.widths;
	const width = (c: string) => live[c] ?? widths?.[c] ?? defaultWidth(c, items, ctx);
	// on a phone the title column leaves room for the next one; the table scrolls sideways
	const narrow = useNarrow();
	const titleWidth = narrow ? Math.min(width("title"), 190) : width("title");
	/** A property's name as its type writes it. */
	const label = (c: string) => {
		if (c === "tags" || (FIELDS as readonly string[]).includes(c)) return fieldLabel(c, t);
		for (const i of items) {
			const hit = fieldOf(i, c, ctx.ix);
			if (hit?.prop) return hit.prop.name;
			const free = Object.keys(i.extra).find((n) => n.toLowerCase() === c.toLowerCase());
			if (free) return free;
		}
		return c;
	};
	const resize = (c: string, e: React.PointerEvent) => {
		e.preventDefault();
		e.stopPropagation();
		const x0 = e.clientX;
		const w0 = width(c);
		let w = w0;
		startPointerDrag(
			e,
			(ev) => {
				w = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(w0 + ev.clientX - x0)));
				setLive((l) => ({ ...l, [c]: w }));
			},
			() => {
				if (w !== w0) look?.onLook?.({ widths: { ...widths, [c]: w } });
				setTimeout(
					() =>
						setLive((l) => {
							const { [c]: _, ...rest } = l;
							return rest;
						}),
					0,
				);
			},
		);
	};
	const headCell = (c: string, copy: boolean, props?: React.ComponentProps<typeof TableHead>) => {
		const rule = def.sort?.find((s) => sameField(s.key, c, fields));
		const Arrow = rule?.desc ? ArrowDown : ArrowUp;
		return (
			<TableHead
				aria-sort={rule && (rule.desc ? "descending" : "ascending")}
				key={c}
				scope="col"
				{...props}
				className={cn("relative border-b border-line px-0 py-1.5 font-medium", props?.className)}
			>
				{!look?.onLook || c === "tags" ? (
					<span className="block truncate px-2">{label(c)}</span>
				) : (
					<Button
						className={cn(
							"group/sort flex w-full items-center gap-1 px-2 text-left hover:text-fg",
							rule && "text-fg",
						)}
						// ascending, descending, not at all
						onClick={() => look.onLook!({ sort: nextSort(def.sort ?? [], c, fields, true) })}
						tabIndex={copy ? -1 : undefined}
						variant="plain"
					>
						<span className="truncate">{label(c)}</span>
						<Arrow
							className={cn(
								"shrink-0 text-muted-foreground",
								!rule && "opacity-0 group-hover/sort:opacity-60",
							)}
							size={12}
						/>
					</Button>
				)}
				{look?.onLook && (
					<span
						aria-hidden
						className="absolute -right-1 top-0 z-[2] h-full w-2 cursor-col-resize touch-none hover:bg-focus/40"
						onDragStart={(e) => e.preventDefault()}
						onPointerDown={(e) => resize(c, e)}
					/>
				)}
			</TableHead>
		);
	};
	const head = (copy: boolean) => (
		<>
			<colgroup>
				<col style={{ width: titleWidth }} />
				{cols.map((c) => (
					<col key={c} style={{ width: width(c) }} />
				))}
				<col />
			</colgroup>
			<TableHeader>
				<TableRow className="text-left text-xs text-muted-foreground">
					{headCell("title", copy)}
					{cols.map((c) =>
						headCell(c, copy, {
							...(look?.onLook && { ...order.source(c), ...order.target(c) }),
							className: "border-l",
						}),
					)}
					<TableHead aria-hidden className={FILLER} />
				</TableRow>
			</TableHeader>
		</>
	);
	return {
		cols,
		label,
		head,
		// with room for the empty last column: it draws the right edge of the frame around a drop target
		minWidth: titleWidth + cols.reduce((sum, c) => sum + width(c), 0) + 2,
	};
}
