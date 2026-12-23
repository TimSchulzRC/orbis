// The desktop app's updates: the newest release of its own channel with an installer for this system.
import { expect, test } from "bun:test";
import {
	changeItems,
	changesSince,
	compareVersions,
	installedNotes,
	isInstallerFor,
	pickUpdate,
	type Release,
	versionsAfterStart,
} from "../../apps/desktop/src/updates";

test("versions in semver order, a release after its nightlies", () => {
	const sorted = [
		"0.0.2-nightly.20261030.2",
		"0.0.2-nightly.20261030.10",
		"0.0.2-nightly.20261031.1",
		"0.0.2",
		"0.0.3-nightly.20261101.1",
		"0.1.0",
	];
	for (let i = 1; i < sorted.length; i++) {
		expect(compareVersions(sorted[i - 1]!, sorted[i]!)).toBeLessThan(0);
		expect(compareVersions(sorted[i]!, sorted[i - 1]!)).toBeGreaterThan(0);
	}
	expect(compareVersions("0.0.2", "0.0.2")).toBe(0);
});

const mac = { platform: "darwin", arch: "arm64", appImage: false };
const assets = (v: string) =>
	[
		`Orbis-${v}-mac-arm64.dmg`,
		`Orbis-${v}-mac-x64.dmg`,
		`Orbis-${v}-win-x64.exe`,
		`Orbis-${v}-linux-x86_64.AppImage`,
		`Orbis-${v}-linux-amd64.deb`,
	].map((name) => ({ name, browser_download_url: `https://dl/${name}` }));
const release = (v: string, withAssets = true): Release => ({
	tag_name: `v${v}`,
	draft: false,
	assets: withAssets ? assets(v) : [],
});

test("the installer for this system", () => {
	const names = assets("0.0.2").map((a) => a.name);
	const pick = (sys: typeof mac) => names.filter((n) => isInstallerFor(n, sys));
	expect(pick(mac)).toEqual(["Orbis-0.0.2-mac-arm64.dmg"]);
	expect(pick({ ...mac, arch: "x64" })).toEqual(["Orbis-0.0.2-mac-x64.dmg"]);
	expect(pick({ platform: "win32", arch: "x64", appImage: false })).toEqual([
		"Orbis-0.0.2-win-x64.exe",
	]);
	expect(pick({ platform: "linux", arch: "x64", appImage: true })).toEqual([
		"Orbis-0.0.2-linux-x86_64.AppImage",
	]);
	expect(pick({ platform: "linux", arch: "x64", appImage: false })).toEqual([
		"Orbis-0.0.2-linux-amd64.deb",
	]);
});

test("a nightly looks for the newest nightly, a stable build for the newest stable one", () => {
	const releases = [
		release("0.0.3-nightly.20261102.1", false), // its installers are still being built
		release("0.0.3-nightly.20261101.2"),
		release("0.0.2"),
		release("0.0.3-nightly.20261101.1"),
		{ ...release("0.0.4"), draft: true },
	];
	expect(pickUpdate(releases, "0.0.3-nightly.20261101.1", mac)).toEqual({
		version: "0.0.3-nightly.20261101.2",
		url: "https://dl/Orbis-0.0.3-nightly.20261101.2-mac-arm64.dmg",
	});
	expect(pickUpdate(releases, "0.0.3-nightly.20261101.2", mac)).toBeNull();
	expect(pickUpdate(releases, "0.0.1", mac)?.version).toBe("0.0.2");
	expect(pickUpdate(releases, "0.0.2", mac)).toBeNull();
	expect(pickUpdate(releases, "dev", mac)).toBeNull();
});

// the notes GitHub generates for a release (release.yml: --generate-notes)
const notes = (...points: string[]) =>
	[
		"## What's Changed",
		...points.map((p, i) => `* ${p} in https://github.com/o/r/pull/${i + 1}`),
		"",
		"## New Contributors",
		"* @someone made their first contribution in https://github.com/o/r/pull/9",
		"",
		"",
		"**Full Changelog**: https://github.com/o/r/compare/a...b",
	].join("\n");

test("the changes of a release: one point per pull request, without Dependabot", () => {
	expect(
		changeItems(
			notes(
				"Bump the dependencies group with 21 updates by @dependabot[bot]",
				"Graph opens again, select all and type replaces everything by @TimSchulzRC",
				"⌘, opens the settings by @someone",
			).replace("\n", "\r\n"),
		),
	).toEqual([
		"Graph opens again, select all and type replaces everything",
		"⌘, opens the settings",
	]);
	expect(changeItems("Built by hand.")).toEqual([]);
	expect(changeItems(null)).toEqual([]);
});

test("an update shows the changes of every release it skips, newest first, each once", () => {
	const withNotes = (v: string, ...points: string[]): Release => ({
		...release(v),
		body: notes(...points.map((p) => `${p} by @me`)),
	});
	const releases = [
		withNotes("0.0.2-nightly.20261101.1", "installed already"),
		withNotes("0.0.2-nightly.20261102.1", "first", "again"),
		{ ...withNotes("0.0.2-nightly.20261102.2", "draft"), draft: true },
		withNotes("0.0.2-nightly.20261103.1", "second", "again", "second"),
		withNotes("0.0.2-nightly.20261104.1", "beyond the update"),
		withNotes("0.0.2", "stable"),
	];
	expect(changesSince(releases, "0.0.2-nightly.20261101.1", "0.0.2-nightly.20261103.1")).toEqual([
		{ version: "0.0.2-nightly.20261103.1", items: ["second", "again"] },
		{ version: "0.0.2-nightly.20261102.1", items: ["first"] },
	]);
	// a stable build sees stable releases only
	expect(changesSince(releases, "0.0.1", "0.0.2")).toEqual([
		{ version: "0.0.2", items: ["stable"] },
	]);
});

test("the installed version shows all since the version it replaced", () => {
	const withNotes = (v: string, point: string): Release => ({
		...release(v),
		body: notes(`${point} by @me`),
	});
	const [a, b, c] = [1, 2, 3].map((n) => `0.0.2-nightly.2026110${n}.1`) as [string, string, string];
	const releases = [withNotes(c, "third"), withNotes(b, "second"), withNotes(a, "first")];
	const third = { version: c, items: ["third"] };
	expect(installedNotes(releases, c, a)).toEqual({
		page: `https://github.com/TimSchulzRC/orbis/releases/tag/v${c}`,
		changes: [third, { version: b, items: ["second"] }],
	});
	// a new installation, a change of channel, a downgrade: only its own
	expect(installedNotes(releases, c, undefined).changes).toEqual([third]);
	expect(installedNotes(releases, c, "0.0.1").changes).toEqual([third]);
	expect(installedNotes(releases, a, c).changes).toEqual([{ version: a, items: ["first"] }]);
	expect(installedNotes([], c, a).changes).toEqual([]);
});

test("the version an update replaced stays known until the next update", () => {
	const first = versionsAfterStart({}, "0.0.1");
	expect(first).toEqual({ version: "0.0.1", previous: undefined });
	const updated = versionsAfterStart(first, "0.0.2");
	expect(updated).toEqual({ version: "0.0.2", previous: "0.0.1" });
	expect(versionsAfterStart(updated, "0.0.2")).toEqual(updated);
});
