// One change of the activity log in words ("Status: Offen → Erledigt"), and what it did to a text.

import type { EventText } from "@orbis/core/api";
import { textDiff } from "@orbis/core/diff";
import type { Index } from "@orbis/core/graph";
import type { T } from "@orbis/core/i18n";
import type { Item, Value } from "@orbis/core/model";
import { valueNames } from "@orbis/core/people";
import type { ActivityEvent, FieldChange } from "@orbis/core/protocol";
import { plainText } from "@orbis/core/search";
import { ChevronRight } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { spaceCall } from "../accounts";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { DiffView, LineCount } from "./DiffView";
import { Button } from "./primitives";

/** The property `id` of the item's type, also when it was removed since. */
function propDef(ix: Index, item: Item | undefined, id: string) {
	const schema = ix.schemaOf(item);
	return (
		schema?.properties.find((p) => p.id === id) ??
		schema?.removedProperties.find((p) => p.id === id)
	);
}

export function describe(c: FieldChange, item: Item | undefined, ix: Index, t: T): string {
	const title = (id: string) => ix.get(id)?.title ?? ix.all.get(id)?.title ?? "?";
	const list = (x: unknown) => ((x as string[]) ?? []).map(title).join(", ");
	const added = (c.to as string[]) ?? [];
	const removed = (c.from as string[]) ?? [];
	// what was added, what was removed (each only if any)
	const addedRemoved = (plus: string, minus: string) =>
		[added.length && plus, removed.length && minus].filter(Boolean).join(", ");
	if (c.field.startsWith("p:")) {
		const prop = propDef(ix, item, c.field.slice(2));
		const show = (x: unknown) => {
			if (x === undefined || x === null || x === "") return "–";
			return (prop && valueNames(ix, prop, x as Value)?.join(", ")) ?? String(x);
		};
		return `${prop?.name ?? c.field.slice(2)}: ${show(c.from)} → ${show(c.to)}`;
	}
	if (c.field.startsWith("x:")) {
		const show = (x: unknown) =>
			x === undefined ? "–" : Array.isArray(x) ? x.join(", ") : String(x);
		return `${c.field.slice(2)}: ${show(c.from)} → ${show(c.to)}`;
	}
	if (c.field.startsWith("r:")) {
		const name = propDef(ix, item, c.field.slice(2))?.name ?? "?";
		return addedRemoved(`${name} +${list(added)}`, `${name} −${list(removed)}`);
	}
	switch (c.field) {
		case "body":
			return t("activity.editedText");
		case "rules":
			return t("activity.rules");
		case "update":
			return c.to === undefined
				? t("activity.updateDeleted", { text: String(c.from).slice(0, 140) })
				: t("activity.update", { text: String(c.to).slice(0, 140) });
		case "comment":
			return c.to === undefined
				? t("activity.commentDeleted", { text: plainText(String(c.from)).slice(0, 140) })
				: t("activity.comment", { text: plainText(String(c.to)).slice(0, 140) });
		case "thread":
			return t(c.to ? "activity.threadClosed" : "activity.threadOpened");
		case "tags":
			return addedRemoved(
				t("activity.tagged", { tags: added.map((x) => `#${x}`).join(" ") }),
				t("activity.untagged", { tags: removed.map((x) => `#${x}`).join(" ") }),
			);
		case "refs":
			return addedRemoved(
				`${t("item.refs")} +${list(added)}`,
				`${t("item.refs")} −${list(removed)}`,
			);
		case "parents":
			return addedRemoved(
				t("activity.placed", { list: list(added) }),
				t("activity.unplaced", { list: list(removed) }),
			);
		case "type":
			return c.to
				? t("activity.typed", { name: ix.typeName(String(c.to)) ?? "?" })
				: t("activity.untyped");
		case "title":
			return c.from
				? t("activity.renamed", { from: String(c.from), to: String(c.to ?? "") })
				: t("activity.named");
		case "views":
			return t("activity.views");
		case "schema":
			return t("activity.schema");
		case "file":
			return t("activity.fileReplaced");
		case "suggestion":
			return c.to ? t("activity.suggested") : t("activity.suggestionDone");
		case "op":
			return c.to === "undone" ? t("activity.undone") : "";
		default:
			return c.field;
	}
}

/**
 * What an entry did to a text, fetched when asked for: the lines removed and added. `onRestore`
 * writes the text before the entry back, offered while that is not the text `current`ly there.
 */
export function BodyDiff({
	e,
	space,
	onRestore,
	current,
}: {
	e: ActivityEvent;
	space: string;
	onRestore?: (before: string) => void;
	current?: string;
}) {
	const { t } = useT();
	const [open, setOpen] = useState(false);
	const [got, setGot] = useState<EventText | null | undefined>(undefined);
	const [tries, setTries] = useState(0);
	// an entry still growing (typing) changes its time: fetch again then; the one shown stays meanwhile
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new time (`e.ts`) or a retry (`tries`) fetches again
	useEffect(() => {
		if (!open) return;
		let gone = false;
		spaceCall<EventText>(space, `/api/history?event=${e.id}`).then(
			(x) => !gone && setGot(x),
			() => !gone && setGot(null),
		);
		return () => {
			gone = true;
		};
	}, [open, space, e.id, e.ts, tries]);
	const diff = useMemo(() => (got ? textDiff(got.before, got.after) : undefined), [got]);
	const region = useId();
	return (
		<div>
			<Button
				aria-controls={region}
				aria-expanded={open}
				className="tap-y inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-fg"
				onClick={() => setOpen(!open)}
				variant="plain"
			>
				<ChevronRight className={cn("transition-transform", open && "rotate-90")} size={12} />
				{t(open ? "activity.hideDiff" : "activity.showDiff")}
				{diff && (
					<span className="ml-1">
						<LineCount diff={diff} />
					</span>
				)}
			</Button>
			<div id={region}>
				{/* only the short notes are announced, never the whole comparison */}
				<p className="text-xs text-muted-foreground" role="status">
					{open && got === undefined && t("history.loading")}
					{open && got === null && (
						<>
							{t("activity.diffMissing")}{" "}
							<Button
								className="tap-y underline hover:text-fg"
								onClick={() => setTries(tries + 1)}
								variant="plain"
							>
								{t("updates.retry")}
							</Button>
						</>
					)}
				</p>
				{open && diff && <DiffView diff={diff} label={t("activity.diffLabel")} />}
				{open && got && onRestore && got.before !== current && (
					<Button
						className="tap-y mt-1 text-xs text-muted-foreground underline hover:text-fg"
						onClick={() => onRestore(got.before)}
						variant="plain"
					>
						{t("history.restoreBefore")}
					</Button>
				)}
			</div>
		</div>
	);
}
