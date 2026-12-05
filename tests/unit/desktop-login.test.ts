// Starting with the Mac (apps/desktop/src/login.ts): the launch agent's file.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HIDDEN, LaunchAgent, launchAgent } from "../../apps/desktop/src/login";

const dir = mkdtempSync(join(tmpdir(), "orbis-login-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("the launch agent starts the app hidden; each installation keeps to its own", () => {
	const plist = launchAgent(
		"app.orbis.desktop.login",
		"/Applications/Orbis & Co.app/x",
		"app.orbis.desktop",
	);
	expect(plist).toContain("<string>/Applications/Orbis &amp; Co.app/x</string>");
	expect(plist).toContain(`<string>${HIDDEN}</string>`);
	expect(plist).toContain("<key>RunAtLoad</key>");

	const agents = join(dir, "LaunchAgents");
	const file = join(agents, "app.orbis.desktop.login.plist");
	// two installations share the bundle id, so the file: real ones, so that one "is gone" later
	const apps = (name: string) => {
		const path = join(dir, `${name}.app/Contents/MacOS/Orbis`);
		mkdirSync(join(path, ".."), { recursive: true });
		writeFileSync(path, "");
		return new LaunchAgent(agents, "app.orbis.desktop", path);
	};
	const orbis = apps("Orbis & Co");
	const dev = apps("Orbis Dev");
	expect(orbis.enabled).toBe(false);
	orbis.set(true);
	expect(readFileSync(file, "utf8")).toContain("Orbis &amp; Co.app");
	expect(orbis.enabled).toBe(true);
	// the other installation neither counts it as its own, nor takes it over or removes it
	expect(dev.enabled).toBe(false);
	dev.refresh();
	dev.set(false);
	expect(orbis.enabled).toBe(true);
	// once the app it starts is gone, the next one that runs takes it over
	rmSync(join(dir, "Orbis & Co.app"), { recursive: true });
	dev.refresh();
	expect(dev.enabled).toBe(true);
	dev.set(false);
	expect(existsSync(file)).toBe(false);
});
