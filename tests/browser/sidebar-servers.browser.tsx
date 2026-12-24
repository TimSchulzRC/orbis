// Workspaces of two servers in the sidebar: resting on a name tells the server, and a block can be
// dragged between those of the other server, where it stays after the servers were asked again.

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { refresh, signIn } from "../../packages/ui/src/accounts";
import { Sidebar } from "../../packages/ui/src/ui/Sidebar";
import { KEYS } from "../../packages/ui/src/ui/storage";
import { noop, workspace } from "./workspace";

const NAS = "https://nas.example.org";
const names: Record<string, string[]> = {
	[location.origin]: ["Personal"],
	[NAS]: ["Company", "Club"],
};
/** The orders of workspaces sent to a server. */
const sent: unknown[] = [];

beforeEach(async () => {
	await workspace(false);
	vi.spyOn(window, "fetch").mockImplementation((input, init) => {
		const answer = (body: unknown) => Promise.resolve(Response.json(body));
		const url = new URL(String(input), location.href);
		const user = { id: "u-test", name: "Test", email: "test@example.org" };
		if (init?.method === "PUT") sent.push(JSON.parse(String(init.body)).order);
		if (url.pathname === "/api/auth/sign-in/email") return answer({ token: "t", user });
		if (url.pathname !== "/api/account") return answer({ ok: true });
		const workspaces = names[url.origin]!.map((name) => ({
			id: name === "Personal" ? "ws" : name,
			name,
			role: "owner",
		}));
		return answer({ user, workspaces });
	});
	await signIn("test@example.org", "secret", NAS);
	// folded: short blocks to drag past each other
	for (const id of ["ws", "Company", "Club"]) localStorage.setItem(KEYS.sidebarSpace(id), "false");
	await render(
		<div style={{ height: 800, display: "flex" }}>
			<Sidebar onSearch={noop} toggle={null} />
		</div>,
	);
});

afterEach(async () => {
	await commands.mouse("up");
	await cleanup();
	vi.mocked(window.fetch).mockRestore();
});

const blocks = () =>
	[...document.querySelectorAll("[data-space-block]")].map((b) => b.getAttribute("aria-label"));

test("resting on a workspace's name tells its server, crossing it does not", async () => {
	const tip = page.getByRole("tooltip");
	await page.getByRole("button", { name: "Company", exact: true }).hover();
	await new Promise((r) => setTimeout(r, 350));
	expect(tip.query()).toBeNull();
	await expect.element(tip).toHaveTextContent("nas.example.org");
	await userEvent.unhover(page.getByRole("button", { name: "Company", exact: true }));
	await expect.element(tip).not.toBeInTheDocument();
	await page.getByRole("button", { name: "Personal", exact: true }).hover();
	await expect.element(tip).toHaveTextContent(location.host);
});

test("a workspace dragged between those of another server stays there", async () => {
	expect(blocks()).toEqual(["Personal", "Company", "Club"]);
	const grip = (name: string) =>
		page.elementLocator(
			page.getByRole("region", { name }).element().querySelector("[draggable=true]")!,
		);
	await userEvent.dragAndDrop(grip("Personal"), grip("Company"));
	await expect.poll(blocks).toEqual(["Company", "Personal", "Club"]);
	// its own server has nothing to note
	expect(sent).toEqual([]);
	await refresh();
	await expect.poll(blocks).toEqual(["Company", "Personal", "Club"]);
	// past both: its server learns its own new order only
	await userEvent.dragAndDrop(grip("Club"), grip("Company"));
	await expect.poll(blocks).toEqual(["Club", "Company", "Personal"]);
	expect(sent).toEqual([["Club", "Company"]]);
});
