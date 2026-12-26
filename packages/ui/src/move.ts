// Moving an item (and what lies below it) to another workspace. The originals go to the
// source's trash, so each workspace keeps its own undo.

import { drawingImages } from "@orbis/core/drawing";
import { SETTINGS_ID } from "@orbis/core/model";
import { sidebarRoots } from "@orbis/core/placement";
import { keyBetween } from "@orbis/core/sortkey";
import { copyToWorkspace, type MovePlan, movedItems, planMove } from "@orbis/core/transfer";
import { deleteItem } from "@orbis/core/trash";
import type { Repo } from "@orbis/sync";
import { replica, spaceById } from "./accounts";
import { openItem } from "./hooks";
import { titleOf, tr } from "./i18n";
import type { Replica } from "./replicas";
import { confirmAction, notify } from "./ui/feedback";

class MoveError extends Error {}

const READY_TIMEOUT_MS = 10_000;
const READY_POLL_MS = 100;

/** Caught up with the server so its types are known; offline with local data is enough too. */
async function ready(repo: Repo): Promise<boolean> {
	for (let waited = 0; waited < READY_TIMEOUT_MS; waited += READY_POLL_MS) {
		if (repo.status.synced || (repo.status.loaded && !repo.status.online && repo.hasData))
			return true;
		await new Promise((res) => setTimeout(res, READY_POLL_MS));
	}
	return false;
}

async function checkTarget(dst: Repo) {
	if (!(await ready(dst))) throw new MoveError("unreachable");
	// its later setup would add the shipped types a second time next to the moved ones
	if (!dst.get(SETTINGS_ID)) throw new MoveError("setup");
}

/** Before the items, or the copy would show "file missing". */
async function copyContents(items: ReturnType<typeof movedItems>, src: Replica, dst: Replica) {
	for (const it of items) {
		const f = it.file;
		if (!f) continue;
		for (const [hash, derived] of [
			[f.hash, false],
			[f.display, true],
			[f.thumb, true],
		] as const) {
			if (!hash) continue;
			const blob = await src.files.content(hash);
			if (!blob && !derived) throw new MoveError("file");
			if (blob) await dst.files.adopt(hash, blob, derived ? "preview.webp" : f.name, derived);
		}
	}
	// the images in a note's drawings: the other workspace could never fetch one from here later
	for (const hash of new Set(items.flatMap((it) => drawingImages(it.drawings)))) {
		const blob = await src.files.content(hash);
		if (!blob) throw new MoveError("file");
		await dst.files.adopt(hash, blob, "drawing-image", false);
	}
}

async function planToSpace(id: string, from: string, to: string): Promise<MovePlan> {
	const dst = replica(to).repo;
	await checkTarget(dst);
	return planMove(replica(from).repo.index(), id, dst.index());
}

/**
 * Without `parent` a pinned item stays pinned (at the end), any other lands without a place.
 * Returns the new id in `to`.
 */
async function moveToSpace(id: string, from: string, to: string, parent?: string): Promise<string> {
	const src = replica(from);
	const dst = replica(to);
	await checkTarget(dst.repo);
	await copyContents(movedItems(src.repo.index(), id), src, dst);
	const ix = dst.repo.index();
	const keepPinned = !parent && src.repo.get(id)?.pinned;
	const pinned = keepPinned ? keyBetween(sidebarRoots(ix).at(-1)?.pinned ?? null, null) : undefined;
	const moved = copyToWorkspace(
		src.repo.index(),
		id,
		{ w: dst.repo.writer, ix, author: dst.repo.author },
		{ parent, pinned },
		src.repo.origin,
		(id) => src.repo.getDoc(id),
	);
	deleteItem(src.repo.writer, src.repo.index(), id);
	return moved.ids.get(id)!;
}

/** What changes when the page moves to `workspace`, one line each. */
function previewLines(plan: MovePlan, from: string, workspace: string) {
	return [
		plan.items > 1 &&
			tr(plan.files ? "move.preview.itemsFiles" : "move.preview.items", {
				count: plan.items,
				files: plan.files,
			}),
		plan.copiedTypes.length &&
			tr("move.preview.types", {
				count: plan.copiedTypes.length,
				names: plan.copiedTypes.join(", "),
				workspace,
			}),
		plan.freeProps.length &&
			tr("move.preview.free", { count: plan.freeProps.length, names: plan.freeProps.join(", ") }),
		plan.droppedLinks &&
			tr("move.preview.links", { count: plan.droppedLinks, from: spaceById(from)?.name ?? "" }),
	].filter(Boolean);
}

/**
 * Asks first if something changes on the way (a type copied, values that become free properties,
 * links left behind). The moved item's id there, unless it stayed.
 */
export async function moveTo(
	id: string,
	from: string,
	to: string,
	parent?: string,
): Promise<string | undefined> {
	const workspace = spaceById(to)?.name ?? "";
	try {
		const plan = await planToSpace(id, from, to);
		if (plan.copiedTypes.length || plan.freeProps.length || plan.droppedLinks) {
			const lines = previewLines(plan, from, workspace);
			const item = replica(from).repo.get(id);
			const title = item ? titleOf(item) : tr("untitled");
			if (
				!(await confirmAction({
					title: tr("move.preview.title", { title, workspace }),
					body: lines.map((l) => `– ${l}`).join("\n"),
					yes: tr("move.confirm"),
				}))
			)
				return;
		}
		const moved = await moveToSpace(id, from, to, parent);
		notify.action(tr("move.done", { workspace }), tr("move.open"), () =>
			openItem(moved, { space: to }),
		);
		return moved;
	} catch (e) {
		notify(
			e instanceof MoveError ? tr(`move.error.${e.message}`) : String((e as Error).message ?? e),
		);
	}
}
