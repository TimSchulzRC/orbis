// The built app against real servers: every route and one page per kind opens without errors or a
// blank page on desktop and phone, plus the flows that need a server. Accounts come from the API
// and the browser holds them as if signed in; the sign-in page is checked once.
// It runs in German (locale de-DE, German examples): the UI labels and example titles below are
// German on purpose.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type Browser,
	type BrowserContextOptions,
	chromium,
	type Locator,
	type Page,
} from "playwright";
import {
	auth,
	bootServer,
	del,
	firstAccount,
	get,
	json,
	mcpToken,
	mcpTool,
	newWorkspace,
	PASSWORD,
	post,
	ROOT,
	seedExamples,
	status,
} from "../support/server";

const failures: string[] = [];
let checks = 0;

type Server = Awaited<ReturnType<typeof startServer>>;
async function startServer(seeded: boolean, noTypes = false, workspace = true) {
	const dir = mkdtempSync(join(tmpdir(), "orbis-e2e-"));
	const env = { ...process.env, ORBIS_DATA: dir };
	let { url, proc } = await bootServer({ ORBIS_DATA: dir });
	// the first account (the admin) with a workspace made through the API (the app sets it up) – or
	// none, to create it on the page
	const { token: session, me } = await firstAccount(url, workspace);
	if (seeded) {
		// the examples go into that workspace while no server runs
		proc.kill();
		await proc.exited;
		await seedExamples(dir);
		if (noTypes) {
			const del = Bun.spawnSync(["bun", "tests/support/no-types.ts"], { cwd: ROOT, env });
			if (!del.stdout.toString().includes("types left: 0"))
				throw new Error(`deleting types failed: ${del.stderr.toString()}`);
		}
		({ url, proc } = await bootServer({ ORBIS_DATA: dir }));
	}
	const server = { dir, url, proc, file: "", trashed: "", token: session, me };
	if (seeded && !noTypes) {
		const ws = me.workspaces[0]!.id;
		const token = await mcpToken(url, ws, session);
		const mcp = async (name: string, args: unknown) =>
			/\[([\w-]+)\]/.exec(await mcpTool(url, token, name, args, `/w/${ws}/mcp`))?.[1] ?? "";
		// a 1×1 PNG below the course
		const png =
			"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
		server.file = await mcp("attach", {
			name: "sketch.png",
			base64: png,
			parent: "Kurs Datenbanken",
			description: "A sketch",
		});
		server.trashed = "ex-i-bike";
		await mcp("delete", { ref: server.trashed });
	}
	return server;
}

const DESKTOP = { width: 1440, height: 900 };

/** A German browser window on the server with nobody signed in. */
const newContext = (browser: Browser, server: { url: string }, opts?: BrowserContextOptions) =>
	browser.newContext({ baseURL: server.url, viewport: DESKTOP, locale: "de-DE", ...opts });

/** A window that holds the server's first account, as after signing in on the page. */
async function signedIn(browser: Browser, server: Server, opts?: BrowserContextOptions) {
	const context = await newContext(browser, server, opts);
	const account = { token: server.token, user: server.me.user };
	const spaces = server.me.workspaces;
	await context.addInitScript(
		({ account, spaces }) => {
			if (localStorage.getItem("orbis.account")) return;
			localStorage.setItem("orbis.account", JSON.stringify(account));
			localStorage.setItem("orbis.spaces", JSON.stringify(spaces));
			if (spaces[0]) localStorage.setItem("orbis.active", spaces[0].id);
		},
		{ account, spaces },
	);
	return context;
}

/** Whether what is waited for came before the timeout. */
const inTime = (wait: Promise<unknown>) =>
	wait.then(
		() => true,
		() => false,
	);
const shows = (element: Locator, timeout: number) => inTime(element.waitFor({ timeout }));
const goes = (element: Locator, timeout: number) =>
	inTime(element.waitFor({ state: "detached", timeout }));

/** A workspace's block in the sidebar. */
const sidebarBlock = (page: Page, name: string) =>
	page.locator(`aside section[aria-label='${name}']`);

async function settle(page: Page) {
	await page.waitForSelector("#root > *", { timeout: 10000 });
	await page
		.waitForFunction(
			() =>
				!document.body.textContent.includes("Syncing") &&
				!document.body.textContent.includes("Synchronisiere"),
			null,
			{ timeout: 10000 },
		)
		.catch(() => {
			// still syncing after 10 s: check the page as it is
		});
	await page.waitForTimeout(350); // errors that come a moment after the first render count too
}

async function check(
	page: Page,
	label: string,
	path: string,
	errors: string[],
	extra?: (p: Page) => Promise<void>,
	opts: { phone?: boolean; page?: boolean } = {},
) {
	checks++;
	errors.length = 0;
	try {
		await page.goto(path, { waitUntil: "load" });
		await settle(page);
		if (extra) await extra(page);
		if (path.includes("graph"))
			await page.waitForSelector("canvas", { timeout: 3000 }).catch(() => {
				// no canvas: the check below reports a graph that rendered nothing
			});
		const boundary = page.locator("[data-error-boundary]");
		if (await boundary.count())
			failures.push(
				`${label} ${path}: error boundary: ${(await boundary.first().textContent())?.replace(/\s+/g, " ")}`,
			);
		const main = page.locator("main");
		const shown = (await main.count()) ? main : page.locator("#root");
		const text = (await shown.innerText()).trim();
		if (path.includes("graph")) {
			if (!(await page.locator("canvas").count()) && text.length < 5)
				failures.push(`${label} ${path}: graph rendered nothing`);
		} else if (text.length < 5) failures.push(`${label} ${path}: blank page`);
		// nothing sticks out sideways on a phone
		if (opts.phone && !path.includes("graph")) {
			const wide = await page.evaluate(() => {
				const m = document.querySelector("main");
				return Math.max(
					document.documentElement.scrollWidth - innerWidth,
					m ? m.scrollWidth - m.clientWidth : 0,
				);
			});
			if (wide > 1) failures.push(`${label} ${path}: ${wide}px wider than the screen`);
		}
		// a note page: one column (no right column), at most one primary button
		if (opts.page) {
			if (await page.locator("main aside").count())
				failures.push(`${label} ${path}: has a right column`);
			const primary = await page
				.locator("main button.bg-ink:visible, main a.bg-ink:visible")
				.count();
			if (primary > 1) failures.push(`${label} ${path}: ${primary} primary buttons`);
		}
	} catch (err) {
		failures.push(
			`${label} ${path}: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`,
		);
	}
	for (const e of errors) failures.push(`${label} ${path}: ${e}`);
}

