// Query blocks in a body: ```query with a stored query (JSON) or its text form.
import type { Index } from "./graph";
import type { Lang } from "./i18n";
import type { QueryDef } from "./query";
import { parseQuery, printQuery } from "./query-text";

export const QUERY_FENCE = /^```query[ \t]*(.*)\n([\s\S]*?)^```[ \t]*$/gm;

export function stripQueryBlocks(body: string) {
	return body.includes("```") ? body.replace(QUERY_FENCE, "") : body;
}

/** Stored blocks are JSON; text form comes from typing by hand or from agents. */
export function readBlock(
	src: string,
	ix: Index,
): { def: QueryDef; errors: string[]; wasText: boolean } {
	const s = src.trim();
	if (s.startsWith("{")) {
		try {
			return { def: JSON.parse(s) as QueryDef, errors: [], wasText: false };
		} catch {
			/* fall through to text */
		}
	}
	const { def, errors } = parseQuery(s, ix);
	return { def, errors, wasText: true };
}

export function blockSource(def: QueryDef): string {
	return JSON.stringify(def);
}

export function queryFence(src: string): string {
	return `\`\`\`query\n${src}\n\`\`\``;
}

/** The fence info string of a query block (```query). */
export function isQueryInfo(info: string): boolean {
	return info === "query";
}

type Block = { from: number; to: number; src: string };

export function findBlocks(body: string): Block[] {
	const out: Block[] = [];
	for (const m of body.matchAll(QUERY_FENCE))
		out.push({
			from: m.index!,
			to: m.index! + m[0].length,
			src: `${m[1] ?? ""}\n${m[2] ?? ""}`.trim(),
		});
	// single-line form: ```query type:Task```
	const inline = /```query[ \t]+([^`\n]+)```/g;
	for (const m of body.matchAll(inline))
		if (!out.some((b) => m.index! >= b.from && m.index! < b.to))
			out.push({ from: m.index!, to: m.index! + m[0].length, src: m[1]!.trim() });
	return out.sort((a, b) => a.from - b.from);
}

/** Text-form blocks (from agents and fast typists) become the stored JSON. */
export function normalizeBlocks(body: string, ix: Index): string {
	return replaceBlocks(body, (b) => {
		const { def, wasText } = readBlock(b.src, ix);
		return wasText ? queryFence(blockSource(def)) : body.slice(b.from, b.to);
	});
}

/** For agents and the Markdown mirror. */
export function blocksAsText(body: string, lang: Lang, ix: Index): string {
	return replaceBlocks(body, (b) => queryFence(printQuery(readBlock(b.src, ix).def, lang, ix)));
}

/** Replaces each query block of the body with what `fn` returns for it. */
function replaceBlocks(body: string, fn: (b: Block) => string): string {
	const blocks = findBlocks(body);
	if (!blocks.length) return body;
	let out = "";
	let pos = 0;
	for (const b of blocks) {
		out += body.slice(pos, b.from) + fn(b);
		pos = b.to;
	}
	return out + body.slice(pos);
}
