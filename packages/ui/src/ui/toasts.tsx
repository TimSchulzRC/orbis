// `notify` keeps one look for every notice: a sentence, and "Undo" or one other step.
import { toast } from "sonner";
import { Toaster } from "../components/ui/sonner";
import { tr } from "../i18n";

const PLAIN = 5000;
const WITH_ACTION = 7000; // a notice with "Undo" or "Open" stays longer

/** A short notice; `.undo` offers "Undo", `.action` another step ("Open"), `.busy` stays while work runs, `.error` says what failed. */
export function notify(text: string) {
	toast(text, { duration: PLAIN });
}
/**
 * "“Title” moved to the trash · Undo" – the same for every undo, and ⌘Z does it too. `agentStep`: a
 * step of an agent, which only the button undoes; its notice grows instead of repeating.
 */
notify.undo = (text: string, onUndo: () => void, agentStep?: string) => {
	const gone = (notice: { id: string | number }) => undos.delete(notice.id);
	const undo = () => {
		undos.delete(key);
		onUndo();
	};
	const key = toast(text, {
		id: agentStep && `agent:${agentStep}`,
		duration: WITH_ACTION,
		action: { label: tr("activity.undo"), onClick: undo },
		onAutoClose: gone,
		onDismiss: gone,
	});
	if (!agentStep) undos.set(key, undo);
};
/** The user's own steps that the notices on screen offer to undo, the newest last. */
const undos = new Map<string | number, () => void>();
/** Undoes the newest of the user's own steps that a notice still offers to; false when there is none. */
export function undoLast(): boolean {
	const last = [...undos].at(-1);
	if (!last) return false;
	const [key, undo] = last;
	undo();
	toast.dismiss(key);
	return true;
}
notify.action = (text: string, label: string, run: () => void) => {
	toast(text, { duration: WITH_ACTION, action: { label, onClick: run } });
};
/** While something takes its time: shown once it has taken `after` ms, gone when the answer's function is called. */
notify.busy = (text: string, after = 400): (() => void) => {
	let id: string | number | undefined;
	const timer = setTimeout(() => {
		id = toast(text, { duration: Number.POSITIVE_INFINITY });
	}, after);
	return () => {
		clearTimeout(timer);
		if (id !== undefined) toast.dismiss(id);
	};
};
notify.error = (text: string) => {
	toast.error(text, { duration: WITH_ACTION });
};

/** Sonner as it comes: top right, a close button, several stacked (spread out on hover), swiped away to the side. */
export function AppToaster() {
	return (
		<Toaster
			closeButton
			mobileOffset={{ top: "calc(16px + env(safe-area-inset-top))", left: 16, right: 16 }}
			offset={{ top: "calc(16px + env(safe-area-inset-top))", right: 16 }}
			position="top-right"
			// an open dialog makes the page behind it unclickable (pointer-events on the body): not the notices
			toastOptions={{
				classNames: { toast: "pointer-events-auto", error: "[&_[data-icon]]:text-destructive" },
			}}
		/>
	);
}
