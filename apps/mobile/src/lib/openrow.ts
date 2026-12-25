// The list row a swipe has opened: only one at a time, and scrolling the list closes it.

let close: (() => void) | null = null;

export function rowOpens(closeRow: () => void) {
	if (close !== closeRow) close?.();
	close = closeRow;
}

export function closeOpenRow() {
	close?.();
	close = null;
}
