// Elements and Lucide icons for the editor's own DOM (menus, handles, toolbar), which is not React.
import type { ComponentType } from "react";
import { escapeHtml } from "../text";

type IconNode = [string, Record<string, string>][];
const cache = new Map<unknown, IconNode>();

/** Reads the shapes off the lucide-react component without rendering it. */
function nodeOf(icon: unknown): IconNode {
	let node = cache.get(icon);
	if (!node) {
		const el = (
			icon as {
				render?: (
					p: object,
					r: null,
				) => { props?: { icon?: { node?: IconNode }; iconNode?: IconNode } };
			}
		).render?.({}, null);
		node = el?.props?.icon?.node ?? el?.props?.iconNode ?? [];
		cache.set(icon, node);
	}
	return node;
}

/** An element with its class and content; undefined, false and "" add nothing. */
export function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className: string,
	...content: (Node | string | false | undefined)[]
): HTMLElementTagNameMap[K] {
	const element = document.createElement(tag);
	if (className) element.className = className;
	for (const c of content) if (c) element.append(c);
	return element;
}

export function svgIcon(icon: ComponentType<{ size?: number }>, size = 16): Element {
	const shapes = nodeOf(icon)
		.map(
			([tag, attrs]) =>
				`<${tag} ${Object.entries(attrs)
					.filter(([k]) => k !== "key")
					.map(([k, v]) => `${k}="${escapeHtml(String(v))}"`)
					.join(" ")}/>`,
		)
		.join("");
	const template = document.createElement("template");
	template.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shapes}</svg>`;
	return template.content.firstElementChild!;
}

export function iconButton(
	icon: ComponentType<{ size?: number }>,
	label: string,
	className: string,
): HTMLButtonElement {
	const button = el("button", className, svgIcon(icon));
	button.type = "button";
	button.title = label;
	button.setAttribute("aria-label", label);
	return button;
}
