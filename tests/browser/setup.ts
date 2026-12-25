// Before any module of the interface loads: the app in German, signed in with one workspace,
// "ws", whose replica is the workspace in memory (workspace.ts) instead of one that syncs.
import { vi } from "vitest";
import "@orbis/ui/styles.css";

localStorage.clear();
localStorage.setItem("orbis.lang", "de");
localStorage.setItem(
	"orbis.account",
	JSON.stringify({
		token: "test",
		user: { id: "u-test", name: "Test", email: "test@example.org" },
	}),
);
localStorage.setItem(
	"orbis.spaces",
	JSON.stringify([{ id: "ws", name: "Personal", role: "owner" }]),
);
localStorage.setItem("orbis.active", "ws");

// accounts.ts as it is, only replica() answers with the workspace in memory. Spied, not replaced
// by a factory: accounts.ts and hooks.ts import each other, and a factory that loads the original
// would wait for itself.
vi.mock("../../packages/ui/src/accounts", { spy: true });
const accounts = await import("../../packages/ui/src/accounts");
const current = await import("../../packages/ui/src/repo");
const { noFiles } = await import("./workspace");
vi.mocked(accounts.replica).mockImplementation((id) => {
	if (!id) throw new Error("no workspace"); // as the original
	return { repo: current.repo, files: noFiles };
});
