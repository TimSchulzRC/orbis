// electron-builder's afterSign on a Mac: signs the app again with Orbis's own certificate
// (ORBIS_MAC_CERT: a self-signed one, base64 of its .p12, in the repository's secrets; its
// password in ORBIS_MAC_CERT_PASSWORD), instead of ad hoc.
//
// Why: macOS keeps a permission like Accessibility (dictation reads its key and pastes with it)
// for the app's designated requirement. Ad hoc that is the hash of this very build, so every
// update lost the permission; with a certificate it is "this identifier, signed by this
// certificate", the same for every build. Gatekeeper treats the app as before (no Developer ID).
// Without the secret (a fork's pull request, a build on your own Mac) the app stays ad hoc.

const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { existsSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8" });

/** The certificate in a keychain of its own, once per build (x64 and arm64 share it). */
let identity = null;
function setUp() {
	if (identity) return identity;
	const dir = mkdtempSync(join(tmpdir(), "orbis-sign-"));
	const keychain = join(dir, "orbis.keychain-db");
	const p12 = join(dir, "orbis.p12");
	writeFileSync(p12, Buffer.from(process.env.ORBIS_MAC_CERT, "base64"));
	const secret = randomUUID();
	run("security", ["create-keychain", "-p", secret, keychain]);
	run("security", ["set-keychain-settings", keychain]);
	run("security", ["unlock-keychain", "-p", secret, keychain]);
	run("security", [
		"import",
		p12,
		"-k",
		keychain,
		"-P",
		process.env.ORBIS_MAC_CERT_PASSWORD ?? "",
		"-T",
		"/usr/bin/codesign",
	]);
	rmSync(p12);
	// codesign may use the key without asking
	run("security", [
		"set-key-partition-list",
		"-S",
		"apple-tool:,apple:,codesign:",
		"-s",
		"-k",
		secret,
		keychain,
	]);
	// on a GitHub runner codesign finds the identity only in the search list (on a Mac with
	// macOS 27, --keychain alone was enough): ours joins it for this build
	const before = run("security", ["list-keychains", "-d", "user"])
		.split("\n")
		.map((l) => l.trim().replace(/^"|"$/g, ""))
		.filter(Boolean);
	run("security", ["list-keychains", "-d", "user", "-s", keychain, ...before]);
	process.on("exit", () => {
		try {
			execFileSync("security", ["list-keychains", "-d", "user", "-s", ...before]);
			execFileSync("security", ["delete-keychain", keychain]);
		} catch {
			// a CI machine goes away anyway
		}
		rmSync(dir, { recursive: true, force: true });
	});
	const hash = /SHA-1 hash: ([0-9A-F]{40})/.exec(
		run("security", ["find-certificate", "-a", "-Z", keychain]),
	)?.[1];
	if (!hash) throw new Error("ORBIS_MAC_CERT holds no certificate");
	identity = { keychain, hash };
	return identity;
}

exports.default = function signMac(context) {
	if (context.electronPlatformName !== "darwin") return;
	if (!process.env.ORBIS_MAC_CERT) {
		console.log("  • ORBIS_MAC_CERT is not set: the app stays signed ad hoc");
		return;
	}
	const app = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
	const { keychain, hash } = setUp();
	const sign = (path, ...more) =>
		run("codesign", ["--force", "--sign", hash, "--keychain", keychain, ...more, path]);
	// the programs among the resources first (codesign --deep does not reach them), each with a
	// fixed identifier (ad hoc it held the build's hash); then the app with everything nested in it
	for (const [program, id] of [
		["server/orbis-server", "app.orbis.desktop.server"],
		["native/orbis-meeting", "app.orbis.desktop.meeting"],
	]) {
		const path = join(app, "Contents/Resources", program);
		if (existsSync(path)) sign(path, "--identifier", id, "--preserve-metadata=entitlements");
	}
	sign(app, "--deep", "--preserve-metadata=identifier,entitlements");
	run("codesign", ["--verify", "--deep", "--strict", app]);
	const requirement = execFileSync("codesign", ["-d", "-r-", app], {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	});
	console.log(`  • signed with Orbis's certificate: ${requirement.trim()}`);
};
