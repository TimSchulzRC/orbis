// How the rows of the sidebar look: those of the tree and those of "Types". `touch`: the phone menu.

import { cn } from "../lib/utils";

/** Icons are larger in the phone menu. */
export const rowIconSize = (touch?: boolean) => (touch ? 17 : 15);

/** Where a row's icon starts: per level under the title of the row above (icon and gap). */
export const rowIndent = (depth: number, touch?: boolean) => 4 + depth * (rowIconSize(touch) + 4);

export const rowClass = (active: boolean, touch?: boolean) =>
	cn(
		"group/row relative flex items-center gap-1 rounded-lg pr-1",
		touch ? "py-2 text-[15px]" : "py-1 text-sm",
		active ? "bg-hover font-medium text-fg" : "text-muted-foreground hover:bg-hover hover:text-fg",
	);

/** The link covers the whole row (::after); only the buttons lie above it (`ROW_BUTTON`). */
export const ROW_LINK = "min-w-0 flex-1 truncate after:absolute after:inset-0 after:rounded-lg";
export const ROW_BUTTON = "relative z-10 hover:bg-surface-2";
