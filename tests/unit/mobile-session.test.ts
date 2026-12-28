// The accounts of the iPhone app (apps/mobile/src/lib/session.ts): what happens to changes that only
// the phone has when another account signs in to a known server.
import { afterAll, expect, test } from "bun:test";
import type { Repo } from "@orbis/sync";
import { alerts, mobileModule } from "../support/expo";
import { removeTempDirs, tempDir } from "../support/helpers";

const { signIn, accountOf, replica, onlyHere, signOut } = await mobileModule<{
	signIn(server: string, email: string, password: string): Promise<boolean>;
	accountOf(server: string): { user: { id: string } } | undefined;
	replica(space: string): Repo | undefined;
	onlyHere(server: string): Promise<number>;
	signOut(server: string): Promise<void>;
}>("session.ts", tempDir("orbis-session-"));

/** Tokens the app signed out. */
const ended: string[] = [];
/** Every account is named by its email's first part, its token and its workspace after it. */
const http = Bun.serve({
	port: 0,
	async fetch(req) {
		const { pathname } = new URL(req.url);
		const who = req.headers.get("authorization")?.replace("Bearer token-", "") ?? "";
		if (pathname === "/api/auth/sign-in/email") {
			const { email } = (await req.json()) as { email: string };
			return Response.json({ token: `token-${email.split("@")[0]}` });
		}
		if (pathname === "/api/account")
			return Response.json({
				user: { id: who, name: who, email: `${who}@example.org` },
				workspaces: [{ id: `space-${who}`, name: who }],
			});
		if (pathname === "/api/account/signout") ended.push(who);
		return Response.json({ ok: true });
	},
});
const server = `http://localhost:${http.port}`;
afterAll(async () => {
	await signOut(server);
	await http.stop(true);
	removeTempDirs();
});

test("another account on a known server asks before unsent changes go", async () => {
	expect(await signIn(server, "ada@example.org", "x")).toBe(true);
	const repo = replica("space-ada")!;
	while (!repo.status.loaded) await Bun.sleep(1);
	const note = repo.create({ title: "Written offline" });
	expect(await onlyHere(server)).toBe(1);

	// kept: nothing changes, and the other account's session ends
	alerts.press = "cancel";
	expect(await signIn(server, "bob@example.org", "x")).toBe(false);
	expect(alerts.asked).toHaveLength(1);
	expect(alerts.asked[0]).toContain("ada@example.org");
	expect(accountOf(server)?.user.id).toBe("ada");
	expect(replica("space-ada")?.get(note)?.title).toBe("Written offline");
	expect(ended).toEqual(["bob"]);

	// the same account again: no question, the change stays
	expect(await signIn(server, "ada@example.org", "x")).toBe(true);
	expect(await onlyHere(server)).toBe(1);

	alerts.press = "destructive";
	expect(await signIn(server, "bob@example.org", "x")).toBe(true);
	expect(alerts.asked).toHaveLength(2);
	expect(accountOf(server)?.user.id).toBe("bob");
	expect(replica("space-ada")).toBeUndefined();
	expect(ended).toEqual(["bob", "ada"]);

	// nothing unsent: no question
	expect(await signIn(server, "ada@example.org", "x")).toBe(true);
	expect(alerts.asked).toHaveLength(2);
});