// Excalidraw 0.18.1 (the newest) listens for "unload" on the window. Chromium 158 no longer allows
// that event by default and logs the registration as an error; the handler only resets held keys.
const KNOWN_ERRORS = ["Permissions policy violation: unload is not allowed in this document."];

/** Collects the page's uncaught errors and console errors, except the known ones. */
function watch(page: Page, errors: string[]) {
	page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
	page.on("console", (m) => {
		if (m.type() === "error" && !KNOWN_ERRORS.includes(m.text()))
			errors.push(`console error: ${m.text()}`);
	});
}

/** A page of the signed-in window, with the errors it runs into. */
async function openPage(browser: Browser, server: Server, opts?: BrowserContextOptions) {
	const context = await signedIn(browser, server, opts);
	const page = await context.newPage();
	const errors: string[] = [];
	watch(page, errors);
	return { context, page, errors };
}

const ROUTES = [
	"/",
	"/#/inbox",
	"/#/graph",
	"/#/activity",
	"/#/trash",
	"/#/settings",
	"/#/nope",
	"/#/i/sys%3Aproject",
	"/#/i/sys%3Atask",
	"/#/notes",
	"/#/i/sys%3Abook",
	"/#/files",
	"/#/files?kind=image",
];
// one page per kind: note with entries below, article with translation, project, sub-project, task, card, note,
// inbox item, inbox bundle, course, book, image, PDF, query page, welcome note
const ITEMS = [
	"ex-work",
	"ex-art-de",
	"ex-relaunch",
	"ex-design",
	"ex-t-pages",
	"ex-k-nf",
	"ex-n-lecture",
	"ex-i-podcast",
	"ex-i-trip",
	"ex-course",
	"ex-b-moor",
	"ex-f-diagram",
	"ex-f-sheet",
	"ex-week",
	"ex-welcome",
];

async function run() {
	const browser = await chromium.launch({ headless: true });
	const [empty, seeded, typeless, fresh] = await Promise.all([
		startServer(false),
		startServer(true),
		startServer(true, true),
		startServer(false, false, false),
	]);
	const desktop = { name: "desktop", viewport: DESKTOP };
	const phone = { name: "phone", viewport: { width: 390, height: 844 }, mobile: true };
	try {
		await Promise.all([
			// the empty server: signing in finds the workspace not set up; the app sets it up
			(async () => {
				await signInPage(browser, empty);
				await pages(browser, "empty", empty, desktop);
				await pages(browser, "empty", empty, phone);
			})(),
			pages(browser, "seeded", seeded, desktop),
			pages(browser, "seeded", seeded, phone),
			sidebarOnTablet(browser, seeded),
			furtherServer(browser, seeded).then(() => passkeyAccount(browser)),
			pages(browser, "no types", typeless, desktop),
			pages(browser, "no types", typeless, phone),
			(async () => {
				await firstWorkspace(browser, fresh);
				await twoWorkspaces(browser, fresh);
				await membersOnSettings(browser, fresh);
				await deleteAccountOnSettings(browser, fresh);
			})(),
		]);
	} finally {
		await browser.close();
		for (const h of [empty, seeded, typeless, fresh]) {
			h.proc.kill();
			await h.proc.exited;
			rmSync(h.dir, { recursive: true, force: true });
		}
	}
	if (failures.length) {
		console.error(
			`E2E smoke: ${failures.length} failure(s) in ${checks} checks:\n- ${failures.join("\n- ")}`,
		);
		process.exit(1);
	}
	console.log(
		`E2E smoke: ${checks} checks passed (empty, seeded, typeless and fresh server; desktop, phone).`,
	);
}

