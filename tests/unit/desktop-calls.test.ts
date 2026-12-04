// Calls on a Mac (apps/desktop/src/calls.ts) with a stand-in for the Swift helper's `calls`: a
// shell script that reports a call beginning and ending.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	AfterCall,
	type Call,
	CallWatch,
	readMeetingPrefs,
	writeMeetingPrefs,
} from "../../apps/desktop/src/calls";

const dir = mkdtempSync(join(tmpdir(), "orbis-calls-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function helper(name: string, script: string) {
	const path = join(dir, name);
	writeFileSync(path, `#!/bin/sh\n${script}\n`);
	chmodSync(path, 0o755);
	return path;
}

const until = async (ok: () => boolean) => {
	for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
};

test("a call begins and ends; the same app twice counts once", async () => {
	const teams = '"app":"com.microsoft.teams2","name":"Microsoft Teams"';
	const fake = helper(
		"calls",
		`echo '{"type":"call","active":true,${teams}}'
echo '{"type":"call","active":true,${teams}}'
echo 'not json'
read line
echo '{"type":"call","active":false,${teams}}'
read line`,
	);
	const seen: string[] = [];
	const watch = new CallWatch(fake, {
		start: (c: Call) => seen.push(`start ${c.name}`),
		end: (c: Call) => seen.push(`end ${c.name}`),
	});
	watch.start();
	await until(() => seen.length === 1);
	expect(seen).toEqual(["start Microsoft Teams"]);
	expect(watch.calls).toEqual([{ app: "com.microsoft.teams2", name: "Microsoft Teams" }]);
	watch.stop();
	expect(watch.calls).toEqual([]);
	// turned off: what it knew of counts as ended, the offer goes with it
	expect(seen).toEqual(["start Microsoft Teams", "end Microsoft Teams"]);
});

test("the helper ends by itself: its calls count as ended, it starts again", async () => {
	let runs = 0;
	const fake = helper(
		"crashing",
		`echo '{"type":"call","active":true,"app":"us.zoom.xos","name":"Zoom"}'; sleep 0.1; exit 1`,
	);
	const seen: string[] = [];
	const watch = new CallWatch(fake, {
		start: (c) => {
			runs++;
			seen.push(`start ${c.name}`);
		},
		end: (c) => seen.push(`end ${c.name}`),
	});
	watch.start();
	// started again at most three times a minute: four runs, then it stays off
	await until(() => seen.length === 8);
	expect(runs).toBe(4);
	expect(seen.slice(0, 2)).toEqual(["start Zoom", "end Zoom"]);
	await new Promise((r) => setTimeout(r, 300));
	expect(runs).toBe(4);
	watch.stop();
});

test("watching calls is on unless turned off", () => {
	const file = join(dir, "meetings.json");
	expect(readMeetingPrefs(file)).toEqual({ detectCalls: true });
	writeMeetingPrefs(file, { detectCalls: false });
	expect(readMeetingPrefs(file)).toEqual({ detectCalls: false });
	writeFileSync(file, "{broken");
	expect(readMeetingPrefs(file)).toEqual({ detectCalls: true });
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("a recording during a call stops once the last call has been over for a while", async () => {
	let stops = 0;
	let cancels = 0;
	const after = new AfterCall(
		() => stops++,
		() => cancels++,
		30,
	);
	after.update({ phase: "recording", calls: 1 });
	after.update({ calls: 2 });
	after.update({ calls: 1 });
	await wait(60);
	expect(stops).toBe(0);
	after.update({ calls: 0 });
	// a call begins again in time: it goes on
	await wait(10);
	after.update({ calls: 1 });
	await wait(60);
	expect(stops).toBe(0);
	after.update({ calls: 0 });
	await wait(60);
	expect(stops).toBe(1);
});

test("a recording started without a call does not stop when one ends", async () => {
	let stops = 0;
	let cancels = 0;
	const after = new AfterCall(
		() => stops++,
		() => cancels++,
		30,
	);
	after.update({ phase: "recording", calls: 0 });
	await wait(60);
	expect(stops).toBe(0);
});

test("the call ends while the recording still starts, it records in time: it stops", async () => {
	let stops = 0;
	let cancels = 0;
	const after = new AfterCall(
		() => stops++,
		() => cancels++,
		30,
	);
	after.update({ phase: "starting", calls: 1 });
	after.update({ phase: "preparing" });
	after.update({ calls: 0 });
	after.update({ phase: "recording" });
	await wait(60);
	expect([stops, cancels]).toEqual([1, 0]);
});

test("the call is over and the recording still waits for the microphone or its model: called off", async () => {
	let stops = 0;
	let cancels = 0;
	const after = new AfterCall(
		() => stops++,
		() => cancels++,
		30,
	);
	after.update({ phase: "starting", calls: 1 });
	after.update({ phase: "preparing" });
	after.update({ calls: 0 });
	await wait(60);
	expect([stops, cancels]).toEqual([0, 1]);
});

test("a recording stopped by hand takes its timer along: the next one goes on", async () => {
	let stops = 0;
	let cancels = 0;
	const after = new AfterCall(
		() => stops++,
		() => cancels++,
		40,
	);
	after.update({ phase: "recording", calls: 1 });
	after.update({ calls: 0 });
	after.update({ phase: "stopping" });
	after.update({ phase: "idle" });
	after.update({ phase: "starting" });
	after.update({ phase: "recording" });
	await wait(80);
	expect(stops).toBe(0);
});

test("the offer taken, the call ends before the recording starts: it still stops", async () => {
	let stops = 0;
	let cancels = 0;
	const after = new AfterCall(
		() => stops++,
		() => cancels++,
		30,
	);
	after.update({ phase: "idle", calls: 1 });
	after.forCall();
	after.update({ calls: 0 });
	after.update({ phase: "starting" });
	after.update({ phase: "recording" });
	await wait(60);
	expect(stops).toBe(1);
	// taken but never started: the next one, without a call, goes on
	after.update({ phase: "idle" });
	after.forCall();
	after.notForCall();
	after.update({ phase: "recording" });
	await wait(60);
	expect(stops).toBe(1);
});
