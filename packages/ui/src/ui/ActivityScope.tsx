// The activity page's filter by one entry: its own changes, or also those of everything below it
// (an area like a project). The entry comes from any of the chosen workspaces.

import type { Repo } from "@orbis/sync";
import { ListFilter, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { Space } from "../accounts";
import { Input } from "../components/ui/input";
import { titleOf, useT } from "../i18n";
import { cn } from "../lib/utils";
import { moveOnArrow } from "./arrow-keys";
import { findIn } from "./find-in";
import { ItemIcon } from "./item-look";
import { Button, Dialog, Seg } from "./primitives";
import { shortPath } from "./Row";
import { useReplicas } from "./Spaces";

export interface Scope {
	space: string;
	id: string;
	/** everything below the entry counts too */
	below: boolean;
}

const MAX_ROWS = 12;

/** Whether a change to `doc` belongs to the scope; a deleted entry counts where it was, as on the server. */
export function inScope(repo: Repo, doc: string, scope: Scope): boolean {
	const seen = new Set<string>();
	for (let id: string | undefined = doc; id && !seen.has(id); id = repo.get(id)?.place?.parent) {
		if (id === scope.id) return true;
		if (!scope.below) return false;
		seen.add(id);
	}
	return false;
}

/** The button that picks the entry; once picked its chip, and whether what is below it counts. `repo`: the scope's workspace. */
export function ScopeFilter({
	spaces,
	repo,
	value,
	onChange,
}: {
	spaces: Space[];
	repo: Repo;
	value: Scope | null;
	onChange: (scope: Scope | null) => void;
}) {
	const { t } = useT();
	const [picking, setPicking] = useState(false);
	const item = repo.get(value?.id);
	const chip = "flex min-w-0 items-center gap-1.5 rounded-full border px-3 py-1 text-sm";
	return (
		<>
			{value ? (
				<>
					<span className={cn(chip, "border-focus bg-surface pr-1.5 text-fg")}>
						{item && <ItemIcon item={item} ix={repo.index()} size={13} />}
						<Button
							className="min-w-0 truncate hover:underline"
							onClick={() => setPicking(true)}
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
					<Seg
						label={t("activity.scope.label")}
						onChange={(v) => onChange({ ...value, below: v === "below" })}
						options={(["only", "below"] as const).map((v) => ({
							value: v,
							label: t(`activity.scope.${v}`),
						}))}
						value={value.below ? "below" : "only"}
					/>
				</>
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

/** Recently changed entries first, then search as you type, over all the given workspaces. */
function ScopePicker({
	spaces,
	onPick,
	onClose,
}: {
	spaces: Space[];
	onPick: (space: string, id: string) => void;
	onClose: () => void;
}) {
	const { t } = useT();
	const repos = useReplicas(spaces.map((s) => s.id));
	const [q, setQ] = useState("");
	const [sel, setSel] = useState(0);
	const query = q.trim();
	const found = `${spaces.map((s) => s.id).join()} ${repos.map((r) => r.getVersion()).join()}`;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `found` stands for the workspaces and their data
	const rows = useMemo(() => findIn(repos, query, MAX_ROWS), [query, found]);
	const pick = (row?: (typeof rows)[number]) => row && onPick(spaces[row.n]!.id, row.item.id);
	return (
		<Dialog onClose={onClose} title={t("activity.scope.pick")}>
			<Input
				autoFocus
				className="mb-2"
				onChange={(e) => {
					setQ(e.target.value);
					setSel(0);
				}}
				onKeyDown={(e) => {
					if (moveOnArrow(e, rows.length, setSel) || e.key !== "Enter") return;
					e.preventDefault();
					pick(rows[sel]);
				}}
				placeholder={t("picker.search")}
				value={q}
			/>
			<div className="flex flex-col">
				{rows.map((row, i) => {
					const space = spaces[row.n]!;
					const ix = repos[row.n]!.index();
					const where = [
						spaces.length > 1 && space.name,
						shortPath(ix.ancestors(row.item.id), ix),
					].filter(Boolean);
					return (
						<Button
							className={cn(
								"flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm",
								i === sel && "bg-selected",
							)}
							key={`${space.id}/${row.item.id}`}
							onClick={() => pick(row)}
							onMouseEnter={() => setSel(i)}
							variant="plain"
						>
							<ItemIcon item={row.item} ix={ix} size={15} />
							<span className="min-w-0 flex-1 truncate">{titleOf(row.item, t)}</span>
							<span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">
								{where.join(" · ")}
							</span>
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