/** Every route and, with data, one page per kind of item, in one browser window of the variant. */
async function pages(
	browser: Browser,
	serverName: string,
	server: Server,
	v: { name: string; viewport: { width: number; height: number }; mobile?: boolean },
) {
	const { context, page, errors } = await openPage(browser, server, {
		viewport: v.viewport,
		isMobile: !!v.mobile,
		hasTouch: !!v.mobile,
	});
	const label = `${serverName} ${v.name}`;
	const phone = !!v.mobile;
	if (serverName === "empty" && !phone) {
		// the app has set the workspace up (made through the API: without the examples)
		await check(page, label, "/", errors, async (p) => {
			await sidebarBlock(p, "Persönlich")
				.getByRole("button", { name: "Typen", exact: true })
				.waitFor({ timeout: 8000 });
			if (await p.locator("aside a[href$='/i/ex-welcome']").count())
				failures.push(`${label}: the examples came along`);
		});
	}
	for (const r of ROUTES) await check(page, label, r, errors, undefined, { phone });
	if (serverName !== "empty")
		for (const id of [...ITEMS, server.file, server.trashed].filter(Boolean))
			await check(page, label, `/#/i/${encodeURIComponent(id)}`, errors, undefined, {
				phone,
				page: true,
			});
	if (phone)
		await check(
			page,
			label,
			"/#/files",
			errors,
			async (p) => {
				await p.getByRole("button", { name: "Menü", exact: true }).click();
				const menu = p.getByRole("dialog", { name: "Menü", exact: true });
				await menu.waitFor({ state: "visible" });
				// a blurred backdrop just before makes headless Chromium (no GPU) slow
				const reachable = await inTime(
					p.waitForFunction(
						() => {
							const el = document.querySelector("[role=dialog][aria-label='Menü']");
							if (!el) return false;
							const box = el.getBoundingClientRect();
							return el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + 20));
						},
						null,
						{ timeout: 10000 },
					),
				);
				if (!reachable) failures.push(`${label}: mobile menu is behind its backdrop`);
				await p.keyboard.press("Escape");
				await menu.waitFor({ state: "detached" });
			},
			{ phone },
		);
	if (serverName === "seeded" && !phone)
		// a diagram made with "/" in a note: a block of the text, drawn on full screen after a click on it
		await check(page, label, "/#/i/ex-course", errors, async (p) => {
			// the links of the note, counted in its head ("Links: 3"); a diagram is none of them
			const links = () =>
				p
					.locator('[aria-label^="Links: "]')
					.first()
					.getAttribute("aria-label", { timeout: 1000 })
					.catch(() => null);
			const linksBefore = await links();
			await p.locator(".cm-line").first().click();
			await p.keyboard.press("Control+End");
			await p.keyboard.press("Enter");
			await p.keyboard.type("/diagramm");
			await p.locator(".cm-slash-name", { hasText: "Diagramm" }).first().click({ timeout: 3000 });
			// a block in the text, opened by a click on it, not at once
			const block = p.locator(".cm-embed .embed-drawing-svg");
			if (!(await shows(block, 5000)))
				return void failures.push(`${label}: no drawing block in the text`);
			if (await p.locator(".drawing-full").count())
				failures.push(`${label}: "/diagramm" opens the diagram at once`);
			await block.click();
			const canvas = p.locator(".drawing-full canvas.interactive");
			if (!(await shows(canvas, 20000)))
				return void failures.push(`${label}: a click on the block does not open the drawing`);
			const box = (await canvas.boundingBox())!;
			await p.keyboard.press("r");
			await p.mouse.move(box.x + 400, box.y + 300);
			await p.mouse.down();
			await p.mouse.move(box.x + 600, box.y + 420, { steps: 5 });
			await p.mouse.up();
			// a step in the history: Back closes it, Forward opens it again, closing goes back to the note
			await p.goBack();
			if (!(await shows(p.locator(".cm-embed .embed-drawing svg"), 10000)))
				return void failures.push(
					`${label}: Back does not close the drawing, or it does not show in the note`,
				);
			await p.goForward();
			if (!(await shows(canvas, 10000)))
				return void failures.push(`${label}: Forward does not open the drawing again`);
			const note = p.url().split("?")[0];
			await p.locator(".drawing-close").click();
			await p
				.locator(".drawing-full")
				.waitFor({ state: "detached", timeout: 5000 })
				.catch(() => failures.push(`${label}: closing does not close the drawing`));
			if (p.url() !== note)
				failures.push(`${label}: closing does not go back to the note (${p.url()})`);
			if (await p.getByText("Diagramme", { exact: true }).count())
				failures.push(`${label}: the drawing is listed below the note`);
			const linksAfter = await links();
			if (linksAfter !== linksBefore)
				failures.push(`${label}: the drawing counts as a link (${linksBefore} → ${linksAfter})`);
		});
	if (serverName === "seeded") {
		// the open panel is a step in the history: Back closes it and stays on the page
		await check(
			page,
			label,
			"/#/i/ex-relaunch",
			errors,
			async (p) => {
				await p
					.getByRole("region", { name: "Eingang" })
					.getByRole("button", { expanded: false })
					.first()
					.click();
				const panel = p.locator("[data-shelf-panel=open]");
				if (!(await shows(panel, 3000)))
					return void failures.push(`${label}: the tray does not open its panel`);
				// another page and Back: the panel as it was
				await p.evaluate(() => (location.hash = "#/activity"));
				await panel.waitFor({ state: "detached", timeout: 3000 }).catch(() => {
					// still there: Back below checks the panel either way
				});
				await p.goBack();
				if (!(await shows(panel, 3000)))
					failures.push(`${label}: Back to the page does not bring the open panel back`);
				await p.goBack();
				if (!(await goes(panel, 3000))) failures.push(`${label}: Back does not close the panel`);
				if (!p.url().includes("/i/ex-relaunch"))
					failures.push(`${label}: Back with the panel open leaves the page (${p.url()})`);
			},
			{ phone },
		);
	}
	await context.close();
}

/** A window as wide as a tablet or half a screen still gets the desktop layout, not the phone's. */
async function sidebarOnTablet(browser: Browser, server: Server) {
	const { context, page, errors } = await openPage(browser, server, {
		viewport: { width: 800, height: 900 },
	});
	await check(page, "seeded tablet", "/", errors, async (p) => {
		if (!(await p.locator("aside").first().isVisible()))
			failures.push("seeded tablet: no sidebar at 800 px");
		// its button closes it, a reload keeps it closed, the button opens it again
		await p.getByRole("button", { name: "Seitenleiste schließen" }).click();
		if (await p.locator("aside").count()) failures.push("seeded tablet: sidebar did not close");
		await p.reload();
		await settle(p);
		if (await p.locator("aside").count())
			failures.push("seeded tablet: sidebar open again after a reload");
		await p.getByRole("button", { name: "Seitenleiste öffnen" }).click();
		if (!(await p.locator("aside").first().isVisible()))
			failures.push("seeded tablet: sidebar did not open");
	});
	await context.close();
}

/** Without an account the app asks to sign in; signing in on the page opens the workspace. */
async function signInPage(browser: Browser, server: { url: string }) {
	const context = await newContext(browser, server);
	const page = await context.newPage();
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
	await check(page, "sign-in", "/", errors, async (p) => {
		await p.getByLabel("E-Mail").fill("e2e@example.org");
		await p.getByLabel("Passwort").fill(PASSWORD);
		await p.getByRole("button", { name: "Anmelden" }).click();
		// the account's workspace was not set up yet: the app does it, without asking
		if (
			!(await shows(
				sidebarBlock(p, "Persönlich").getByRole("button", { name: "Typen", exact: true }),
				8000,
			))
		)
			failures.push("sign-in: the workspace was not set up after signing in");
	});
	await context.close();
}

