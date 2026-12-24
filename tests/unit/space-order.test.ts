// The workspaces of several servers in one order: what a server says about its own changes nothing
// about where the others' stand.
import { expect, test } from "bun:test";
import { withFresh } from "../../packages/ui/src/space-order";

const nas = "https://nas.example.org";
const own = (id: string) => ({ id });
const there = (id: string) => ({ id, server: nas });
const ids = (list: { id: string }[]) => list.map((s) => s.id).join(" ");
const mixed = [own("a"), there("x"), own("b"), there("y")];

test("a server's new order goes into the places its workspaces had", () => {
	expect(ids(withFresh(mixed, [there("x"), there("y")], nas))).toBe("a x b y");
	expect(ids(withFresh(mixed, [there("y"), there("x")], nas))).toBe("a y b x");
	expect(ids(withFresh(mixed, [own("b")]))).toBe("x b y");
});

test("a new workspace stands next to its server's others, a new server's come last", () => {
	expect(ids(withFresh(mixed, [there("n"), there("x"), there("y")], nas))).toBe("a n x b y");
	expect(ids(withFresh(mixed, [own("a"), own("b"), own("n")]))).toBe("a x b n y");
	expect(ids(withFresh([own("a")], [there("x"), there("y")], nas))).toBe("a x y");
});

test("an id the app's own server has too is its own", () => {
	const list = withFresh(mixed, [own("a"), own("x"), own("b")]);
	expect(list).toEqual([own("a"), own("x"), own("b"), there("y")]);
});
