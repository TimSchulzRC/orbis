import type { Item } from "@orbis/core/model";
import { isInInbox } from "@orbis/core/placement";
import { cascadeCount, trashRoots } from "@orbis/core/trash";
import { RotateCcw, Trash2 } from "lucide-react";
import { useDocumentTitle, useItemHref, useRepo } from "../hooks";
import { titleOf, useT } from "../i18n";
import { confirmAction, notify } from "../ui/feedback";
import { ItemIcon, RelTime } from "../ui/item-look";
import { Button, Empty } from "../ui/primitives";
import { SpaceFilter, SpaceScope, useReplicas } from "../ui/Spaces";
import { useSpaceChoice, useSpaceName } from "../ui/space-choice";

export function TrashView() {
	const { t } = useT();
	const { spaces, only, setOnly } = useSpaceChoice();
	const nameOf = useSpaceName();
	useDocumentTitle(t("nav.trash"));
	const repos = useReplicas(spaces.map((s) => s.id));
	const items = spaces
		.flatMap((s, n) => trashRoots(repos[n]!.records).map((item) => ({ item, space: s.id })))
		.sort((a, b) => b.item.updated - a.item.updated);
	const emptyAll = async () => {
		const sure = await confirmAction({
			title: t("trash.emptyConfirm"),
			body: t("trash.emptyHint", { count: items.length }),
			yes: t("trash.emptyAll"),
			danger: true,
		});
		if (!sure) return;
		const done = await Promise.all(repos.map((r) => r.purge({ all: true })));
		if (done.includes(false)) notify(t("trash.purgeFailed"));
	};
	return (
		<div className="page-read">
			<div className="flex items-center justify-between gap-3">
				<h1 className="mb-1 page-title">{t("nav.trash")}</h1>
				{items.length > 0 && (
					<Button onClick={emptyAll} variant="danger">
						<Trash2 size={14} /> {t("trash.emptyAll")}
					</Button>
				)}
			</div>
			<p className="mb-5 text-sm text-muted-foreground">{t("trash.intro")}</p>
			<SpaceFilter onChange={setOnly} value={only} />
			{items.length ? (
				<ul className="divide-y divide-line rounded-xl border border-line bg-surface">
					{items.map(({ item, space }) => (
						<li className="flex items-center gap-3 px-3 py-2" key={`${space}:${item.id}`}>
							<SpaceScope id={space}>
								<TrashRow item={item} space={nameOf(space)} />
							</SpaceScope>
						</li>
					))}
				</ul>
			) : (
				<Empty title={t("trash.empty")} />
			)}
		</div>
	);
}

/** `space`: the workspace's name, with several. */
function TrashRow({ item, space }: { item: Item; space?: string }) {
	const repo = useRepo();
	const itemHref = useItemHref();
	const { t } = useT();
	// where it was: the entries above it (so two of the same name can be told apart)
	const path: string[] = [];
	let id = item.place?.parent;
	for (let n = 0; id && n < 4; n++) {
		const place = repo.records.get(id);
		if (!place) break;
		path.unshift(titleOf(place, t));
		id = place.place?.parent;
	}
	const where = [space, path.join(" › ")].filter(Boolean).join(" · ");
	const children = cascadeCount(repo.records, item.id);
	const restore = () => {
		repo.restore(item.id);
		// say where it went once the index has it back
		setTimeout(() => {
			const ix = repo.index();
			const now = ix.get(item.id);
			const path = now ? ix.ancestors(item.id) : [];
			const title = titleOf(item, t);
			if (path.length) notify(t("trash.restoredUnder", { title, place: ix.pathText(path) }));
			else if (now && isInInbox(now, ix)) notify(t("trash.restoredInbox", { title }));
			else notify(t("trash.restored", { title }));
		}, 50);
	};
	const purge = async () => {
		const sure = await confirmAction({
			title: t("trash.purgeConfirm", { title: titleOf(item, t) }),
			body: t("trash.purgeHint"),
			yes: t("trash.purge"),
			danger: true,
		});
		if (sure && !(await repo.purge({ id: item.id }))) notify(t("trash.purgeFailed"));
	};
	return (
		<>
			<ItemIcon item={item} size={15} />
			<span className="flex min-w-0 flex-1 flex-col">
				<a className="truncate hover:underline" href={itemHref(item.id)}>
					{titleOf(item, t)}
				</a>
				{where && <span className="truncate text-xs text-muted-foreground">{where}</span>}
			</span>
			{children > 0 && (
				<span className="text-xs text-muted-foreground">
					{t("trash.withChildren", { count: children })}
				</span>
			)}
			<span className="text-xs text-muted-foreground">
				<RelTime ts={item.updated} />
			</span>
			<Button onClick={restore}>
				<RotateCcw size={14} /> {t("item.restore")}
			</Button>
			<Button
				aria-label={t("trash.purge")}
				className="px-2"
				onClick={purge}
				title={t("trash.purge")}
				variant="danger"
			>
				<Trash2 size={14} />
			</Button>
		</>
	);
}