/** A server with passkeys alone: the first account is made with one, signs out and in again. */
async function passkeyAccount(browser: Browser) {
	const dir = mkdtempSync(join(tmpdir(), "orbis-e2e-"));
	const { url, proc } = await bootServer((port) => ({
		ORBIS_DATA: dir,
		ORBIS_LOGIN: "passkey",
		ORBIS_PUBLIC_URL: `http://localhost:${port}`,
	}));
	const context = await newContext(browser, { url: url.replace("127.0.0.1", "localhost") });
	const page = await context.newPage();
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
	const device = await context.newCDPSession(page);
	await device.send("WebAuthn.enable");
	await device.send("WebAuthn.addVirtualAuthenticator", {
		options: {
			protocol: "ctap2",
			transport: "internal",
			hasResidentKey: true,
			hasUserVerification: true,
			isUserVerified: true,
		},
	});
	try {
		await check(page, "passkey account", "/", errors, async (p) => {
			await p.getByLabel("Name").fill("Pia");
			await p.getByLabel("E-Mail").fill("pia@example.org");
			await p.getByRole("button", { name: "Konto mit Passkey anlegen" }).click();
			await p.getByRole("button", { name: "Workspace anlegen" }).click();
			if (!(await shows(sidebarBlock(p, "Persönlich"), 8000)))
				failures.push("passkey account: no workspace after signing up");
		});
		await check(page, "passkey account", "/#/settings/account", errors, async (p) => {
			await p.getByRole("button", { name: "Abmelden" }).click();
			const signIn = p.getByRole("button", { name: "Mit Passkey anmelden" });
			// on a slow machine the new workspace is not on the server yet, and the app asks first
			const discard = p.getByRole("button", { name: "Änderungen verwerfen" });
			await signIn.or(discard).waitFor();
			if (await discard.isVisible()) await discard.click();
			await signIn.click();
			if (!(await shows(sidebarBlock(p, "Persönlich"), 8000)))
				failures.push("passkey account: no workspace after signing in again");
		});
	} finally {
		await context.close();
		proc.kill();
		await proc.exited;
		rmSync(dir, { recursive: true, force: true });
	}
}

/**
 * An account without a workspace creates its first on the page, with the examples (the default),
 * then removes them in the settings and undoes that.
 */
async function firstWorkspace(browser: Browser, server: Server) {
	const { context, page, errors } = await openPage(browser, server);
	const label = "fresh light";
	const welcome = (p: Page) => sidebarBlock(p, "Persönlich").getByText("So funktioniert Orbis");
	await check(page, label, "/", errors, async (p) => {
		if ((await p.getByLabel("Name").inputValue()) !== "Persönlich")
			failures.push(`${label}: the first workspace's name is not preset`);
		if (!(await p.getByRole("checkbox", { name: /Mit Beispielen starten/ }).isChecked()))
			failures.push(`${label}: "Mit Beispielen starten" is not preset`);
		await p.getByRole("button", { name: "Workspace anlegen" }).click();
		if (!(await shows(welcome(p), 8000)))
			failures.push(`${label}: no welcome note after creating the workspace`);
	});
	server.me = await json(get(server.url, "/api/account", server.token));
	// the image is embedded in the lecture note (made on this device, then uploaded)
	await check(page, label, "/#/i/ex-n-lecture", errors, async (p) => {
		const shown = await inTime(
			p.waitForFunction(
				() =>
					[...document.querySelectorAll("main img")].some(
						(i) => (i as HTMLImageElement).naturalWidth >= 600,
					),
				null,
				{ timeout: 5000 },
			),
		);
		if (!shown) failures.push(`${label}: the diagram does not show`);
	});
	// the global settings list the workspaces; the examples are a workspace's own
	await check(page, label, "/#/settings/workspaces", errors, async (p) => {
		if (await p.getByRole("button", { name: "Beispiele entfernen …" }).count())
			failures.push(`${label}: workspace settings in the global settings`);
		// a workspace's settings open in the same dialog, with the way back
		await p
			.getByRole("dialog", { name: "Einstellungen" })
			.getByRole("button", { name: /Persönlich/ })
			.click();
		const own = p.getByRole("dialog", { name: /^Persönlich/ });
		if (!(await shows(own, 3000)))
			failures.push(`${label}: the workspace's settings do not open from the list`);
		else if (!(await own.getByRole("button", { name: "Beispiele entfernen …" }).count()))
			failures.push(`${label}: the workspace's settings miss its examples`);
		await own.getByRole("button", { name: "Einstellungen" }).click();
		if (!(await shows(p.getByRole("dialog", { name: "Einstellungen" }), 3000)))
			failures.push(`${label}: no way back from a workspace's settings`);
	});
	await check(page, label, "/", errors, async (p) => {
		await p.evaluate(
			() => (location.hash = `#/w/${localStorage.getItem("orbis.active")}/settings`),
		);
		await p.getByRole("button", { name: "Beispiele entfernen …" }).click();
		const dialog = p.getByRole("dialog");
		// nothing was changed yet: every example is chosen
		const unchosen = await dialog.getByRole("checkbox", { checked: false }).count();
		if (unchosen) failures.push(`${label}: ${unchosen} untouched examples count as changed`);
		await dialog.getByRole("button", { name: /Einträge entfernen/ }).click();
		const toast = p
			.locator("[data-sonner-toast]")
			.filter({ hasText: "Beispiele entfernt" })
			.first();
		if (!(await shows(toast, 3000))) failures.push(`${label}: no notice "Beispiele entfernt"`);
		if (await welcome(p).count()) failures.push(`${label}: the welcome note is still pinned`);
		await toast.getByRole("button", { name: /Rückgängig/ }).click();
		if (!(await shows(welcome(p), 3000)))
			failures.push(`${label}: "Rückgängig" did not bring the examples back`);
	});
	await context.close();
}

/**
 * A second workspace next to the first: created from the sidebar with projects only; the
 * inbox is one list of both and shows one when chosen (remembered over a reload, the sidebar keeps
 * both), and has no choice once the sidebar shows one only; a type page can be pinned; a pinned area moves into the other workspace; the new
 * workspace comes first, and the blocks change places from their menu and by dragging (also into
 * the empty space below them).
 */
