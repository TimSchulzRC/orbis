// Files for agents and scripts: the HTTP file API with the MCP token (and the app session), the text
// the server reads from files, files through MCP (get, attach, undo). Starts a real server.
// Who gets in, and how files are served: files-security.test.ts.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { initItem, setFileMeta } from "@orbis/core/model";
import { searchIds } from "@orbis/core/search";
import { sha256 } from "@orbis/server/blobs";
import { Store } from "@orbis/server/store";
import { Workspace } from "@orbis/server/workspace";
import { pdfWithEmbedded, xlsx } from "../support/fixtures";
import { removeTempDirs, tempDir } from "../support/helpers";
import {
	type Account,
	auth,
	bootServer,
	get,
	json,
	mcpPost,
	mcpToken,
	mcpTool,
	newWorkspace,
	send,
	signUp,
	status,
} from "../support/server";

setDefaultTimeout(60_000);

let base = "";
let proc: ReturnType<typeof Bun.spawn>;
let owner: Account;
let ws = "";
let agent = ""; // the owner's MCP token for ws

beforeAll(async () => {
	({ url: base, proc } = await bootServer({
		ORBIS_DATA: tempDir("orbis-files-"),
		ORBIS_WEB_APP: "off",
		ORBIS_SIGNUP: "open",
	}));
	owner = await signUp(base, "owner@example.org");
	ws = (await newWorkspace(base, owner.token)).id;
	agent = await mcpToken(base, ws, owner.token);
});
afterAll(async () => {
	proc?.kill();
	await proc?.exited;
	removeTempDirs();
});

const files = () => `${base}/w/${ws}/api/files`;
const upload = (name: string, body: Uint8Array | string, query = "") =>
	send("POST", `${files()}?name=${encodeURIComponent(name)}${query}`, body as BodyInit, agent);
const replace = (id: string, body: string) => send("PUT", `${files()}/${id}`, body, agent);
const download = (id: string, token = agent) => fetch(`${files()}/${id}`, { headers: auth(token) });
const tool = (name: string, args: unknown) => mcpTool(base, agent, name, args, `/w/${ws}/mcp`);

/** The file's facts as `get` shows them, once the server has read its text. */
async function readText(id: string): Promise<{ file: Record<string, unknown>; text?: string }> {
	for (let i = 0; i < 100; i++) {
		const out = JSON.parse(await tool("get", { ref: id }));
		if (!out.text_note?.includes("still reading")) return out;
		await Bun.sleep(100);
	}
	throw new Error("text never read");
}

test("upload with the MCP token, download the original with its name, also with the app's session", async () => {
	const xsd =
		'<?xml version="1.0"?>\n<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="Example"/></xs:schema>\n';
	const res = await upload("Schema Example.xsd", xsd);
	expect(res.status).toBe(201);
	const made = await res.json();
	expect(made).toMatchObject({
		name: "Schema Example.xsd",
		hash: sha256(xsd),
		size: xsd.length,
		url: `${files()}/${made.id}`,
		step: expect.stringMatching(/^s\w+/),
	});
	const down = await download(made.id);
	expect(down.status).toBe(200);
	expect(await down.text()).toBe(xsd);
	expect(down.headers.get("content-disposition")).toBe(
		`attachment; filename="Schema Example.xsd"; filename*=UTF-8''Schema%20Example.xsd`,
	);
	expect(await status(download(made.id, owner.token))).toBe(200);
});

test("a parent by id or title; bad requests change nothing", async () => {
	await tool("create", { items: [{ title: "Documents" }] });
	const { id } = await json(upload("plan.txt", "Plan", "&parent=Documents"));
	expect(JSON.parse(await tool("get", { ref: id })).part_of).toBe("Documents");
	expect(await status(upload("", "x"))).toBe(400);
	expect(await status(upload("x.txt", "x", "&parent=Does%20not%20exist"))).toBe(400);
	expect(await status(replace("nope", "x"))).toBe(404);
	expect(await status(download("a/b"))).toBe(404);
	// a name with folders keeps only the name
	expect((await json(upload("../../etc/passwd.txt", "p"))).name).toBe("passwd.txt");
});

