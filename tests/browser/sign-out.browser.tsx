// What only this device has never goes unasked: signing out asks, and so does signing in as someone
// else. After a session ended one signs in again in place, and everything here stays.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { accountOf, refresh, signIn, signOut, spaceById } from "../../packages/ui/src/accounts";
import { storageNames } from "../../packages/ui/src/browser";
import { openReplica } from "../../packages/ui/src/replicas";
import { SignedOut } from "../../packages/ui/src/ui/Banners";
import { ConfirmHost } from "../../packages/ui/src/ui/feedback";
import { workspace } from "./workspace";

const NAS = "https://nas.example.org";
/** Tokens the servers take no longer. */
const ended = new Set<string>();
/** The tokens of the sessions that were ended. */
const signedOut: string[] = [];

/** Signing in gives a token that names the account; the server on the NAS has one workspace. */
function answer(input: RequestInfo | URL, init?: RequestInit) {
	const url = new URL(String(input), location.href);
	const token = new Headers(init?.headers).get("authorization")?.slice("Bearer ".length) ?? "";
	const as = (email: string) => ({ id: `u-${email.split("@")[0]}`, name: "Test", email });
	if (url.pathname === "/api/auth/sign-in/email") {
		const { email } = JSON.parse(String(init?.body));
		return Response.json({ token: `new ${email}`, user: as(email) });
	}
	if (url.pathname === "/api/account/signout") signedOut.push(token);
	if (url.pathname !== "/api/account") return Response.json({ ok: true });
	if (ended.has(token)) return Response.json({ error: "unauthorized" }, { status: 401 });
	const id = url.origin === NAS ? "club" : "ws";
	return Response.json({
		user: as(token.split(" ")[1] ?? "test@example.org"),
		workspaces: [{ id, name: id, role: "owner" }],
	});
}

beforeEach(async () => {
	await workspace(false);
	vi.spyOn(window, "fetch").mockImplementation((...args) => Promise.resolve(answer(...args)));
	await signIn("test@example.org", "secret", NAS);
	await render(
		<>
			<SignedOut />
			<ConfirmHost />
		</>,
	);
});
afterEach(async () => {
	await cleanup();
	vi.mocked(window.fetch).mockRestore();
});

/** A note and a file in "club" that its server, never reached, does not have. */
async function unsent() {
	const { repo, files } = openReplica("club", () => ({
		base: `${NAS}/w/club`,
		token: "test",
		person: { id: "u-test", name: "Test" },
		storage: storageNames("club"),
	}));
	await expect.poll(() => repo.status.loaded).toBe(true);
	repo.create({ title: "Only here" });
	await repo.saved();
	await files.adopt("0".repeat(64), new Blob(["only here"]), "only-here.txt");
}

test("a session that ended: signing in again on the banner keeps the copies here", async () => {
	ended.add("test");
	await refresh();
	await page.getByRole("button", { name: "Neu anmelden" }).click();
	await page.getByLabelText("Passwort").fill("secret");
	await page.getByRole("button", { name: "Bestätigen" }).click();
	await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
	await expect.element(page.getByRole("button", { name: "Neu anmelden" })).not.toBeInTheDocument();
	expect(accountOf()).toMatchObject({ token: "new test@example.org", lost: false });
	expect([spaceById("ws"), spaceById("club")]).toMatchObject([{ id: "ws" }, { id: "club" }]);
	expect(signedOut).toEqual([]);
});

test("signing out and signing in as someone else ask about what only this device has", async () => {
	await unsent();
	const question = page.getByRole("dialog", { name: "Nicht abgeglichene Änderungen" });
	const cancel = async () => {
		await expect.element(question.getByText(/^2 Änderungen auf diesem Gerät/)).toBeVisible();
		await question.getByRole("button", { name: "Abbrechen" }).click();
	};
	// the app's own server: every workspace here would go
	for (const server of [NAS, undefined]) {
		const out = signOut(server);
		await cancel();
		await out;
		expect(signedOut).toEqual([]);
		const other = signIn("other@example.org", "secret", server);
		await cancel();
		await other;
		expect(accountOf(server)?.user.id).toBe("u-test");
		expect(signedOut.splice(0)).toEqual(["new other@example.org"]);
	}

	// a connection that stays: the copy never goes completely, or the page would load anew
	await new Promise((opened) => {
		indexedDB.open(storageNames("club").files).onsuccess = opened;
	});
	void signOut(NAS);
	await question.getByRole("button", { name: "Änderungen verwerfen" }).click();
	await expect.poll(() => accountOf(NAS)).toBeNull();
	expect(spaceById("club")).toBeUndefined();
});
