// Updates of the desktop app: the newest GitHub release of this build's channel with an installer
// for this system (release.yml attaches them). A nightly looks for nightlies, a stable build for
// stable releases, a dev build (unpackaged, or from the Desktop workflow) for none. Without
// electron, so the tests can load it.
import { type ReleaseChanges, type ReleaseNotes, releasePage } from "@orbis/core/release";
import { channelOf } from "../../server/src/icons";

export const RELEASES = "https://api.github.com/repos/TimSchulzRC/orbis/releases?per_page=100";

/** What the GitHub API says about a release (only what is used here). */
export interface Release {
	tag_name: string;
	html_url?: string;
	draft: boolean;
	/** the release notes: GitHub writes them (release.yml, --generate-notes) */
	body?: string | null;
	/** `digest`: "sha256:<hex>", which GitHub computes for every upload */
	assets: { name: string; browser_download_url: string; digest?: string | null }[];
}

/** A newer version and its installer for this system. */
export interface Update {
	version: string;
	url: string;
	/** the installer's SHA-256 in hex, when GitHub gives one */
	sha256?: string;
	/** its release page on GitHub */
	page?: string;
}

/** This system, the way release.yml names the installers (electron-builder: artifactName). */
export interface System {
	platform: string;
	arch: string;
	/** started as an AppImage (Linux): an AppImage again, otherwise the .deb */
	appImage: boolean;
}

const parts = (v: string) => {
	const dash = v.indexOf("-");
	const main = (dash < 0 ? v : v.slice(0, dash)).split(".").map(Number);
	return { main, pre: dash < 0 ? [] : v.slice(dash + 1).split(".") };
};

/**
 * Semver order: 0.0.2-nightly.20261030.2 < 0.0.2-nightly.20261031.1 < 0.0.2 < 0.0.3-nightly.….
 * Negative when `a` is older than `b`.
 */
export function compareVersions(a: string, b: string): number {
	const x = parts(a);
	const y = parts(b);
	for (let i = 0; i < 3; i++) {
		const d = (x.main[i] ?? 0) - (y.main[i] ?? 0);
		if (d) return d;
	}
	// a release is newer than its pre-releases
	if (!(x.pre.length && y.pre.length)) return y.pre.length - x.pre.length;
	for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
		const p = x.pre[i];
		const q = y.pre[i];
		if (p === undefined) return -1;
		if (q === undefined) return 1;
		const pn = /^\d+$/.test(p);
		const qn = /^\d+$/.test(q);
		if (pn && qn && Number(p) !== Number(q)) return Number(p) - Number(q);
		if (pn !== qn) return pn ? -1 : 1;
		if (!pn && p !== q) return p < q ? -1 : 1;
	}
	return 0;
}

const OS: Record<string, string> = { darwin: "mac", win32: "win", linux: "linux" };
// electron-builder names an architecture differently per format (AppImage x86_64, deb amd64)
const ARCH: Record<string, string[]> = {
	x64: ["x64", "x86_64", "amd64"],
	arm64: ["arm64", "aarch64"],
};

/** Whether `name` is the installer for `sys`: Orbis-<version>-<os>-<arch>.<ext>. */
export function isInstallerFor(name: string, sys: System): boolean {
	const os = OS[sys.platform];
	if (!os) return false;
	const ext =
		sys.platform === "darwin"
			? "dmg"
			: sys.platform === "win32"
				? "exe"
				: sys.appImage
					? "AppImage"
					: "deb";
	return (ARCH[sys.arch] ?? [sys.arch]).some((arch) => name.endsWith(`-${os}-${arch}.${ext}`));
}

/** The newest release of the channel of `current` that is newer and has an installer for `sys`. */
export function pickUpdate(releases: Release[], current: string, sys: System): Update | null {
	const channel = channelOf(current);
	if (channel === "dev") return null;
	let best: Update | null = null;
	for (const r of releases) {
		const version = r.tag_name.replace(/^v/, "");
		if (r.draft || channelOf(version) !== channel || compareVersions(version, current) <= 0)
			continue;
		const installer = r.assets.find((a) => isInstallerFor(a.name, sys));
		if (installer && (!best || compareVersions(version, best.version) > 0)) {
			const sha256 = installer.digest?.match(/^sha256:([0-9a-f]{64})$/)?.[1];
			best = {
				version,
				url: installer.browser_download_url,
				...(sha256 ? { sha256 } : {}),
				...(r.html_url ? { page: r.html_url } : {}),
			};
		}
	}
	return best;
}

/**
 * The points under "## What's Changed" in notes GitHub generated: one per pull request, its title
 * without " by @… in <link>". Dependabot's bumps stay out: they say nothing to someone updating.
 */
export function changeItems(body: string | null | undefined): string[] {
	const items: string[] = [];
	let inside = false;
	for (const raw of (body ?? "").split(/\r?\n/)) {
		const line = raw.trim();
		if (line.startsWith("#")) {
			inside = /^##\s+What's Changed/i.test(line);
			continue;
		}
		const point = inside && /^[-*]\s+(.+)$/.exec(line)?.[1];
		if (!point) continue;
		const by = /^(.*?) by @(\S+) in \S+$/.exec(point);
		if (by && /^dependabot/i.test(by[2]!)) continue;
		const text = (by ? by[1]! : point).trim();
		if (text) items.push(text);
	}
	return items;
}

/**
 * What every release of the channel of `current` after it, up to `target`, changes; newest first,
 * so who skipped a few nightlies sees all that comes. A point a newer release names again (a
 * stable release lists all since the last stable one) shows only there.
 */
export function changesSince(
	releases: Release[],
	current: string,
	target: string,
): ReleaseChanges[] {
	const channel = channelOf(current);
	const seen = new Set<string>();
	const out: ReleaseChanges[] = [];
	const picked = releases
		.map((r) => ({ r, version: r.tag_name.replace(/^v/, "") }))
		.filter(
			({ r, version }) =>
				!r.draft &&
				channelOf(version) === channel &&
				compareVersions(version, current) > 0 &&
				compareVersions(version, target) <= 0,
		)
		.sort((a, b) => compareVersions(b.version, a.version));
	for (const { r, version } of picked) {
		const items: string[] = [];
		for (const item of changeItems(r.body)) {
			if (seen.has(item)) continue;
			seen.add(item);
			items.push(item);
		}
		if (items.length) out.push({ version, items });
	}
	return out;
}

/**
 * What the installed version `current` brought: all since `previous`, the version it replaced. Without
 * one of the same channel before it (a new installation, a downgrade), only its own release counts.
 */
export function installedNotes(
	releases: Release[],
	current: string,
	previous: string | undefined,
): ReleaseNotes {
	const updated =
		previous &&
		channelOf(previous) === channelOf(current) &&
		compareVersions(previous, current) < 0;
	return {
		page: releasePage(current),
		changes: updated
			? changesSince(releases, previous, current)
			: releases
					.filter((r) => !r.draft && r.tag_name === `v${current}`)
					.map((r) => ({ version: current, items: changeItems(r.body) }))
					.filter((c) => c.items.length),
	};
}

/** The versions kept in desktop.json: the one that ran last, and the one it replaced. */
export interface Versions {
	version?: string;
	previous?: string;
}

/** `saved` once `current` has started: a different version than last time replaced that one. */
export const versionsAfterStart = (saved: Versions, current: string): Versions =>
	saved.version === current ? saved : { version: current, previous: saved.version };
