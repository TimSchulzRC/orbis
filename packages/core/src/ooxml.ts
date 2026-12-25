// The XML inside Office files (docx, xlsx, pptx, OpenDocument), read without a DOM: its tags and
// texts one after the other, and an Excel workbook's shared strings.

export interface XmlToken {
	/** A tag's name with its prefix; undefined for a text. */
	tag?: string;
	close?: boolean;
	self?: boolean;
	attrs?: string;
	text?: string;
}

/** One tag (1: "/", 2: name, 3: attributes, 4: "/"), CDATA (5), comment or declaration, or text (6). */
export const XML_TOKEN =
	/<(\/?)([\w:.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>]*>|([^<]+)/g;

/** Walks the tags and texts of a document; `decode` replaces a text's entities. */
export function* xmlTokens(xml: string, decode: (text: string) => string): Generator<XmlToken> {
	for (const m of xml.matchAll(XML_TOKEN)) {
		if (m[2]) yield { tag: m[2], close: !!m[1], self: !!m[4], attrs: m[3] };
		else if (m[5] !== undefined) yield { text: m[5] };
		else if (m[6] !== undefined) yield { text: decode(m[6]) };
	}
}

/** A text with its entities replaced: "&#228;" and those `named` knows; any other stays as it is. */
export function replaceEntities(s: string, named: (name: string) => string | undefined): string {
	if (!s.includes("&")) return s;
	return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
		if (e[0] !== "#") return named(e) ?? m;
		const n = /^#x/i.test(e) ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
		return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
	});
}

/** A tag's name without its prefix: "x:row" is "row". */
export const localName = (tag: string) => tag.slice(tag.indexOf(":") + 1);

/** The texts of a workbook's sharedStrings.xml, which its cells name by their index. */
export function sharedStrings(xml: string, decode: (text: string) => string): string[] {
	const out: string[] = [];
	let cur: string | undefined;
	let inT = 0;
	let rph = 0; // phonetic runs are not part of the value
	for (const t of xmlTokens(xml, decode)) {
		const tag = t.tag && localName(t.tag);
		if (t.text !== undefined) {
			if (cur !== undefined && inT && !rph) cur += t.text;
		} else if (tag === "si") {
			if (t.close) {
				out.push(cur ?? "");
				cur = undefined;
			} else if (t.self) out.push("");
			else cur = "";
		} else if (tag === "t" && !t.self) inT += t.close ? -1 : 1;
		else if (tag === "rPh" && !t.self) rph += t.close ? -1 : 1;
	}
	return out;
}
