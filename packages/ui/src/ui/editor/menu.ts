// Menus for the editor's own DOM, which is not React.
import type { ComponentType } from "react";
import { el, svgIcon } from "./dom";

export interface MenuEntry {
	label: string;
	icon?: ComponentType<{ size?: number }>;
	color?: string;
	active?: boolean;
	danger?: boolean;
	hint?: string;
	run: () => void;
}

/** Closes the menu shown right now: there is one at a time. */
let closeOpen: (() => void) | null = null;

/** Menus keep this many px away from the window's edges. */
const EDGE = 8;

/** Shows `box` over the page until the returned function, another menu or a click elsewhere closes it. */
function popup(box: HTMLElement, onClose: () => void) {
	document.body.append(box);
	const close = () => {
		if (!box.isConnected) return;
		box.remove();
		document.removeEventListener("mousedown", outside, true);
		closeOpen = null;
		onClose();
	};
	const outside = (e: MouseEvent) => !box.contains(e.target as Node) && close();
	setTimeout(() => document.addEventListener("mousedown", outside, true));
	closeOpen = close;
	return close;
}

const leftInWindow = (left: number, width: number) =>
	`${Math.max(EDGE, Math.min(left, innerWidth - width - EDGE))}px`;

/** The place goes below the label: two entries with one title differ there. */
export function menuRow(
	row: Pick<MenuEntry, "label" | "icon" | "hint"> & { place?: string },
	iconSize = 16,
) {
	const label = el("span", "cm-menu-label", row.label);
	const button = el(
		"button",
		"cm-menu-row",
		row.icon && el("span", "cm-menu-icon", svgIcon(row.icon, iconSize)),
		row.place ? el("span", "cm-menu-lines", label, el("span", "cm-menu-place", row.place)) : label,
		row.hint !== undefined && el("span", "cm-menu-hint", row.hint),
	);
	button.type = "button";
	return button;
}

/** With `maxRows` a longer list scrolls, half of the next row showing that there is more. */
export function showMenu(
	at: { left: number; top: number },
	sections: { title?: string; entries: MenuEntry[] }[],
	onClose?: () => void,
	maxRows?: number,
) {
	closeOpen?.();
	const box = el("div", "cm-menu");
	box.setAttribute("role", "menu");
	const rows: HTMLButtonElement[] = [];
	sections.forEach((section, i) => {
		if (i > 0) box.append(el("div", "cm-menu-sep"));
		if (section.title) box.append(el("div", "cm-menu-title", section.title));
		for (const entry of section.entries) {
			const row = menuRow(entry);
			row.setAttribute("role", "menuitem");
			row.classList.toggle("danger", !!entry.danger);
			row.classList.toggle("active", !!entry.active);
			if (entry.color)
				row.querySelector<HTMLElement>(".cm-menu-icon")?.style.setProperty("color", entry.color);
			row.addEventListener("mousedown", (e) => e.preventDefault());
			row.addEventListener("click", () => {
				close();
				entry.run();
			});
			rows.push(row);
			box.append(row);
		}
	});
	let index = -1;
	const focus = (i: number) => {
		index = (i + rows.length) % rows.length;
		rows[index]!.focus();
	};
	const key = (e: KeyboardEvent) => {
		if (e.key === "Escape") close();
		else if (e.key === "ArrowDown") focus(index + 1);
		else if (e.key === "ArrowUp") focus(index - 1);
		else return;
		e.preventDefault();
	};
	document.addEventListener("keydown", key, true);
	const close = popup(box, () => {
		document.removeEventListener("keydown", key, true);
		onClose?.();
	});
	const cut = maxRows ? rows[maxRows] : undefined;
	if (cut) box.style.maxHeight = `${cut.offsetTop + cut.offsetHeight / 2}px`;
	const rect = box.getBoundingClientRect();
	box.style.left = leftInWindow(at.left, rect.width);
	// no room below: open above instead
	const fitsBelow = at.top + rect.height <= innerHeight - EDGE;
	box.style.top = `${fitsBelow ? at.top : Math.max(EDGE, at.top - rect.height - 32)}px`;
	return { focusFirst: () => focus(0) };
}

/** Resolves the text on Enter, null on Escape or a click elsewhere. */
export function askText(
	at: { left: number; top: number },
	value: string,
	label: string,
): Promise<string | null> {
	closeOpen?.();
	return new Promise((resolve) => {
		const input = el("input", "cm-ask-input framed");
		input.value = value;
		input.setAttribute("aria-label", label);
		input.placeholder = label;
		const box = el("div", "cm-menu cm-ask", input);
		let result: string | null = null;
		const close = popup(box, () => resolve(result));
		box.style.left = leftInWindow(at.left, box.offsetWidth);
		box.style.top = `${at.top}px`;
		input.addEventListener("keydown", (e) => {
			if (e.key !== "Enter" && e.key !== "Escape") return;
			e.preventDefault();
			if (e.key === "Enter") result = input.value;
			close();
		});
		input.focus();
		input.select();
	});
}
