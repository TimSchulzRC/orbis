// The activity page's filter by one item: its own changes, or those of everything below it too
// (an area like a project). The item comes from any of the chosen workspaces.

import type { Item } from "@orbis/core/model";
import type { Repo } from "@orbis/sync";
import { ListFilter, X } from "lucide-react";
import { useState } from "react";
import { Input } from "../components/ui/input";
import { titleOf, useT } from "../i18n";
import { cn } from "../lib/utils";
import { ItemIcon } from "./item-look";
import { Button, Dialog, Seg } from "./primitives";
import { useReplicas } from "./Spaces";

/** `below`: everything below the item counts too, over all its parents. */
export interface Scope {
	space: string;
	id: string;
	below: boolean;
}

const SEARCH_HITS = 40;
const MAX_ROWS = 12;

/**
 * Whether a change to `doc` belongs to the scope. Walks up the parents, so a deleted item (no
 * longer in the index, but still with its parents) counts where it was.
 */
export function inScope(repo: Repo, doc: string, scope: Scope): boolean {
	if (doc === scope.id) return true;
	if (!scope.below) return false;
	const seen = new Set([doc]);
	const stack = [doc];
	while (stack.length) {
		for (const p of Object.keys(repo.get(stack.pop()!)?.parents ?? {})) {
			if (p === scope.id) return true;
			if (!seen.has(p)) {
				seen.add(p);
				stack.push(p);
			}
		}
	}
	return false;
}

/** The button that picks the item, or the chosen one with "only it / with everything below". */
export function ScopeFilter({
	spaces,
	value,
	onChange,
}: {
	spaces: { id: string; name: string }[];
	value: Scope | null;
	onChange: (scope: Scope | null) => void;
}) {
	const { t } = useT();
	const [picking, setPicking] = useState(false);
	const [repo] = useReplicas(value ? [value.space] : []);
	const item = value ? repo?.get(value.id) : undefined;
	const ix = repo?.index();
	const chip = "flex min-w-0 items-center gap-1.5 rounded-full border px-3 py-1 text-sm";
	return (
		<>
			{value ? (
				<div className="flex min-w-0 flex-wrap items-center gap-2">
					<span className={cn(chip, "border-focus bg-surface pr-1 text-fg")}>
						{item && ix && <ItemIcon item={item} ix={ix} size={13} />}
						<Button
							className="min-w-0 truncate hover:underline"
							onClick={() => setPicking(true)}
							title={t("activity.scope.change")}
							variant="plain"
						>
							{item ? titleOf(item, t) : "…"}
						</Button>
						<Button
							aria-label={t("activity.scope.clear")}
							className="tap rounded-full p-0.5 text-muted-foreground hover:bg-hover hover:text-fg"
							onClick={() => onChange(null)}
							title={t("activity.scope.clear")}
							variant="plain"
						>
							<X size={13} />
						</Button>
					</span>
					{/* also without live children: a deleted one's changes still count below it */}
					<Seg
						label={t("activity.scope.label")}
						onChange={(v) => onChange({ ...value, below: v === "below" })}
						options={(["only", "below"] as const).map((v) => ({
							value: v,
							label: t(`activity.scope.${v}`),
						}))}
						value={value.below ? "below" : "only"}
					/>
				</div>
			) : (
				<Button
					className={cn(chip, "border-line text-muted-foreground hover:bg-hover hover:text-fg")}
					onClick={() => setPicking(true)}
					variant="plain"
				>
					<ListFilter size={13} />
					{t("activity.scope.pick")}
				</Button>
			)}
			{picking && (
				<ScopePicker
					onClose={() => setPicking(false)}
					onPick={(space, id) => {
						setPicking(false);
						onChange({ space, id, below: value?.below ?? true });
					}}
					spaces={spaces}
				/>
			)}
		</>
	);
}

/** Recently changed items first, then search as you type, over all the given workspaces. */
function ScopePicker({
	spaces,
	onPick,
	onClose,
}: {
	spaces: { id: string; name: string }[];
	onPick: (space: string, id: string) => void;
	onClose: () => void;
}) {
	const { t } = useT();
	const repos = useReplicas(spaces.map((s) => s.id));
	const [q, setQ] = useState("");
	const [sel, setSel] = useState(0);
	const query = q.trim();
	const perSpace = repos.map((repo, n) =>
		(query ? repo.search(query, SEARCH_HITS) : repo.live()).map((item) => ({
			item,
			n,
		})),
	);
	// each workspace's hits are ranked by its own search: take them in turns
	const rows: { item: Item; n: number }[] = query
		? Array.from({ length: SEARCH_HITS }, (_, i) => perSpace.map((list) => list[i]))
				.flat()
				.filter((x) => !!x)
				.slice(0, MAX_ROWS)
		: perSpace
				.flat()
				.sort((a, b) => b.item.updated - a.item.updated)
				.slice(0, MAX_ROWS);
	const pick = (row?: (typeof rows)[number]) => row && onPick(spaces[row.n]!.id, row.item.id);
	return (
		<Dialog onClose={onClose} title={t("activity.scope.title")}>
			<Input
				autoFocus
				className="mb-2 focus:border-focus"
				onChange={(e) => {
					setQ(e.target.value);
					setSel(0);
				}}
				onKeyDown={(e) => {
					if (e.key === "ArrowDown") {
						e.preventDefault();
						setSel((s) => Math.min(rows.length - 1, s + 1));
					} else if (e.key === "ArrowUp") {
						e.preventDefault();
						setSel((s) => Math.max(0, s - 1));
					} else if (e.key === "Enter") {
						e.preventDefault();
						pick(rows[sel]);
					}
				}}
				placeholder={t("picker.search")}
				value={q}
			/>
			<div className="flex flex-col">
				{rows.map((row, i) => {
					const ix = repos[row.n]!.index();
					const path = ix.homePath(row.item.id);
					return (
						<Button
							className={cn(
								"flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm",
								i === sel && "bg-selected",
							)}
							key={`${row.n}:${row.item.id}`}
							onClick={() => pick(row)}
							onMouseEnter={() => setSel(i)}
							variant="plain"
						>
							<ItemIcon item={row.item} ix={ix} size={15} />
							<span className="min-w-0 flex-1 truncate">{titleOf(row.item, t)}</span>
							{(path.length > 0 || spaces.length > 1) && (
								<span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">
									{[spaces.length > 1 ? spaces[row.n]!.name : "", ix.pathText(path)]
										.filter(Boolean)
										.join(" · ")}
								</span>
							)}
						</Button>
					);
				})}
				{!rows.length && (
					<p className="px-2 py-2 text-sm text-muted-foreground">{t("picker.none")}</p>
				)}
			</div>
		</Dialog>
	);
}
