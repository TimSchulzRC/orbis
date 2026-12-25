// Deleting an entry, from its page or the sidebar. With entries below, it asks what becomes of them.

import type { Item } from "@orbis/core/model";
import { wouldBeInInbox } from "@orbis/core/typeops";
import type { Repo } from "@orbis/sync";
import { leavePage, useRepo } from "../hooks";
import { titleOf, useT } from "../i18n";
import { ItemIcon } from "./item-look";
import { Button, Dialog } from "./primitives";

function removeAndLeave(repo: Repo, id: string, withChildren: boolean, leave: boolean) {
	repo.remove(id, withChildren ? "trash" : "inbox");
	if (leave) leavePage();
}

/**
 * With entries below, the dialog asks first. `leave`: the item is the open page,
 * which then goes back. True when it went to the trash right away.
 */
export function deleteOrAsk(repo: Repo, id: string, ask: () => void, leave = true): boolean {
	if (repo.index().descendants(id).size) {
		ask();
		return false;
	}
	removeAndLeave(repo, id, false, leave);
	return true;
}

/** What lies below: delete it too, or let it lose its place. */
export function DeleteDialog({
	item,
	onClose,
	leave = true,
}: {
	item: Item;
	onClose: () => void;
	leave?: boolean;
}) {
	const repo = useRepo();
	const ix = repo.index();
	const { t } = useT();
	const below = [...ix.descendants(item.id)];
	const finish = (withChildren: boolean) => {
		removeAndLeave(repo, item.id, withChildren, leave);
		onClose();
	};
	// Kept children lose this place; whether they land in the inbox is the inbox's own query.
	const untyped = wouldBeInInbox(ix, below, (i) => i, [{ ...item, deleted: true }]);
	return (
		<Dialog onClose={onClose} title={t("delete.title", { title: titleOf(item, t) })}>
			<p className="text-sm">{t("delete.children", { count: below.length })}</p>
			{untyped > 0 && (
				<p className="mt-1 text-sm text-muted-foreground">
					{t("delete.toInbox", { count: untyped })}
				</p>
			)}
			<ul className="mt-3 max-h-48 space-y-0.5 overflow-y-auto">
				{below.slice(0, 30).map((c) => (
					<li className="flex items-center gap-1.5 text-sm text-muted-foreground" key={c}>
						<ItemIcon item={ix.get(c)!} size={13} /> {titleOf(ix.get(c)!, t)}
					</li>
				))}
			</ul>
			<div className="mt-4 flex justify-end gap-2">
				<Button onClick={() => finish(false)} variant="outline">
					{t("delete.keep")}
				</Button>
				<Button onClick={() => finish(true)} variant="danger">
					{t("delete.all", { count: below.length + 1 })}
				</Button>
			</div>
		</Dialog>
	);
}