test("replace the content: same item, old version kept, in the activity, undoable", async () => {
	const next = "<xsl:stylesheet>new</xsl:stylesheet>";
	const first = await json(upload("mapping.xslt", "<xsl:stylesheet>old</xsl:stylesheet>"));
	const res = await replace(first.id, next);
	expect(res.status).toBe(200);
	const r = await res.json();
	expect(r).toMatchObject({
		id: first.id,
		name: "mapping.xslt",
		replaced: true,
		previous: first.hash,
		hash: sha256(next),
	});
	expect(await (await download(first.id)).text()).toBe(next);
	const got = await readText(first.id);
	expect(got.text).toBe(next);
	expect(got.file.versions_before).toBe(1);
	// the same content again: nothing to do, so no step to undo
	const same = await json(replace(first.id, next));
	expect(same.replaced).toBe(false);
	expect(same.step).toBeUndefined();

	const events: { origin: string }[] = await json(
		get(base, `/w/${ws}/api/activity?doc=${first.id}`, owner.token),
	);
	expect(events.length).toBeGreaterThanOrEqual(2);
	for (const { origin } of events) {
		expect(origin).toStartWith("agent:");
		expect(origin).toContain(`u=${owner.user.id}`);
	}
	// undo the replacement with the step from the answer
	expect(await tool("undo", { step: r.step })).toStartWith("Undone step");
	expect(JSON.parse(await tool("get", { ref: first.id })).file.hash).toBe(first.hash);
});

test("get on a file: facts, download URL and curl commands; the instructions and attach explain the upload", async () => {
	const { id } = await json(upload("Report's.txt", "Content"));
	const out = await readText(id);
	expect(out.text).toBe("Content");
	expect(out.file).toMatchObject({
		name: "Report's.txt",
		size: 7,
		hash: sha256("Content"),
		mime: "text/plain",
		download: `${files()}/${id}`,
		download_curl: `curl -fsS -H "Authorization: Bearer $ORBIS_TOKEN" -o 'Report'\\''s.txt' '${files()}/${id}'`,
	});
	expect(out.file.replace_curl).toContain("--data-binary @'Report'\\''s.txt'");
	const mcp = async (method: string, params?: unknown) =>
		(await json(mcpPost(base, `/w/${ws}/mcp`, agent, method, params))).result;
	const { instructions } = await mcp("initialize", {
		protocolVersion: "2025-06-18",
		capabilities: {},
		clientInfo: { name: "t", version: "1" },
	});
	expect(instructions).toContain(`--data-binary @report.pdf "${files()}?name=report.pdf`);
	const { tools } = await mcp("tools/list");
	const attach = tools.find((t: { name: string }) => t.name === "attach").description;
	expect(attach).toContain(`--data-binary @file.xsd "${files()}?name=file.xsd`);
	// an upload without parent lands in the inbox, where the agent can only suggest
	for (const text of [instructions, attach]) expect(text).toContain("Always give parent");
});

test("text from an Excel file and a Factur-X PDF lands in get and search", async () => {
	const list = xlsx({
		Partner: [
			["Name", "Number"],
			["Examplepartner", 4711],
		],
	});
	const sheet = await json(upload("List.xlsx", list));
	expect((await readText(sheet.id)).text).toBe(
		"Sheet: Partner\nName\tNumber\nExamplepartner\t4711",
	);
	const xml =
		'<?xml version="1.0"?><rsm:CrossIndustryInvoice><ram:ID>RE-TEST-777</ram:ID></rsm:CrossIndustryInvoice>';
	const pdf = await json(upload("invoice.pdf", pdfWithEmbedded("Invoice", "factur-x.xml", xml)));
	const got = await readText(pdf.id);
	expect(got.file.pages).toBe(1);
	expect(got.text).toContain("RE-TEST-777");
	expect(await tool("search", { query: "Examplepartner" })).toContain("List.xlsx");
	expect(await tool("search", { query: "RE-TEST-777" })).toContain("invoice.pdf");
});

