// Bytes as text, HTML without its tags, the readable strings of an Outlook message.

/** Text kept per file, in characters (on the server, beside the content: Blobs.text). */
export const TEXT_MAX = 100_000;

export const startsWith = (b: Uint8Array, sig: number[]) => sig.every((x, i) => b[i] === x);

/**
 * Bytes as text, or undefined when they are not text (NUL bytes, many control characters).
 * `cut`: the bytes end inside the file, a character at the end may be cut in half.
 */
export function decodeText(b: Uint8Array, cut = false): string | undefined {
	if (startsWith(b, [0xef, 0xbb, 0xbf])) return new TextDecoder("utf-8").decode(b.subarray(3));
	if (startsWith(b, [0xff, 0xfe])) return new TextDecoder("utf-16le").decode(b.subarray(2));
	if (startsWith(b, [0xfe, 0xff])) return new TextDecoder("utf-16be").decode(b.subarray(2));
	const sample = b.subarray(0, 8192);
	let control = 0;
	for (const x of sample) {
		if (x === 0) return undefined;
		if (x < 9 || (x > 13 && x < 32 && x !== 27)) control++;
	}
	if (control > sample.length / 100) return undefined;
	try {
		// streaming: a UTF-8 character cut at the end of what was read is held back, not an error
		return new TextDecoder("utf-8", { fatal: true }).decode(b, { stream: cut });
	} catch {
		return new TextDecoder("windows-1252").decode(b);
	}
}

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	auml: "ä",
	ouml: "ö",
	uuml: "ü",
	Auml: "Ä",
	Ouml: "Ö",
	Uuml: "Ü",
	szlig: "ß",
	euro: "€",
	ndash: "–",
	mdash: "—",
	hellip: "…",
};
export function decodeEntities(s: string): string {
	return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
		if (e[0] === "#") {
			const n =
				e[1] === "x" || e[1] === "X"
					? Number.parseInt(e.slice(2), 16)
					: Number.parseInt(e.slice(1), 10);
			return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
		}
		return ENTITIES[e] ?? m;
	});
}

/** An HTML page as its readable text: no scripts, styles, tags; blocks on their own lines. */
export function htmlText(html: string): string {
	const s = html
		.replace(/<!--[\s\S]*?-->/g, "")
		.replace(/<(script|style|head|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, "")
		.replace(
			/<(br|\/p|\/div|\/h[1-6]|\/li|\/tr|\/table|\/section|\/article|\/pre|\/blockquote|hr)\b[^>]*>/gi,
			"\n",
		)
		.replace(/<\/t[dh]\s*>/gi, "\t")
		.replace(/<[^>]*>/g, "");
	return decodeEntities(s)
		.split("\n")
		.map((l) => l.replace(/[ \t ]+/g, (w) => (w.includes("\t") ? "\t" : " ")).trim())
		.join("\n");
}

/** Readable runs in an Outlook message (OLE file), which stores its body and headers as UTF-16. */
export function oleStrings(b: Uint8Array): string {
	const out: string[] = [];
	const seen = new Set<string>();
	const add = (s: string) => {
		const t = s.trim();
		if (t.length >= 6 && /[a-zA-Zäöü]{3}/.test(t) && !seen.has(t)) {
			seen.add(t);
			out.push(t);
		}
	};
	let run = "";
	for (let i = 0; i + 1 < b.length; i += 2) {
		const c = b[i]! | (b[i + 1]! << 8);
		if ((c >= 32 && c < 0xd800 && c !== 0xfffd) || c === 10 || c === 13 || c === 9)
			run += String.fromCharCode(c);
		else {
			add(run);
			run = "";
		}
	}
	add(run);
	return out.join("\n");
}