async function twoWorkspaces(browser: Browser, server: Server) {
	const personal = server.me.workspaces[0]!.id;
	const { context, page, errors } = await openPage(browser, server);
	const label = "two workspaces";
	await check(page, label, `/#/w/${personal}/`, errors, async (p) => {
		await p.getByRole("button", { name: "Workspaces auswählen" }).click();
		await p.getByText("Neuer Workspace").click();
		const dialog = p.getByRole("dialog");
		await dialog.getByLabel("Name").fill("Firma");
		if (await dialog.getByRole("checkbox", { name: /Mit Beispielen starten/ }).isChecked())
			failures.push(`${label}: a further workspace starts with the examples unasked`);
		// projects and tasks are chosen at first; without tasks
		await dialog.getByRole("button", { name: "Tasks" }).click();
		await dialog.getByRole("button", { name: "Workspace anlegen" }).click();
		if (
			!(await shows(
				sidebarBlock(p, "Firma").getByRole("button", { name: "Typen", exact: true }),
				8000,
			))
		)
			failures.push(`${label}: "Firma" not created and set up from the sidebar`);
		const tiles = sidebarBlock(p, "Firma")
			.locator("nav[aria-label='Angeheftete Typen']")
			.getByRole("link");
		await shows(tiles.first(), 3000);
		const names = await tiles.evaluateAll((a) => a.map((x) => x.getAttribute("aria-label")).join());
		if (names !== "Projekte")
			failures.push(`${label}: "Firma" starts with ${names || "no types"}, not with Projekte`);
		if (await sidebarBlock(p, "Firma").locator("a[href$='/i/ex-welcome']").count())
			failures.push(`${label}: "Firma" got the examples`);
		if (!(await sidebarBlock(p, "Persönlich").locator("a[href$='/i/ex-work']").count()))
			failures.push(`${label}: the first workspace's block lost its pinned items`);
	});
	await check(page, label, "/#/inbox", errors, async (p) => {
		const panel = p.locator("[data-shelf-panel]");
		const chips = panel.getByRole("group").getByRole("button");
		if (
			(await chips.allInnerTexts()).map((x) => x.replace(/\s*\d+$/, "")).join(",") !==
			"Alle,Firma,Persönlich"
		)
			failures.push(`${label}: inbox filter is ${(await chips.allInnerTexts()).join(", ")}`);
		await chips.filter({ hasText: "Firma" }).click();
		await p.reload();
		await settle(p);
		await p.evaluate(() => (location.hash = "#/inbox"));
		await panel.waitFor({ timeout: 3000 });
		if (
			(await panel.locator("[aria-pressed=true]").textContent())?.replace(/\s*\d+$/, "") !== "Firma"
		)
			failures.push(`${label}: the inbox filter is not remembered`);
		if (!(await sidebarBlock(p, "Persönlich").count()))
			failures.push(`${label}: the inbox filter changed the workspaces in the sidebar`);
		// the examples in the inbox are the other workspace's
		if (await panel.locator("li[data-row]").count())
			failures.push(`${label}: the inbox lists entries of the workspace left out`);
		// a new note goes to the workspace listed; moved to the one left out, all are listed again
		await panel.getByRole("button", { name: "Neue Notiz" }).click();
		await panel.getByRole("button", { name: "Workspace: Firma" }).click();
		await p.locator("[data-popover]").getByRole("button", { name: "Persönlich" }).click();
		await panel.getByRole("button", { name: "Workspace: Persönlich" }).waitFor({ timeout: 3000 });
		if ((await panel.locator("[aria-pressed=true]").textContent()) !== "Alle")
			failures.push(`${label}: a note in the workspace left out keeps the inbox filter`);
	});
	await check(page, label, "/#/", errors, async (p) => {
		const toggle = async (name: string) => {
			await p.getByRole("button", { name: "Workspaces auswählen" }).click();
			const menu = p.locator("[data-popover]");
			await menu.getByRole("checkbox", { name }).click();
			await p.keyboard.press("Escape");
			await menu.waitFor({ state: "detached", timeout: 3000 });
		};
		await toggle("Firma"); // off
		await p.evaluate(() => (location.hash = "#/inbox"));
		const panel = p.locator("[data-shelf-panel]");
		await panel.locator("li[data-row]").first().waitFor({ timeout: 3000 });
		if (await panel.getByRole("group", { name: "Workspaces auswählen" }).count())
			failures.push(`${label}: the inbox has a workspace filter with one workspace shown`);
		await p.evaluate(() => (location.hash = "#/"));
		await panel.waitFor({ state: "detached", timeout: 3000 });
		await toggle("Firma"); // on again
	});
	await check(page, label, `/#/w/${personal}/i/ex-type-article`, errors, async (p) => {
		await p.locator("[data-column]").getByRole("button", { name: "Mehr" }).first().click();
		await p.getByText("Anheften", { exact: true }).click();
		if (
			!(await shows(
				sidebarBlock(p, "Persönlich")
					.locator("nav[aria-label='Angeheftete Typen']")
					.getByRole("link", { name: "Artikel", exact: true })
					.first(),
				3000,
			))
		)
			failures.push(`${label}: the pinned type page is not in the sidebar`);
	});
	await check(page, label, `/#/w/${personal}/i/ex-work`, errors, async (p) => {
		await p.locator("[data-column]").getByRole("button", { name: "Mehr" }).first().click();
		await p.getByText("In anderen Workspace verschieben").click();
		await p.getByRole("dialog").getByRole("button", { name: "Firma" }).click();
		const ask = p.getByRole("dialog").getByRole("button", { name: "Verschieben" });
		if (await shows(ask, 3000)) await ask.click();
		if (!(await shows(sidebarBlock(p, "Firma").getByText("Arbeit"), 8000)))
			failures.push(`${label}: "Arbeit" did not move into "Firma"`);
		if (await sidebarBlock(p, "Persönlich").locator("a[href$='/i/ex-work']").count())
			failures.push(`${label}: "Arbeit" is still in "Persönlich"`);
	});
	// the blocks in the sidebar change places: from the "…" menu, then by dragging a name; the server keeps the order
	await check(page, label, `/#/w/${personal}/`, errors, async (p) => {
		const blocks = () =>
			p
				.locator("aside section[aria-label]")
				.evaluateAll((s) => s.map((x) => x.getAttribute("aria-label")).join(","));
		const order = async () => {
			const me: Server["me"] = await json(get(server.url, "/api/account", server.token));
			return me.workspaces.map((w) => w.name).join(",");
		};
		/** Waits until the blocks are in this order; if they are not, `problem` says what went wrong. */
		const expectBlocks = async (want: string, problem: string) => {
			await p
				.waitForFunction(
					(want) =>
						[...document.querySelectorAll("aside section[aria-label]")]
							.map((x) => x.getAttribute("aria-label"))
							.join() === want,
					want,
					{ timeout: 3000 },
				)
				.catch(() => {
					// not in that order in time: the check below reports it
				});
			const now = await blocks();
			if (now !== want) failures.push(`${label}: ${problem}: ${now}`);
		};
		if ((await blocks()) !== "Firma,Persönlich")
			failures.push(`${label}: the new workspace is not on top: ${await blocks()}`);
		// its "…" takes room on hover: over the name first
		await sidebarBlock(p, "Firma").getByRole("button", { name: "Firma", exact: true }).hover();
		await sidebarBlock(p, "Firma").getByRole("button", { name: "Aktionen für Firma" }).click();
		await p.locator("[data-popover]").getByRole("button", { name: "Nach unten" }).click();
		await expectBlocks("Persönlich,Firma", '"Nach unten" did not move "Firma" down');
		if ((await order()) !== "Persönlich,Firma")
			failures.push(`${label}: the server did not keep the order: ${await order()}`);
		await sidebarBlock(p, "Firma")
			.locator("[draggable=true]")
			.first()
			.dragTo(sidebarBlock(p, "Persönlich").locator("a[href$='/i/ex-welcome']"), {
				targetPosition: { x: 10, y: 2 },
			});
		await expectBlocks("Firma,Persönlich", 'dragging "Firma" above did not move it');
		await p.reload();
		await settle(p);
		if ((await blocks()) !== "Firma,Persönlich")
			failures.push(`${label}: the order is lost after a reload: ${await blocks()}`);
		// let go anywhere: the top block dragged into the empty space at the bottom goes last
		const area = p.locator("aside div.overflow-y-auto").first();
		const h = (await area.boundingBox())!.height;
		await sidebarBlock(p, "Firma")
			.locator("[draggable=true]")
			.first()
			.dragTo(area, { targetPosition: { x: 100, y: h - 10 } });
		await expectBlocks(
			"Persönlich,Firma",
			'dragged into the empty space below, "Firma" did not go last',
		);
	});
	// "Persönlich" hidden in the selector while one of its pages is open: the page gives way, and
	// nothing of it shows anywhere – not as sorted in the inbox, not in the activity, not in the trash
	await check(page, label, `/#/w/${personal}/`, errors, async (p) => {
		const token = await mcpToken(server.url, personal, server.token);
		const mcp = (name: string, args: unknown) =>
			mcpTool(server.url, token, name, args, `/w/${personal}/mcp`);
		const made = await mcp("create", { items: [{ title: "Nur persönlich" }] });
		const note = /\[([\w-]+)\]/.exec(made)?.[1];
		await mcp("create", { items: [{ title: "Persönlich weg" }] });
		await mcp("delete", { ref: "Persönlich weg" });
		await p.evaluate(() => (location.hash = "#/inbox"));
		const panel = p.locator("[data-shelf-panel]");
		await panel.getByText("Nur persönlich").first().click();
		await p.keyboard.press("s"); // "Morgen wieder": listed as sorted
		await panel.getByText("morgen wieder").waitFor({ timeout: 3000 });
		await p.evaluate((h) => (location.hash = h), `#/w/${personal}/i/${note}`);
		await p.getByRole("button", { name: "Workspaces auswählen" }).click();
		await p.getByRole("checkbox", { name: "Persönlich" }).click();
		await p.keyboard.press("Escape");
		await p
			.waitForFunction((id) => !location.hash.includes(id), personal, { timeout: 3000 })
			.catch(() => failures.push(`${label}: the open page of the hidden workspace stays`));
		for (const [hash, where] of [
			["#/inbox", panel],
			["#/activity", p.locator("main")],
			["#/trash", p.locator("main")],
		] as const) {
			await p.evaluate((h) => (location.hash = h), hash);
			await where.waitFor({ timeout: 3000 });
			await p.waitForTimeout(500);
			const text = await where.innerText();
			for (const title of ["Nur persönlich", "Persönlich weg"])
				if (text.includes(title))
					failures.push(`${label}: ${hash} shows "${title}" of the hidden workspace`);
		}
		await p.keyboard.press("Escape");
		await p.getByRole("button", { name: "Workspaces auswählen" }).click();
		await p.getByRole("checkbox", { name: "Persönlich" }).click();
		await p.keyboard.press("Escape");
		// hidden again from its own "…" menu in the sidebar: gone there, unticked in the selector
		const block = p.getByRole("region", { name: "Persönlich" });
		await block.waitFor({ timeout: 3000 });
		await block.getByRole("button", { name: "Persönlich", exact: true }).hover();
		await block.getByRole("button", { name: "Aktionen für Persönlich" }).click();
		await p.getByRole("button", { name: "Ausblenden", exact: true }).click();
		await block
			.waitFor({ state: "detached", timeout: 3000 })
			.catch(() => failures.push(`${label}: "Ausblenden" in the workspace menu leaves it shown`));
		await p.getByRole("button", { name: "Workspaces auswählen" }).click();
		const box = p.getByRole("checkbox", { name: "Persönlich" });
		if (await box.isChecked())
			failures.push(`${label}: hidden from its menu, the workspace stays ticked in the selector`);
		await box.click();
		await p.keyboard.press("Escape");
	});
	await context.close();
}