test("attach: any type, one step with undo; without a content it points to the HTTP upload", async () => {
	const attach = (text: string, more = {}) =>
		tool("attach", { name: "rule.properties", base64: btoa(text), ...more });
	const out = await attach("key=value\n", { description: "Config" });
	expect(out).toMatch(/^Attached:\n- rule\.properties \[/);
	expect(out).toMatch(/\(step s\w+ – undo it with the undo tool\)/);
	const id = /\[([\w-]+)\]/.exec(out)![1]!;
	expect((await readText(id)).text).toBe("key=value");
	expect(await attach("key=new\n", { replace: id })).toStartWith("Replaced the content:");
	expect((await readText(id)).text).toBe("key=new");
	await tool("undo", {});
	expect((await readText(id)).text).toBe("key=value");
	expect(await tool("undo", {})).toContain("To the trash (created in that step)");
	expect(await tool("get", { ref: id })).toStartWith("Nothing matches"); // in the trash
	expect(await tool("restore", { ref: id })).toStartWith('Restored "rule.properties"');
	expect(await tool("attach", { name: "x.txt" })).toContain("HTTP upload");
});

test("a long text: get and search see the whole, the app reads it by the content's hash", async () => {
	const words = Array.from({ length: 800 }, (_, i) => `word${i}`).join(" ");
	const content = `Start of the minutes\n${words}\nClosing word Targetmark`;
	const made = await json(upload("minutes.txt", content));
	expect((await readText(made.id)).text).toContain("Closing word Targetmark");
	expect(await tool("search", { query: "Targetmark" })).toContain("minutes.txt");
	const whole = await get(base, `/w/${ws}/api/texts/${made.hash}`, owner.token);
	expect(whole.status).toBe(200);
	expect(await whole.text()).toBe(content);
});

test("a file not read yet (e.g. the server stopped) is read when the workspace opens; its facts hold the start of the text", async () => {
	const dir = tempDir("orbis-backfill-");
	const content = `New\n${"one more line\n".repeat(600)}Footer Traceword`;
	const hash = sha256(content);
	mkdirSync(join(dir, "blobs"), { recursive: true });
	await Bun.write(join(dir, "blobs", hash), content);
	const s = new Store(dir);
	s.change("f1", "test", (doc) => {
		initItem(doc, { kind: "file", title: "new.txt" });
		setFileMeta(doc, {
			hash,
			name: "new.txt",
			mime: "text/plain",
			filetype: "document",
			size: content.length,
		});
	});
	s.flush();
	s.db.close();
	const w = new Workspace(dir, () => []);
	try {
		const file = () => w.store.records.get("f1")!.file!;
		for (let i = 0; i < 100 && !file().text; i++) await Bun.sleep(50);
		expect(file().text!.length).toBeLessThanOrEqual(4002);
		expect(file().text).toEndWith("\n…");
		expect(w.blobs.text(file())).toBe(content);
		expect(searchIds(w.store.searchIndex, "Traceword")).toEqual(["f1"]);
		expect(w.blobs.needsWork(w.store.records.get("f1")!)).toBe(false);
	} finally {
		w.shut();
	}
});

test("a content over the limit is refused while it streams and leaves nothing behind", async () => {
	const dir = tempDir("orbis-limit-");
	const w = new Workspace(dir, () => []);
	try {
		const body = new ReadableStream<Uint8Array>({
			start(c) {
				for (let i = 0; i < 8; i++) c.enqueue(new Uint8Array(1024).fill(i));
				c.close();
			},
		});
		expect(await w.blobs.putStream(body, 4096)).toBe("too large");
		expect(readdirSync(join(dir, "blobs"))).toEqual([]);
	} finally {
		w.shut();
	}
});
