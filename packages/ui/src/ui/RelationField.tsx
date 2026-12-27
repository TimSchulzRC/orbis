import type { Item, PropDef } from "@orbis/core/model";
import { planAbove } from "@orbis/core/placement";
import { matches } from "@orbis/core/query";
import { parseQuery } from "@orbis/core/query-text";
import { AlertTriangle, X } from "lucide-react";
import { useState } from "react";
import { Tip } from "../components/ui/tooltip";
import { useIndex } from "../hooks";
import { titleOf, useT } from "../i18n";
import { cn } from "../lib/utils";
import { repo } from "../repo";
import { ItemLink } from "./item-look";
import { ItemPicker } from "./Picker";
import { AddButton, Button, EmptyValueButton } from "./primitives";

const TARGET_SUGGESTIONS = 8;

/**
 * As a `badge` in the head the chips go without the property's name: the tooltip names it, and a
 * relation without values is no badge (it waits among the empty rows). A relation that follows the
 * place or a mirror takes only entries of its type; every change goes through repo.setRelation.
 */
export function RelationField({
	item,
	prop,
	badge,
}: {
	item: Item;
	prop: PropDef;
	badge?: boolean;
}) {
	const { t } = useT();
	const ix = useIndex();
	const [picking, setPicking] = useState(false);
	const ids = ix.relValues(item, prop);
	const source = ix.mirrored(prop);
	// the one type a relation that follows the place or a mirror takes; the target is only a hint
	const only = prop.above ?? prop.mirror?.type;
	const target = !only && prop.target ? parseQuery(prop.target, ix).def.where : undefined;
	const fits = (x: Item) =>
		only ? x.type === only : !target || matches(x, target, { ix, thisId: item.id });
	// a place can't go below what is part of it
	const placeable = (x: Item) =>
		prop.above
			? !ix.wouldCycle(item.id, x.id)
			: source?.above
				? !ix.wouldCycle(x.id, item.id)
				: true;
	const allow = (x: Item) =>
		x.id !== item.id &&
		!ids.includes(x.id) &&
		(!only || (x.kind === "note" && fits(x) && placeable(x)));
	// a value that comes through another entry can't be removed here (planAbove names it)
	const via = (id: string) => {
		const plan = prop.above
			? planAbove(ix, item.id, prop.above, null)
			: source?.above
				? planAbove(ix, id, source.above, null)
				: undefined;
		return plan && "error" in plan ? plan.via : undefined;
	};
	const set = (id: string, on: boolean) => {
		repo.setRelation(item.id, prop, id, on);
		setPicking(false);
	};
	const pick = {
		"aria-label": t("props.set", { name: prop.name }),
		onClick: () => setPicking(true),
	};
	return (
		<>
			{ids.map((id) => {
				const related = ix.get(id)!;
				const through = ix.get(via(id) ?? "");
				const chip = (
					<span
						className={cn(
							"inline-flex max-w-full items-center gap-1 rounded-md bg-surface-2 py-0.5 pl-1.5 text-xs",
							through ? "pr-1.5" : "pr-0.5",
							badge && "h-6",
						)}
						key={id}
					>
						<ItemLink className="min-w-0" item={related} prefix={badge ? prop.name : undefined} />
						{!fits(related) && (
							<span className="text-warn" title={t("props.notTarget", { target: prop.target })}>
								<AlertTriangle size={11} />
							</span>
						)}
						{!through && (
							<Button
								aria-label={
									badge
										? t("props.removeRel", { name: prop.name, title: titleOf(related, t) })
										: t("props.removeValue")
								}
								className="rounded px-1 text-muted-foreground hover:bg-hover hover:text-fg"
								onClick={() => set(id, false)}
								variant="plain"
							>
								<X size={11} />
							</Button>
						)}
					</span>
				);
				const shown = badge ? (
					<Tip key={id} label={prop.name}>
						{chip}
					</Tip>
				) : (
					chip
				);
				if (!through) return shown;
				return (
					<span className="inline-flex min-w-0 items-center gap-1.5" key={id}>
						{shown}
						<span className="min-w-0 truncate text-xs text-muted-foreground">
							{t("props.aboveVia", { title: titleOf(through, t) })}
						</span>
					</span>
				);
			})}
			{badge ? (
				prop.multiple && (
					<Tip label={pick["aria-label"]}>
						<AddButton
							{...pick}
							className="h-6 opacity-0 transition-opacity focus:opacity-100 group-hover/props:opacity-100 pointer-coarse:opacity-100"
						/>
					</Tip>
				)
			) : !ids.length ? (
				<EmptyValueButton {...pick} type="button" />
			) : (
				prop.multiple && <AddButton {...pick} />
			)}
			{picking && (
				<ItemPicker
					filter={allow}
					onClose={() => setPicking(false)}
					onCreate={(title) =>
						set(
							repo.create({
								title,
								type: only ?? (target && "type" in target ? target.type : null),
							}),
							true,
						)
					}
					onPick={(id) => set(id, true)}
					suggestions={
						only || target
							? ix.live
									.filter((x) => allow(x) && fits(x))
									.slice(0, TARGET_SUGGESTIONS)
									.map((x) => ({ id: x.id, reason: "target" }))
							: []
					}
					title={prop.name}
				/>
			)}
		</>
	);
}