/**
 * An owner manages a workspace's people in its settings: a new invite link shows in the list of
 * open links (who made it, until when) and one is revoked; a member is made owner and member
 * again, then removed – each confirmed first.
 */
async function membersOnSettings(browser: Browser, server: Server) {
	const { url, token } = server;
	// the first workspace, not "Firma" from before
	const me: Server["me"] = await json(get(url, "/api/account", token));
	const ws = me.workspaces.find((w) => w.name === "Persönlich")!.id;
	const invite = async (by = token): Promise<string> =>
		(await json(post(url, `/api/workspaces/${ws}/invites`, {}, by))).code;
	const signUp = async (name: string, invite: string): Promise<string> => {
		const email = `${name.toLowerCase()}@example.org`;
		const body = { name, email, password: PASSWORD, invite };
		return (await json(post(url, "/api/account/signup", body))).token;
	};
	const member = async (name: string): Promise<{ id: string; role: string } | undefined> =>
		(await json(get(url, `/api/workspaces/${ws}/members`, token))).find(
			(m: { name: string }) => m.name === name,
		);
	const setBea = async (role: string) =>
		fetch(`${url}/api/workspaces/${ws}/members/${(await member("Bea"))!.id}`, {
			method: "PATCH",
			headers: { "content-type": "application/json", ...auth(token) },
			body: JSON.stringify({ role }),
		});
	const bea = await signUp("Bea", await invite());
	const old = await invite();
	// a link Bea made while an owner: it goes when Bea is removed
	await setBea("owner");
	const beas = await invite(bea);
	await setBea("member");
	let cem = "";
	const { context, page, errors } = await openPage(browser, server);
	const label = "members";
	await check(page, label, `/#/w/${ws}/settings/members`, errors, async (p) => {
		const links = p.getByRole("list", { name: "Einladungslinks" }).getByRole("listitem");
		await links.first().waitFor({ timeout: 5000 });
		if ((await links.count()) !== 2)
			failures.push(
				`${label}: ${await links.count()} open links instead of the two made by the API`,
			);
		const forMember = (await links.filter({ hasText: old }).textContent()) ?? "";
		if (!forMember.includes("Mitglied · Von E2E am"))
			failures.push(`${label}: the link for a member does not say so: ${forMember}`);
		// a link for an owner, from the menu: whoever joins with it is one, and only one person can
		await p.getByRole("button", { name: "Neuer Link" }).click();
		await p.locator("[data-popover]").getByRole("button", { name: "Für einen Besitzer" }).click();
		await links.nth(2).waitFor({ timeout: 3000 });
		const made = (await links.first().textContent()) ?? "";
		if (!made.includes("Besitzer · Von E2E am"))
			failures.push(`${label}: the new link does not say its role and who made it: ${made}`);
		const code = ((await links.first().locator("code").textContent()) ?? "").split("/join/")[1]!;
		cem = await signUp("Cem", code);
		if ((await member("Cem"))?.role !== "owner")
			failures.push(`${label}: who joined with the owner link is no owner`);
		if ((await status(get(url, `/api/invites/${code}`))) !== 404)
			failures.push(`${label}: the single-use link still works after its first use`);
		// revoking asks first: cancelled, the link stays; confirmed, it goes
		await links.filter({ hasText: old }).getByRole("button", { name: "Widerrufen" }).click();
		await p
			.getByRole("dialog", { name: "Link widerrufen?" })
			.getByRole("button", { name: "Abbrechen" })
			.click();
		await p
			.getByRole("dialog", { name: "Link widerrufen?" })
			.waitFor({ state: "detached", timeout: 3000 });
		if ((await status(get(url, `/api/invites/${old}`))) !== 200)
			failures.push(`${label}: a cancelled revoke took the link back`);
		await links.filter({ hasText: old }).getByRole("button", { name: "Widerrufen" }).click();
		await p
			.getByRole("dialog", { name: "Link widerrufen?" })
			.getByRole("button", { name: "Widerrufen", exact: true })
			.click();
		await links.filter({ hasText: old }).waitFor({ state: "detached", timeout: 3000 });
		if ((await status(get(url, `/api/invites/${old}`))) !== 404)
			failures.push(`${label}: the revoked link still works`);

		const beaRow = p
			.getByRole("list", { name: "Mitglieder" })
			.getByRole("listitem")
			.filter({ hasText: "Bea" });
		const choose = async (item: string) => {
			await beaRow.getByRole("button", { name: "Aktionen für Bea" }).click();
			await p.locator("[data-popover]").getByRole("button", { name: item, exact: true }).click();
			await p.getByRole("dialog").getByRole("button", { name: item, exact: true }).click();
		};
		await choose("Zum Besitzer machen");
		await beaRow.getByText("Besitzer").waitFor({ timeout: 3000 });
		if ((await member("Bea"))?.role !== "owner")
			failures.push(`${label}: Bea is no owner on the server`);
		await choose("Zum Mitglied machen");
		await beaRow.getByText("Mitglied", { exact: true }).waitFor({ timeout: 3000 });
		if ((await member("Bea"))?.role !== "member")
			failures.push(`${label}: Bea is no member on the server`);
		await choose("Entfernen");
		await beaRow.waitFor({ state: "detached", timeout: 3000 });
		if (!(await goes(links.filter({ hasText: beas }), 3000)))
			failures.push(`${label}: the removed member's link is still listed`);
		if (await member("Bea")) failures.push(`${label}: Bea is still in the workspace on the server`);
	});
	await context.close();
	// the server's only account again: deleting it later leaves the server as new
	for (const token of [bea, cem])
		if (token) await del(url, "/api/account", token, { password: PASSWORD });
}

