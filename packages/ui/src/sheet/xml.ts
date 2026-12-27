// The workbook's XML parts: entities, attributes and elements, found by patterns. Element names
// match with any prefix ("x:font" is a font).

import { replaceEntities } from "@orbis/core/ooxml";

const ENTITIES = new Map(Object.entries({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }));
export const decode = (s: string) => replaceEntities(s, (name) => ENTITIES.get(name.toLowerCase()));

const attrPatterns = new Map<string, RegExp>();

/** An attribute's value; `name` with its prefix, if it has one. */
export function attr(attrs: string | undefined, name: string): string | undefined {
	if (!attrs) return undefined;
	let re = attrPatterns.get(name);
	if (!re) {
		re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`);
		attrPatterns.set(name, re);
	}
	const m = re.exec(attrs);
	return m ? decode(m[2] ?? m[3] ?? "") : undefined;
}

/** An attribute in double quotes found by `indexOf`, for the many cells of a sheet. */
export function quickAttr(attrs: string | undefined, name: string): string | undefined {
	if (!attrs) return undefined;
	const start = ` ${name}="`;
	const at = attrs.indexOf(start);
	if (at < 0) return attrs.includes(`${name}=`) ? attr(attrs, name) : undefined;
	return attrs.slice(at + start.length, attrs.indexOf('"', at + start.length));
}

/** An attribute that says yes. */
export const isOn = (value: string | undefined) => value === "1" || value === "true";

const PREFIX = "(?:\\w+:)?";

/** The attributes of every start tag `name`. */
export const tags = (xml: string, name: string): string[] =>
	Array.from(xml.matchAll(new RegExp(`<${PREFIX}${name}\\b([^>]*)>`, "g")), (m) => m[1]!);

/** The attributes of the first tag `name`; undefined when there is none. */
export const firstTag = (xml: string, name: string): string | undefined =>
	new RegExp(`<${PREFIX}${name}\\b([^>]*)>`).exec(xml)?.[1];

/** Every element `name`: its attributes and what is inside. */
export const elements = (xml: string, name: string): { attrs: string; inner: string }[] =>
	Array.from(
		xml.matchAll(
			new RegExp(`<${PREFIX}${name}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${PREFIX}${name}>)`, "g"),
		),
		(m) => ({ attrs: m[1]!, inner: m[2] ?? "" }),
	);

/** What is inside the first element `name`; empty when there is none. */
export const inside = (xml: string, name: string): string => elements(xml, name)[0]?.inner ?? "";

/** Excel's escaped characters in strings: "_x000D_" is a carriage return. */
export const unescapeX = (s: string) =>
	s.includes("_x")
		? s.replace(/_x([0-9a-fA-F]{4})_/g, (_, h: string) =>
				String.fromCharCode(Number.parseInt(h, 16)),
			)
		: s;
