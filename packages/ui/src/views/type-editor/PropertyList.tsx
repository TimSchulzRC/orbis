// The properties of a type, one row each; a row opens the property's own page.

import { type Item, type PropDef, upsertProp } from "@orbis/core/model";
import { keyBetween } from "@orbis/core/sortkey";
import { ArrowDown, ArrowUp, ChevronRight, GripVertical } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useRepo } from "../../hooks";
import { useT } from "../../i18n";
import { useReorder } from "../../lib/drag";
import { cn } from "../../lib/utils";
import { isBadge } from "../../ui/Properties";
import { Button } from "../../ui/primitives";
import { EmptyGroup, SettingsGroup } from "../../ui/SettingRows";
import { FieldIcon } from "../../ui/view-fields";
import { AddProperty } from "./AddProperty";
import { kindLabel } from "./parts";

/** The property whose page was just left with "back"; one just added lights up in the list. */
export type Left = { id: string; added: boolean };

/**
 * The badges (status, single selections) show at the top of a page, the rest below; each part has an
 * order of its own, so each has its own card.
 */
export function PropertyList({
	item,
	onOpen,
	onAdded,
	left,
}: {
	item: Item;
	onOpen: (id: string) => void;
	onAdded: (id: string) => void;
	left?: Left;
}) {
	const repo = useRepo();
	const { t } = useT();
	const props = item.schema!.properties;
	// dropped on a row: takes its place, the row moves aside in the direction the drag came from
	const move = (from: string, to: string) => {
		const a = props.findIndex((p) => p.id === from);
		const b = props.findIndex((p) => p.id === to);
		const sort =
			a > b
				? keyBetween(props[b - 1]?.sort ?? null, props[b]!.sort)
				: keyBetween(props[b]!.sort, props[b + 1]?.sort ?? null);
		repo.change(item.id, (d) => upsertProp(d, from, { sort }));
	};
	// no properties yet: one card that says how the two parts come about, the button in it
	if (!props.length)
		return (
			<div className="flex flex-col items-center gap-3 rounded-xl border border-line bg-surface px-6 py-10 text-center">
				<p className="text-sm font-medium">{t("type.noProps")}</p>
				<p className="max-w-sm text-sm text-muted-foreground">{t("type.emptyHint")}</p>
				<AddProperty align="center" item={item} onAdded={onAdded} />
			</div>
		);
	return (
		<div className="space-y-7">
			{/* the button heads the whole list, not one of its cards: the kind decides where a new property goes */}
			<div className="flex items-center gap-4 px-1">
				<h2 className="min-w-0 flex-1 truncate text-lg font-semibold">{t("type.properties")}</h2>
				<AddProperty item={item} onAdded={onAdded} />
			</div>
			<PropGroup
				empty={t("type.noBadges")}
				hint={t("type.badgeHint")}
				left={left}
				move={move}
				onOpen={onOpen}
				props={props.filter(isBadge)}
				title={t("type.badgeProps")}
			/>
			<PropGroup
				empty={t("type.noRows")}
				hint={t("type.rowHint")}
				left={left}
				move={move}
				onOpen={onOpen}
				props={props.filter((p) => !isBadge(p))}
				title={t("type.rowProps")}
			/>
		</div>
	);
}

/** A card of properties, sorted by dragging within it (or one step up or down). */
function PropGroup({
	title,
	hint,
	props,
	empty,
	move,
	onOpen,
	left,
}: {
	title: string;
	hint: string;
	props: PropDef[];
	empty: string;
	move: (from: string, to: string) => void;
	onOpen: (id: string) => void;
	left?: Left;
}) {
	const order = useReorder(
		props.map((p) => p.id),
		move,
	);
	const flash = useFlash(left?.added ? left.id : undefined);
	// back from a property (the list is new then): its row in view and focused, so the keyboard
	// goes on from there
	const buttons = useRef(new Map<string, HTMLButtonElement>());
	useEffect(() => {
		const el = left && buttons.current.get(left.id);
		if (!el) return;
		el.scrollIntoView({ block: "nearest" });
		el.focus({ preventScroll: true });
	}, [left]);
	return (
		<SettingsGroup hint={hint} title={title}>
			{props.map((p, i) => (
				<div
					key={p.id}
					{...order.source(p.id)}
					{...order.target(p.id)}
					className={cn(
						"group flex items-center gap-2 px-2 transition-colors duration-700 hover:bg-hover motion-reduce:transition-none",
						order.landing(p.id) && "bg-hover",
						order.dragged === p.id && "opacity-50",
						flash === p.id && "bg-inbox/15",
					)}
				>
					<GripVertical
						aria-hidden
						className="shrink-0 cursor-grab text-faint pointer-coarse:hidden"
						size={14}
					/>
					<Button
						className="tap-row flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-2 text-left"
						onClick={() => onOpen(p.id)}
						ref={(el) => void (el ? buttons.current.set(p.id, el) : buttons.current.delete(p.id))}
						variant="plain"
					>
						<PropSummary prop={p} />
					</Button>
					{/* without a mouse to drag (keyboard, touch): one step up or down */}
					<span className="flex opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
						<MoveButton dir="up" onMove={move} prop={p} to={props[i - 1]} />
						<MoveButton dir="down" onMove={move} prop={p} to={props[i + 1]} />
					</span>
					<ChevronRight aria-hidden className="mr-2 shrink-0 text-faint" size={16} />
				</div>
			))}
			{!props.length && <EmptyGroup>{empty}</EmptyGroup>}
		</SettingsGroup>
	);
}

/** `id` for about a second after it is set, then nothing: a row that lights up once. */
function useFlash(id: string | undefined) {
	const [on, setOn] = useState(id);
	useEffect(() => {
		if (!id) return;
		const timer = setTimeout(() => setOn(undefined), 1000);
		return () => clearTimeout(timer);
	}, [id]);
	return on;
}

/** `to`: the property whose place it takes; none at the end of the card. */
function MoveButton({
	dir,
	prop,
	to,
	onMove,
}: {
	dir: "up" | "down";
	prop: PropDef;
	to?: PropDef;
	onMove: (from: string, to: string) => void;
}) {
	const { t } = useT();
	const Icon = dir === "up" ? ArrowUp : ArrowDown;
	return (
		<Button
			aria-label={t(`type.${dir}`)}
			className="tap rounded p-0.5 text-muted-foreground hover:text-fg disabled:opacity-30"
			disabled={!to}
			onClick={() => to && onMove(prop.id, to.id)}
			variant="plain"
		>
			<Icon size={12} />
		</Button>
	);
}

function PropSummary({ prop }: { prop: PropDef }) {
	const { t } = useT();
	const kind = kindLabel(prop, t);
	// options say more than the description; without either, the kind alone
	const detail = prop.options?.length
		? prop.options.map((o) => o.name).join(", ")
		: prop.description;
	return (
		<>
			<FieldIcon kind={prop.kind} size={16} />
			<span className="min-w-0 flex-1">
				<span className="block truncate text-sm font-medium">{prop.name}</span>
				<span className="block truncate text-xs text-muted-foreground">
					{detail ? `${kind} · ${detail}` : kind}
				</span>
			</span>
		</>
	);
}