async function deleteAccountOnSettings(browser: Browser, server: Server) {
	const context = await signedIn(browser, server);
	const page = await context.newPage();
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	await page.goto("/", { waitUntil: "load" });
	await settle(page);
	await check(page, "delete account", "/#/settings/account", errors, async (p) => {
		await p.getByRole("button", { name: "Konto endgültig löschen", exact: true }).click();
		const dialog = p.getByRole("dialog", { name: "Konto endgültig löschen" });
		await dialog.getByLabel("Passwort").fill("wrong");
		await dialog.getByRole("button", { name: "Konto endgültig löschen", exact: true }).click();
		await dialog.getByRole("alert").filter({ hasText: "Das Passwort stimmt nicht." }).waitFor();
		await dialog.getByLabel("Passwort").fill(PASSWORD);
		await dialog.getByRole("button", { name: "Konto endgültig löschen", exact: true }).click();
		await dialog.getByRole("alert").filter({ hasText: "letzter Owner" }).waitFor();
		await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
		// Use the existing workspace API so the final confirmation also cleans an open local replica.
		const me: Server["me"] = await json(get(server.url, "/api/account", server.token));
		for (const w of me.workspaces) {
			const response = await del(server.url, `/api/workspaces/${w.id}`, server.token);
			if (!response.ok) throw new Error("could not delete test workspace");
		}
		await p.getByRole("button", { name: "Konto endgültig löschen", exact: true }).click();
		await dialog.getByLabel("Passwort").fill(PASSWORD);
		// the app shows the sign-in once the account is gone, then loads itself afresh (restart in
		// accounts.ts): the checks below are for the page after that
		const reloaded = p.waitForEvent("load");
		await dialog.getByRole("button", { name: "Konto endgültig löschen", exact: true }).click();
		await reloaded;
		await p.getByRole("button", { name: "Konto anlegen", exact: true }).waitFor();
		const stored = await p.evaluate(() => ({
			account: JSON.parse(localStorage.getItem("orbis.account") ?? "null"),
			spaces: JSON.parse(localStorage.getItem("orbis.spaces") ?? "[]"),
		}));
		if (stored.account || stored.spaces.length)
			throw new Error("account or workspace metadata remained on this device");
		const databases = await p.evaluate(async () =>
			(await indexedDB.databases()).map((db) => db.name),
		);
		if (
			databases.some(
				(name) => name === "orbis" || name === "orbis-files" || name?.startsWith("orbis-ws-"),
			)
		)
			throw new Error("workspace database remained on this device");
	});
	await context.close();
}

