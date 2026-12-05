// A recorded meeting as text in its note: the transcript grows below its heading while the meeting
// runs (each line said, with the time since the start and who said it), the summary goes on top
// when it ends. What the user writes into the note meanwhile stays where it is.

export interface MeetingSummary {
	overview: string;
	points: string[];
	decisions: string[];
	tasks: string[];
}

/** One stretch of speech: "me" from the microphone, "others" from the Mac's sound. */
export interface MeetingLine {
	source: "me" | "others";
	/** seconds since the start */
	start: number;
	end: number;
	text: string;
}

/** The words of the note, in its language. */
export interface MeetingLabels {
	me: string;
	others: string;
	transcript: string;
	summary: string;
	points: string;
	decisions: string;
	tasks: string;
	notes: string;
}

/** "0:42", "12:05", "1:02:03" */
export function clock(seconds: number): string {
	const s = Math.max(0, Math.floor(seconds));
	const two = (n: number) => String(n).padStart(2, "0");
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

const speaker = (line: MeetingLine, labels: MeetingLabels) =>
	line.source === "me" ? labels.me : labels.others;

/** The transcript as the model reads it: one line each, "[0:42] Me: …". */
export function transcriptText(lines: MeetingLine[], labels: MeetingLabels): string {
	return lines
		.toSorted((a, b) => a.start - b.start)
		.map((l) => `[${clock(l.start)}] ${speaker(l, labels)}: ${l.text}`)
		.join("\n");
}

export const transcriptHeading = (labels: MeetingLabels) => `## ${labels.transcript}`;

/** The body of a new meeting note: room for one's own notes above, the transcript below. */
export const meetingBody = (labels: MeetingLabels) => `${transcriptHeading(labels)}\n\n`;

/** The paragraph written last: it grows while the same source goes on speaking. */
export interface Paragraph {
	source: MeetingLine["source"];
	start: number;
	end: number;
	/** its text in the body, without the line break after it */
	text: string;
}

/** A new paragraph (with its time) at least this often, and after a pause this long. */
const PARAGRAPH_SECONDS = 45;
const PAUSE_SECONDS = 20;

/** Recognized text can start with the end of the sentence before (". Gut, dann …"). */
const CLOSING = /^[.,;:!?…]/;

/**
 * Where `line` goes in `body` and what is inserted there: at the end of the last paragraph when
 * it is the same source speaking on and that paragraph still ends the body, else as a new one.
 * Punctuation it starts with joins the text before it; a new paragraph leaves it out.
 */
export function appendLine(
	body: string,
	line: MeetingLine,
	last: Paragraph | null,
	labels: MeetingLabels,
): { at: number; insert: string; paragraph: Paragraph | null } {
	if (
		last &&
		last.source === line.source &&
		line.start - last.end < PAUSE_SECONDS &&
		line.start - last.start < PARAGRAPH_SECONDS &&
		body.endsWith(`${last.text}\n`)
	) {
		const insert = CLOSING.test(line.text) ? line.text : ` ${line.text}`;
		return {
			at: body.length - 1,
			insert,
			paragraph: { ...last, end: line.end, text: last.text + insert },
		};
	}
	const words = line.text.replace(/^[.,;:!?…\s]+/, "");
	if (!words) return { at: body.length, insert: "", paragraph: last };
	const text = `**${clock(line.start)} ${speaker(line, labels)}:** ${words}`;
	const gap = body === "" || body.endsWith("\n\n") ? "" : body.endsWith("\n") ? "\n" : "\n\n";
	return {
		at: body.length,
		insert: `${gap}${text}\n`,
		paragraph: { source: line.source, start: line.start, end: line.end, text },
	};
}

export function summaryMarkdown(s: MeetingSummary, labels: MeetingLabels): string {
	const list = (title: string, items: string[], prefix = "- ") =>
		items.length ? [`### ${title}`, "", ...items.map((i) => prefix + i.trim()), ""] : [];
	return [
		`## ${labels.summary}`,
		"",
		s.overview.trim(),
		"",
		...list(labels.points, s.points),
		...list(labels.decisions, s.decisions),
		...list(labels.tasks, s.tasks, "- [ ] "),
	].join("\n");
}

/**
 * The summary goes on top. What the user wrote above the transcript follows it, under a heading of
 * its own unless it starts with one.
 */
export function placeSummary(
	body: string,
	summary: MeetingSummary,
	labels: MeetingLabels,
): { at: number; insert: string } {
	const heading = transcriptHeading(labels);
	const end = body.startsWith(heading) ? 0 : body.indexOf(`\n${heading}`);
	const notes = (end < 0 ? body : body.slice(0, end)).trim();
	const notesHeading = notes && !notes.startsWith("#") ? `## ${labels.notes}\n\n` : "";
	return { at: 0, insert: `${summaryMarkdown(summary, labels)}\n${notesHeading}` };
}

/** The lines as the transcript's paragraphs, in order of time, as appendLine writes them. */
export function transcriptBlock(lines: MeetingLine[], labels: MeetingLabels): string {
	let text = "";
	let last: Paragraph | null = null;
	for (const line of lines.toSorted((a, b) => a.start - b.start)) {
		const next = appendLine(text, line, last, labels);
		text = text.slice(0, next.at) + next.insert + text.slice(next.at);
		last = next.paragraph;
	}
	return text;
}

/** A paragraph of the transcript: "**0:42 Me:** …", in whatever language it was written. */
const SAID = /^\*\*\d+(?::\d\d){1,2} [^*\n]+:\*\*/;

/** Where `heading` (a line "## …") stands in the body, each time; the section ends at the next "# " or "## ". */
function sections(body: string, heading: string) {
	const found: { from: number; heading: number; to: number }[] = [];
	let at = body.startsWith(`${heading}\n`) ? 0 : body.indexOf(`\n${heading}\n`) + 1;
	while (at > 0 || (at === 0 && body.startsWith(`${heading}\n`) && !found.length)) {
		const next = body.slice(at + heading.length).search(/\n#{1,2} /);
		found.push({
			from: at,
			heading: heading.length,
			to: next < 0 ? body.length : at + heading.length + next + 1,
		});
		at = body.indexOf(`\n${heading}\n`, at + heading.length) + 1;
	}
	return found;
}

/** Its headings in the note's language and in every other (the app's may have changed since). */
const headings = (labels: MeetingLabels, known: MeetingLabels[], of: "summary" | "transcript") => [
	...new Set([labels, ...known].map((l) => `## ${l[of]}`)),
];

/** The section that is the summary: the first one under a summary heading (it was put on top). */
function summarySection(body: string, labels: MeetingLabels, known: MeetingLabels[]) {
	return headings(labels, known, "summary")
		.flatMap((h) => sections(body, h))
		.toSorted((a, b) => a.from - b.from)[0];
}

/** The section that is the transcript: the first with lines said in it, else the first at all. */
function transcriptSection(body: string, labels: MeetingLabels, known: MeetingLabels[]) {
	const all = headings(labels, known, "transcript")
		.flatMap((h) => sections(body, h))
		.toSorted((a, b) => a.from - b.from);
	const said = (s: (typeof all)[number]) =>
		body
			.slice(s.from + s.heading, s.to)
			.split(/\n{2,}/)
			.some((p) => SAID.test(p.trim()));
	return all.find(said) ?? all[0];
}

/** Where the transcript's section starts in the body (its heading), or -1. */
export function transcriptStart(body: string, labels: MeetingLabels, known: MeetingLabels[] = []) {
	return transcriptSection(body, labels, known)?.from ?? -1;
}

/**
 * The body for a recording transcribed again: the lines said make way for `lines`, under the
 * transcript's heading in the language of `labels`. Lines said are taken out wherever they went
 * after that heading (a heading written meanwhile gets those said after it); every other line
 * stays as it was: one's own notes and sections, the recording, lines written into the transcript.
 * The summary stays until a new one replaces it (replaceSummary). `known`: the labels in the app's
 * other languages, for a note written in one of them.
 */
export function replaceTranscript(
	body: string,
	lines: MeetingLine[],
	labels: MeetingLabels,
	known: MeetingLabels[] = [],
) {
	const block = transcriptBlock(lines, labels).trimEnd().split("\n");
	const heading = transcriptHeading(labels);
	const own = transcriptSection(body, labels, known);
	if (!own) return `${body.trimEnd()}\n\n${heading}\n\n${block.join("\n")}\n`;
	// after the heading, line by line; [0] is what follows the heading on its line (nothing)
	const after = body.slice(own.from + own.heading).split("\n");
	const end = after.findIndex((l, i) => i > 0 && /^#{1,2} /.test(l));
	const inside = end < 0 ? after.length : end;
	const first = after.findIndex((l, i) => i < inside && SAID.test(l));
	const at = first < 0 ? inside : first;
	const out: string[] = [];
	let place = -1;
	for (let i = 0; i < after.length; i++) {
		if (i === at) place = out.length;
		if (!SAID.test(after[i]!)) {
			out.push(after[i]!);
			continue;
		}
		// with the blank line appendLine put after it
		if (after[i + 1] === "") i++;
	}
	if (place < 0) place = out.length;
	const before = out[place - 1] === "" ? [] : [""];
	const behind = place < out.length && out[place] !== "" ? [""] : [];
	out.splice(place, 0, ...before, ...block, ...behind);
	const text = `${body.slice(0, own.from)}${heading}${out.join("\n")}`;
	return text.endsWith("\n") ? text : `${text}\n`;
}

/**
 * The new summary of a recording transcribed again: in place of the one on top of the note
 * (placeSummary put it there), else on top as the first time. A summary written by hand further
 * down stays.
 */
export function replaceSummary(
	body: string,
	summary: MeetingSummary,
	labels: MeetingLabels,
	known: MeetingLabels[] = [],
) {
	const top = summarySection(body, labels, known);
	if (top?.from !== 0) {
		const { insert } = placeSummary(body, summary, labels);
		return insert + body;
	}
	return `${summaryMarkdown(summary, labels)}\n${body.slice(top.to)}`;
}

/** The note's text with the recording (`name`, a file) at the top of its transcript. */
export function placeRecording(body: string, name: string, labels: MeetingLabels) {
	const heading = transcriptHeading(labels);
	const own = transcriptSection(body, labels, []);
	if (!own) return { at: body.length, insert: `\n\n${heading}\n\n![[${name}]]\n` };
	let at = own.from + own.heading;
	while (body[at] === "\n") at++;
	return { at, insert: at < body.length ? `![[${name}]]\n\n` : `![[${name}]]\n` };
}
