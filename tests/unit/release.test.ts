import { expect, test } from "bun:test";
import { appName } from "@orbis/core/release";

test("the name says the stage of the build, also for a stable release", () => {
	expect(appName("0.1.0")).toBe("Orbis (Alpha)");
	expect(appName("0.0.2-nightly.20261030.1")).toBe("Orbis (Nightly)");
	expect(appName("dev")).toBe("Orbis (Dev)");
	expect(appName("")).toBe("Orbis (Dev)");
});
