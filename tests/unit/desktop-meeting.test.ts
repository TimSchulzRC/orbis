// The desktop app's side of meetings (apps/desktop/src/meeting.ts) with a stand-in for the Swift
// helper: a shell script that writes what the real one writes.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MeetingEvent } from "@orbis/ui/platform";
import { Meetings, meetingsSupported } from "../../apps/desktop/src/meeting";

const dir = mkdtempSync(join(tmpdir(), "orbis-meeting-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function helper(name: string, script: string) {
	const path = join(dir, name);
	writeFileSync(path, `#!/bin/sh\n${script}\n`);
	chmodSync(path, 0o755);
	return path;
}

// records until "stop" on stdin, then the last text and "done"; summarizes what it gets on stdin;
// knows two languages
const fake = helper(
	"fake",
	`case "$1" in
record)
  echo '{"type":"preparing"}'
  echo "not json"
  echo '{"type":"ready"}'
  echo '{"type":"text","source":"me","start":1,"end":2,"text":"Hallo","final":false}'
  read line
  echo '{"type":"text","source":"me","start":1,"end":2,"text":"Hallo '"$2"'","final":true}'
  echo '{"type":"done"}' ;;
summarize)
  text=$(cat)
  echo '{"type":"progress","done":0,"total":1}'
  printf '{"type":"summary","overview":"%s","points":["p"],"decisions":[],"tasks":[]}\\n' "$text" ;;
languages)
  echo '{"type":"languages","languages":["de-DE","en-GB"]}' ;;
esac`,
);

test("macOS 26 (Darwin 25) or later", () => {
	expect(meetingsSupported("darwin", "25.0.0")).toBe(true);
	expect(meetingsSupported("darwin", "27.1.0")).toBe(true);
	expect(meetingsSupported("darwin", "24.6.0")).toBe(false);
	expect(meetingsSupported("linux", "25.0.0")).toBe(false);
});

test("a recording: ready once it records; stop resolves after the last text", async () => {
	const events: MeetingEvent[] = [];
	const m = new Meetings(fake, (e) => events.push(e));
	expect(await m.start("de")).toEqual({ ok: true, value: undefined });
	expect(await m.start("de")).toMatchObject({ ok: false, code: "busy" });
	await m.stop();
	expect(events.map((e) => e.type)).toEqual([
		"preparing",
		"ready",
		"text",
		"text",
		"done",
		"ended",
	]);
	expect(events[3]).toMatchObject({ text: "Hallo de", final: true });
	// and a new one may start
	expect((await m.start("en")).ok).toBe(true);
	await m.stop();
});

test("the helper's error comes back as the reason", async () => {
	const failing = helper(
		"failing",
		`echo '{"type":"error","code":"microphone","message":""}'; exit 1`,
	);
	const m = new Meetings(failing, () => undefined);
	expect(await m.start("de")).toMatchObject({ ok: false, code: "microphone" });
	// a helper that ends without a word
	const silent = new Meetings(helper("silent", "exit 3"), () => undefined);
	expect(await silent.start("de")).toMatchObject({ ok: false, code: "ended" });
});

test("the languages it records in", async () => {
	const m = new Meetings(fake, () => undefined);
	expect(await m.languages()).toEqual({ ok: true, value: ["de-DE", "en-GB"] });
	const silent = new Meetings(helper("no-languages", "exit 1"), () => undefined);
	expect(await silent.languages()).toMatchObject({ ok: false, code: "ended" });
});

test("summarize: the transcript goes in on stdin, progress goes to the page", async () => {
	const events: MeetingEvent[] = [];
	const m = new Meetings(fake, (e) => events.push(e));
	expect(await m.summarize("Worum es ging", "de")).toEqual({
		ok: true,
		value: { overview: "Worum es ging", points: ["p"], decisions: [], tasks: [] },
	});
	expect(events).toEqual([{ type: "progress", done: 0, total: 1 }]);
	const failing = new Meetings(
		helper("model-off", `cat >/dev/null; echo '{"type":"error","code":"model-off"}'; exit 1`),
		() => undefined,
	);
	expect(await failing.summarize("x", "de")).toMatchObject({ ok: false, code: "model-off" });
});

test("a helper that ends before reading its input: an answer, no unhandled EPIPE", async () => {
	const gone = new Meetings(helper("gone", "exit 1"), () => undefined);
	expect(await gone.summarize("x".repeat(1_000_000), "de")).toMatchObject({
		ok: false,
		code: "ended",
	});
});
