// Dates with a time through the agent operations.
import { afterAll, beforeEach, expect, test } from "bun:test";
import type { Ops } from "@orbis/server/ops";
import { create } from "@orbis/server/ops/items";
import { removeTempDirs } from "../support/helpers";
import { setupStore } from "../support/store";

afterAll(removeTempDirs);

let ops: Ops;
const A = "agent:test";
// set up in German: the due property is "Fällig"
beforeEach(() => ({ ops } = setupStore("orbis-dates-")));

test("a date property keeps its time", () => {
	const x = create(
		ops,
		{ title: "Call", type: "Task", properties: { Fällig: "2026-10-30T09:00:00.000+02:00" } },
		A,
	);
	const due = Object.values(x.props).find(
		(v) => typeof v === "string" && v.startsWith("2026-10-30"),
	);
	expect(due).toBe("2026-10-30T09:00");
	expect(ops.line(x)).toContain("due 2026-10-30");
});
