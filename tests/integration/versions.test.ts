// Protection against lost updates: an agent that replaces a body it read earlier must not wipe
// out what someone else wrote in between (base_version on update).
import { afterAll, beforeEach, expect, test } from "bun:test";
import type { Ops } from "@orbis/server/ops";
import { create } from "@orbis/server/ops/items";
import { versionOf } from "@orbis/server/ops/version";
import type { Store } from "@orbis/server/store";
import { removeTempDirs } from "../support/helpers";
import { setupStore, tool as storeTool, TIM, write } from "../support/store";

afterAll(removeTempDirs);

let s: Store;
let ops: Ops;
// set up in German: "Projekt", "Planung" and "aktiv" are German names and words
beforeEach(() => ({ s, ops } = setupStore("orbis-versions-")));

const tool = (name: string, args: unknown) => storeTool(s, name, args);
const body = (title: string) => s.records.get(s.index().resolveTitle(title)!)!.body;
const versionIn = (text: string) => /version ([0-9a-f]{12})/.exec(text)![1]!;
const getVersion = async (ref: string) =>
	JSON.parse((await tool("get", { ref })).text).version as string;

const note = () =>
	create(ops, { title: "Supplier list", body: "First line.\n\nSecond line." }, "agent:test");
const change = (args: object) => tool("update", { ref: "Supplier list", ...args });

test("lost update: a stale full replace no longer wipes out what another agent appended", async () => {
	note();
	const read = await getVersion("Supplier list"); // agent B reads
	// agent A appends in between
	expect((await change({ body: "IMPORTANT from A", body_mode: "append" })).error).toBe(false);
	// agent B writes its stale copy back
	const r = await change({
		body: "First line.\n\nSecond line, revised by B.",
		base_version: read,
	});
	expect(r.error).toBe(true);
	expect(r.text).toMatch(/^Nothing changed\. "Supplier list" \[\w+\] changed since you read it/);
	expect(r.text).toMatch(
		/Only in the current body \(your replace would drop it\):\n( {2}.*\n)* {2}IMPORTANT from A\n/,
	);
	expect(r.text).toMatch(/Only in your body:\n {2}Second line, revised by B\./);
	expect(r.text).toMatch(/Last changes:\n- \S+ by mcp for Kai: text: /);
	expect(body("Supplier list")).toContain("IMPORTANT from A");
	expect(body("Supplier list")).not.toContain("by B");
	// B reads again, merges, and passes the new version
	const merged = "First line.\n\nSecond line, revised by B.\n\nIMPORTANT from A";
	const ok = await change({ body: merged, base_version: await getVersion("Supplier list") });
	expect(ok.error).toBe(false);
	expect(body("Supplier list")).toBe(merged);
	expect(versionIn(ok.text)).toBe(await getVersion("Supplier list"));
});

test("an edit in the app makes the agent's copy stale and the answer names who changed it", async () => {
	const { id } = note();
	const read = await getVersion(id);
	write(s, TIM, id, "First line.\n\nSecond line.\n\nAddendum from the browser");
	const r = await change({ body: "All new.", base_version: read });
	expect(r.error).toBe(true);
	expect(r.text).toMatch(/Last changes:\n- \d{4}-\d\d-\d\dT\d\d:\d\d by Tim: text: /);
	expect(r.text).toContain("Addendum from the browser");
	expect(r.text).toMatch(/Get it again, merge/);
	expect(body("Supplier list")).toContain("Addendum from the browser");
});

test("replacing the whole body without base_version is refused, explicit replace too", async () => {
	note();
	for (const args of [
		{ body: "Away with it" },
		{ body: "Away with it", body_mode: "replace" },
		{ body: "" },
	]) {
		const r = await change(args);
		expect(r.error).toBe(true);
		expect(r.text).toMatch(
			/^Nothing changed\. Replacing the whole body of "Supplier list" needs base_version.*get shows its version.*old_text\/new_text.*append/,
		);
	}
	// nothing else in the call is applied either
	const r = await change({ title: "New", body: "Away with it" });
	expect(r.error).toBe(true);
	expect(s.index().resolveTitle("Supplier list")).toBeDefined();
	expect(body("Supplier list")).toBe("First line.\n\nSecond line.");
});

test("append, prepend and old_text/new_text work without base_version", async () => {
	note();
	await change({ body: "Bottom", body_mode: "append" });
	await change({ body: "Top", body_mode: "prepend" });
	await change({ old_text: "Second", new_text: "2nd" });
	expect(body("Supplier list")).toBe("Top\n\nFirst line.\n\n2nd line.\n\nBottom");
	// properties, title and tags need none either (last writer wins)
	expect((await change({ title: "Suppliers", tags_add: ["list"] })).error).toBe(false);
});

test("base_version is checked with any change when given", async () => {
	note();
	const read = await getVersion("Supplier list");
	await change({ tags_add: ["new"] });
	const r = await change({ title: "Renamed", base_version: read });
	expect(r.error).toBe(true);
	expect(r.text).toMatch(/changed since you read it[\s\S]*: tags/);
	expect(r.text).not.toMatch(/Only in/); // no body diff when the body is not replaced
	const a = await change({ body: "Addendum", body_mode: "append", base_version: read });
	expect(a.error).toBe(true);
	// the right version passes
	const base_version = await getVersion("Supplier list");
	expect((await change({ title: "Renamed", base_version })).error).toBe(false);
});

test("the version covers the content update can overwrite, not places or progress notes", async () => {
	await tool("create", {
		items: [
			{ title: "Folder", pin: true },
			{ title: "Website", type: "Projekt", properties: { Status: "Planung" } },
		],
	});
	const v0 = await getVersion("Website");
	await tool("place", { ref: "Website", parent: "Folder" });
	await tool("add_update", { ref: "Website", text: "Kickoff went well" });
	expect(await getVersion("Website")).toBe(v0);
	const st = await tool("update", { ref: "Website", properties: { Status: "aktiv" } });
	const v1 = versionIn(st.text);
	expect(v1).not.toBe(v0);
	expect(await getVersion("Website")).toBe(v1);
	const r = await tool("update", { ref: "Website", body: "New", base_version: v0 });
	expect(r.text).toMatch(/: Status/); // the property by its name, not its id
	expect((await tool("update", { ref: "Website", body: "New", base_version: v1 })).error).toBe(
		false,
	);
});

test("versions do not depend on the order keys were written in", () => {
	const a = create(
		ops,
		{ title: "X", type: "Projekt", properties: { Status: "Planung" }, tags: ["a"] },
		"agent:test",
	);
	const v = versionOf(a);
	const copy = { ...a, props: Object.fromEntries(Object.entries(a.props).reverse()) };
	expect(versionOf(copy)).toBe(v);
	expect(versionOf({ ...a, body: "different" })).not.toBe(v);
});

test("concurrent replaces with the same base_version: exactly one wins", async () => {
	note();
	const read = await getVersion("Supplier list");
	const bodies = ["Version A", "Version B", "Version C"];
	const results = await Promise.all(bodies.map((body) => change({ body, base_version: read })));
	const refused = results.filter((r) => r.error);
	expect(refused.length).toBe(2);
	for (const r of refused) expect(r.text).toContain("changed since you read it");
	expect(body("Supplier list")).toBe(bodies[results.findIndex((r) => !r.error)]!);
});

test("concurrent appends all arrive", async () => {
	note();
	const added = ["A1", "B1", "C1"];
	await Promise.all(added.map((body) => change({ body, body_mode: "append" })));
	for (const b of added) expect(body("Supplier list")).toContain(b);
});
