import { newId } from "@orbis/core/model";
import type * as Y from "yjs";

/** Typing into the same text continues its undo step while pauses stay shorter than this. */
const TYPING_GAP_MS = 120_000;

/**
 * One user action is one step, the undo unit. Changes in the same tick belong together (a delete
 * with its cascade, a rename with its links), and so does typing into one text.
 */
export class Steps {
	private current: { id: string; at: number; doc: string; typing: boolean } | null = null;
	private sameTick = false;

	/** Is the current step typing, so more of it may follow? */
	get typing(): boolean {
		return !!this.current?.typing;
	}

	/** The id of the step a change belongs to. */
	of(docId: string, tr: Y.Transaction): string {
		const body: unknown = tr.doc.getText("body");
		const meta: unknown = tr.doc.getMap("meta");
		const typing = [...tr.changed].every(
			([t, keys]) => t === body || (t === meta && [...keys].every((k) => k === "updated")),
		);
		const now = Date.now();
		const prev = this.current;
		const keepsTyping =
			typing && prev?.typing && prev.doc === docId && now - prev.at < TYPING_GAP_MS;
		const step =
			prev && (this.sameTick || keepsTyping)
				? prev
				: { id: `s${newId()}`, at: now, doc: docId, typing };
		step.at = now;
		if (step.doc !== docId) step.typing = false;
		this.current = step;
		if (!this.sameTick) {
			this.sameTick = true;
			queueMicrotask(() => (this.sameTick = false));
		}
		return step.id;
	}

	/**
	 * Runs `fn` as a step of its own: not joined to typing just before, and typing right after
	 * starts a new one. Returns its id, undefined if nothing changed.
	 */
	own(fn: () => void): string | undefined {
		this.current = null;
		fn();
		const step = this.current as { id: string; typing: boolean } | null;
		if (step) step.typing = false;
		return step?.id;
	}
}
