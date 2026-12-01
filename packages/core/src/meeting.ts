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
