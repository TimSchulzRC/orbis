import type { Item, ItemInit, ViewTab } from "@orbis/core/model";
import type { EvalCtx, QueryDef } from "@orbis/core/query";

/** What a view adds to the query when showing it: its tab (grouping options, widths) and how to save. */
export interface Look {
	key: string; // per-device state: folded groups, opened sub-items
	tab?: ViewTab;
	onLook?: (patch: Partial<ViewTab>) => void;
	/** "+ Task" in each group: new entries of this type, null: notes (with the group's value). */
	add?: { type: string | null; init?: ItemInit };
}

/** What every kind of view gets: the entries the query found, and how they are shown. */
export interface ViewProps {
	items: Item[];
	def: QueryDef;
	ctx: EvalCtx;
	look?: Look;
}
