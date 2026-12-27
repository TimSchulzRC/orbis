// Taking a step back, or bringing it back.

import type { Ops } from "../ops";
import { lastStep, redoStep, undoStep } from "../undo";

/** Without `step`: the last one of `origin`. */
export function undo(
	ops: Ops,
	{ step, redo = false }: { step?: string; redo?: boolean },
	origin: string,
	touched: Set<string>,
): string {
	const { store } = ops;
	const r = (redo ? redoStep : undoStep)(store, step ?? lastStep(store, origin, redo), origin);
	const ids = [...r.changed, ...r.trashed];
	for (const id of [...ids, ...r.kept.map((k) => k.doc)]) touched.add(id);
	const items = ids.flatMap((id) => store.records.get(id) ?? []);
	const name = (id: string) => `"${store.records.get(id)?.title}"`;
	const fields = r.kept.map((k) => `${name(k.doc)} ${k.field.replace(/^\w+[.:]?\w*:/, "")}`);
	return [
		`${redo ? "Redone" : "Undone"} step ${r.undid}${items.length ? ":" : " – nothing to change."}`,
		items.length && ops.lines(items.filter((i) => !i.deleted)),
		r.trashed.length && `To the trash (created in that step): ${r.trashed.map(name).join(", ")}`,
		fields.length &&
			`Kept newer values (changed again after that step): ${[...new Set(fields)].join(", ")}`,
		`(step ${r.step} – ${redo ? "undo with undo" : "redo with undo redo: true"})`,
	]
		.filter((line) => typeof line === "string")
		.join("\n");
}
