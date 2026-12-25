// The history in the side panel: every change to this one page from the server's activity log, as the
// activity page shows them, with the live ones. A text change can go back to the text before it.

import type { Item } from "@orbis/core/model";
import type { ActivityEvent } from "@orbis/core/protocol";
import { useMemo, useRef, useState } from "react";
import { accountOf, spaceById, spaceCall, useAccounts } from "../accounts";
import { useOnChange, useSyncedRepo } from "../hooks";
import { useT } from "../i18n";
import { groupBySteps, mergeEvents, StepGroup } from "./ActivityFeed";
import { Button } from "./primitives";

/** Rows fetched at a time. */
const PAGE = 50;

/** `failed`: the request that failed, to ask again (from the top, or below an id). */
type Got = {
	key: string;
	events: ActivityEvent[];
	more: boolean;
	busy: boolean;
	failed?: { before?: number };
};

/** The newest rows of the last pages seen: switching back shows them at once. */
const firstPages = new Map<string, ActivityEvent[]>();
const KEEP = 20;

function remember(key: string, list: ActivityEvent[]) {
	firstPages.delete(key);
	firstPages.set(key, list);
	if (firstPages.size > KEEP) firstPages.delete(firstPages.keys().next().value!);
}

const start = (key: string): Got => {
	const cached = firstPages.get(key);
	return { key, events: cached ?? [], more: cached?.length === PAGE, busy: !cached };
};

/** The rows with an answer: a page of older ones goes below, one from the top above. */
function withAnswer(got: Got, list: ActivityEvent[], older: boolean): Pick<Got, "events" | "more"> {
	const full = list.length === PAGE;
	if (older) return { events: [...got.events, ...list], more: full };
	// fetched from the top again (back online): the rows already there stay only when the new ones
	// reach them; otherwise there could be a gap between, so they start over
	const newest = got.events[0]?.id;
	if (full && newest !== undefined && !list.some((e) => e.id === newest))
		return { events: list, more: true };
	const ids = new Set(list.map((e) => e.id));
	const rest = got.events.filter((e) => !ids.has(e.id));
	return { events: [...list, ...rest], more: rest.length ? got.more : full };
}

/** `space`: the workspace on the server. */
export function PageHistory({ item, space }: { item: Item; space: string }) {
	const { t } = useT();
	const r = useSyncedRepo();
	useAccounts();
	// the account on the workspace's server
	const me = accountOf(spaceById(space)?.server)?.user;
	// whose log: another account on this device never sees the rows kept for this one
	const key = `${me?.id}/${space}/${item.id}`;
	const [got, setGot] = useState<Got>(() => start(key));
	// only the latest request counts: an answer for the page before, or an older one, is dropped
	const asked = useRef(0);

	const load = (before?: number) => {
		const n = ++asked.current;
		setGot((g) => ({ ...(g.key === key ? g : start(key)), busy: true, failed: undefined }));
		spaceCall<ActivityEvent[]>(
			space,
			`/api/activity?doc=${encodeURIComponent(item.id)}&limit=${PAGE}${before ? `&before=${before}` : ""}`,
		).then(
			(list) => {
				if (n !== asked.current) return;
				if (!before) remember(key, list);
				setGot((g) => ({ ...withAnswer(g, list, !!before), key, busy: false }));
			},
			() => n === asked.current && setGot((g) => ({ ...g, busy: false, failed: { before } })),
		);
	};
	// again when the page changes, and when back online (going offline changes nothing there)
	useOnChange(`${key} ${r.status.online}`, () => {
		if (r.status.online || got.key !== key || !got.events.length) load();
	});

	// the fetched rows and the live ones that came since, of this page only
	const fetched = got.key === key ? got.events : [];
	const steps = useMemo(
		() => groupBySteps(mergeEvents(fetched, r.events).filter((e) => e.doc === item.id)),
		[fetched, r.events, item.id],
	);

	// why a request failed: offline, or the server did not answer as it should
	const reason = t(r.status.online ? "updates.failed" : "updates.offline");
	const retry = got.failed && (
		<Button
			className="tap-y underline hover:text-fg"
			onClick={() => load(got.failed?.before)}
			variant="plain"
		>
			{t("updates.retry")}
		</Button>
	);

	if (!steps.length)
		return (
			<div className="pt-1 text-sm text-muted-foreground">
				<p role="status">
					{got.busy || got.key !== key
						? t("history.loading")
						: got.failed
							? reason
							: t("updates.noChanges")}
				</p>
				{retry && <div className="mt-2">{retry}</div>}
			</div>
		);

	const oldest = fetched.length ? Math.min(...fetched.map((e) => e.id)) : undefined;
	return (
		<div>
			<ul className="space-y-4">
				{steps.map((step) => (
					// keyed by its oldest entry: a step keeps its row (and an open comparison) when more of it comes in
					<li className="flex gap-2.5 text-[15px]" key={step.at(-1)!.id}>
						<StepGroup events={step} here={item.id} space={space} />
					</li>
				))}
			</ul>
			<div className="mt-4 flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
				<p role="status">
					{got.failed ? `${reason} ${t("updates.partly")}` : got.busy ? t("history.loading") : ""}
				</p>
				{retry}
				{got.more && !got.failed && !got.busy && oldest !== undefined && (
					<Button className="tap-y hover:text-fg" onClick={() => load(oldest)} variant="plain">
						{t("updates.olderChanges")}
					</Button>
				)}
			</div>
		</div>
	);
}
