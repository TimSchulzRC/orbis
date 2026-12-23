// The app's name with the stage of its build, like T3 Code: a stable release still says "(Alpha)"
// while Orbis is one. The version comes from the server (/api/info, ORBIS_BUILD_VERSION).

/**
 * The stage every stable release carries in its name. Changed by hand when Orbis leaves it;
 * .github/scripts/resolve-release.sh puts the same word into the title of the GitHub release.
 */
export const STABLE_STAGE = "Alpha";

/** "Dev" for a dev build, "Nightly" for 0.0.2-nightly.20261030.1, STABLE_STAGE for 0.0.2. */
export function appStage(version: string): string {
	if (!version || version === "dev") return "Dev";
	if (version.includes("-nightly.")) return "Nightly";
	return STABLE_STAGE;
}

/** "Orbis (Alpha)" */
export const appName = (version: string) => `Orbis (${appStage(version)})`;

/** The release page of a version on GitHub; a dev build has none. */
export const releasePage = (version: string): string | undefined =>
	appStage(version) === "Dev"
		? undefined
		: `https://github.com/TimSchulzRC/orbis/releases/tag/v${version}`;

/** What a release changes, by its notes on GitHub: one point per pull request. */
export interface ReleaseChanges {
	version: string;
	items: string[];
}

/** What one or more releases change, newest first, and the release page of the newest. */
export interface ReleaseNotes {
	page?: string;
	changes: ReleaseChanges[];
}
