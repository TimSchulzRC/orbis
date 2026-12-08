// A task's "Projekt" is set right on its page: picking a project sorts the task in below it. A
// sub-task gets its project through its task: the field names that task and offers no removal. A
// project's "Tasks" is the other side: adding a task there sorts it in as well.

import { groupItems, runQuery } from "@orbis/core/query";
import { SYS } from "@orbis/core/setup";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { useRepo } from "../../packages/ui/src/hooks";
import { PropertyBlock } from "../../packages/ui/src/ui/Properties";
import { groupSetter } from "../../packages/ui/src/ui/Row";
import { workspace } from "./workspace";

afterEach(() => cleanup());

function Host({ id }: { id: string }) {
	const repo = useRepo();
	const item = repo.get(id)!;
	return <PropertyBlock item={item} schema={repo.index().schemaOf(item)} />;
}

const placesOf = (repo: Awaited<ReturnType<typeof workspace>>, id: string) => {
	const ix = repo.index();
	return { home: ix.home(id), all: ix.parentsOf(id) };
};

test("an empty Projekt waits behind Mehr; a pick sorts the task in, the x takes it out", async () => {
	const repo = await workspace(false);
	repo.create({ title: "Relaunch", type: SYS.project });
	const website = repo.create({ title: "Website", type: SYS.project });
	const task = repo.create({ title: "Favicon tauschen", type: SYS.task });
	await render(<Host id={task} />);
	await page.getByRole("button", { name: "Mehr", exact: true }).click();
	await page.getByRole("button", { name: "Projekt setzen" }).click();
	const dialog = page.getByRole("dialog");
	await expect.element(dialog.getByRole("button", { name: /Relaunch/ })).toBeVisible();
	// only projects: the task itself is no candidate
	await expect.element(dialog.getByRole("button", { name: /Favicon/ })).not.toBeInTheDocument();
	await dialog.getByRole("button", { name: /Website/ }).click();
	await expect.poll(() => placesOf(repo, task)).toEqual({ home: website, all: [website] });
	await expect.element(page.getByRole("link", { name: "Projekt: Projekt Website" })).toBeVisible();
	await page.getByRole("button", { name: "Website aus Projekt entfernen" }).click();
	await expect.poll(() => placesOf(repo, task)).toEqual({ home: undefined, all: [] });
});

test("a project lists its Tasks; a task added there moves below the project", async () => {
	const repo = await workspace(false);
	const relaunch = repo.create({ title: "Relaunch", type: SYS.project });
	repo.create({ title: "Seiten", type: SYS.task, parents: [relaunch] });
	const loose = repo.create({ title: "Favicon tauschen", type: SYS.task });
	await render(<Host id={relaunch} />);
	await expect.element(page.getByRole("link", { name: "Tasks: Task Seiten" })).toBeVisible();
	await page.getByRole("button", { name: "Tasks setzen" }).click();
	const dialog = page.getByRole("dialog");
	// only tasks: the project itself is no candidate
	await expect.element(dialog.getByRole("button", { name: /Relaunch/ })).not.toBeInTheDocument();
	await dialog.getByRole("button", { name: /Favicon/ }).click();
	await expect.poll(() => placesOf(repo, loose)).toEqual({ home: relaunch, all: [relaunch] });
	await expect
		.element(page.getByRole("link", { name: "Tasks: Task Favicon tauschen" }))
		.toBeVisible();
});

test("a sub-task names the task its project comes through and offers no x", async () => {
	const repo = await workspace(false);
	const relaunch = repo.create({ title: "Relaunch", type: SYS.project });
	const pages = repo.create({ title: "Seiten", type: SYS.task, parents: [relaunch] });
	const home = repo.create({ title: "Startseite", type: SYS.task, parents: [pages] });
	await render(<Host id={home} />);
	await expect.element(page.getByRole("link", { name: "Projekt: Projekt Relaunch" })).toBeVisible();
	await expect.element(page.getByText("über Seiten")).toBeVisible();
	await expect
		.element(page.getByRole("button", { name: /aus Projekt entfernen/ }))
		.not.toBeInTheDocument();
});

test("a task also placed in a note of its project names that note and offers no x", async () => {
	const repo = await workspace(false);
	const relaunch = repo.create({ title: "Relaunch", type: SYS.project });
	const notes = repo.create({ title: "Notizen", parents: [relaunch] });
	const task = repo.create({ title: "Anrufen", type: SYS.task, parents: [relaunch, notes] });
	await expect.poll(() => repo.index().home(task)).toBe(relaunch);
	await render(<Host id={task} />);
	await expect.element(page.getByText("über Notizen")).toBeVisible();
	await expect
		.element(page.getByRole("button", { name: /aus Projekt entfernen/ }))
		.not.toBeInTheDocument();
});

test("dragged into another Projekt group, a task moves to that project", async () => {
	const repo = await workspace(false);
	const relaunch = repo.create({ title: "Relaunch", type: SYS.project });
	const website = repo.create({ title: "Website", type: SYS.project });
	repo.create({ title: "Texte", type: SYS.task, parents: [website] });
	const task = repo.create({ title: "Seiten", type: SYS.task, parents: [relaunch] });
	await expect.poll(() => repo.index().home(task)).toBe(relaunch);
	const ix = repo.index();
	const groups = groupItems(runQuery({ where: { type: SYS.task } }, { ix }).items, "Projekt", {
		ix,
	});
	const target = groups.find((g) => g.ref === website)!;
	groupSetter(repo.get(task)!, "Projekt", target, repo)?.();
	await expect.poll(() => placesOf(repo, task)).toEqual({ home: website, all: [website] });
});