/**
 * The web app connects a further server: one that does not list the app's origin says what to set
 * there; one that does lets it sign in, and its workspace opens and syncs.
 */
async function furtherServer(browser: Browser, server: Server) {
	const dirs = [
		mkdtempSync(join(tmpdir(), "orbis-e2e-")),
		mkdtempSync(join(tmpdir(), "orbis-e2e-")),
	];
	const origin = new URL(server.url).origin;
	const open = await bootServer({ ORBIS_DATA: dirs[0]!, ORBIS_APP_ORIGINS: origin });
	const closed = await bootServer({ ORBIS_DATA: dirs[1]! });
	const label = "further server";
	try {
		const there = await firstAccount(open.url, false);
		await newWorkspace(open.url, there.token, "Team");
		const context = await signedIn(browser, server);
		const page = await context.newPage();
		// a server that does not let the app in fails its requests in the console: expected here
		const errors: string[] = [];
		page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
		await check(page, label, "/#/settings/account", errors, async (p) => {
			await p.getByRole("button", { name: "Mit Server verbinden" }).click();
			const dialog = p.getByRole("dialog", { name: "Mit Server verbinden" });
			await dialog.getByLabel("Adresse des Servers").fill(closed.url);
			await dialog.getByRole("button", { name: "Weiter" }).click();
			const refused = await shows(
				dialog.getByRole("alert").filter({ hasText: `${origin} dort in ORBIS_APP_ORIGINS` }),
				5000,
			);
			if (!refused) failures.push(`${label}: no hint to list ${origin} in ORBIS_APP_ORIGINS`);
			await dialog.getByLabel("Adresse des Servers").fill(open.url);
			await dialog.getByRole("button", { name: "Weiter" }).click();
			await dialog.getByLabel("E-Mail").fill("e2e@example.org");
			await dialog.getByLabel("Passwort").fill(PASSWORD);
			await dialog.getByRole("button", { name: "Anmelden" }).click();
			await dialog.waitFor({ state: "detached", timeout: 8000 });
			// two accounts: a list, each on its own page with the way back in the path
			const settings = p.getByRole("dialog");
			const rows = settings.getByRole("button", { name: /e2e@example\.org/ });
			await rows.nth(1).waitFor({ timeout: 3000 });
			if (await settings.getByRole("button", { name: "Passwort ändern" }).count())
				failures.push(`${label}: the list of accounts shows an account's settings`);
			await rows.filter({ hasText: new URL(open.url).host }).click();
			await settings.getByText(new URL(open.url).host, { exact: true }).waitFor({ timeout: 3000 });
			if ((await settings.getByRole("button", { name: "Passwort ändern" }).count()) !== 1)
				failures.push(`${label}: an account's page does not show its settings alone`);
			await settings.getByRole("button", { name: "Konto", exact: true }).last().click();
			await rows.nth(1).waitFor({ timeout: 3000 });
		});
		const team = (
			await page.evaluate(() => JSON.parse(localStorage.getItem("orbis.spaces") ?? "[]"))
		).find((w: { name: string; server?: string }) => w.name === "Team");
		if (team?.server !== open.url)
			failures.push(`${label}: "Team" is not listed as a workspace on ${open.url}`);
		// opened, the app sets it up there over the sync connection
		else
			await check(page, label, `/#/w/${team.id}/`, errors, async () => {
				let synced = false;
				for (let i = 0; i < 50 && !synced; i++) {
					const events = await json(
						get(open.url, `/w/${team.id}/api/activity?limit=5`, there.token),
					);
					synced = Array.isArray(events) && events.length > 0;
					if (!synced) await Bun.sleep(200);
				}
				if (!synced) failures.push(`${label}: the workspace's setup did not reach the server`);
			});
		await context.close();
	} finally {
		for (const h of [open, closed]) {
			h.proc.kill();
			await h.proc.exited;
		}
		for (const d of dirs) rmSync(d, { recursive: true, force: true });
	}
}

run().catch((err) => {
	console.error(err);
	process.exit(1);
});
