// The kept versions of an item's text.

import type { TextVersion } from "@orbis/core/api";
import { textDiff, unifiedDiff } from "@orbis/core/diff";
import { originText } from "@orbis/core/origin";
import { OpError, type Ops } from "../ops";
import { minuteText, titleOf } from "./text";

const LISTED = 50;

const versionLabel = (v: TextVersion) =>
	`#${v.n} · ${minuteText(v.ts)} · ${originText(v.origin) || "unknown"}`;

/**
 * The list of versions, one version's text, or a diff between two (from 0 = the empty text; to
 * omitted = the text now).
 */
export function history(
	ops: Ops,
	ref: string,
	opts: { version?: number; from?: number; to?: number } = {},
	touched?: Set<string>,
): string {
	ops.store.flush();
	const item = ops.resolveAny(ref);
	touched?.add(item.id);
	const name = `"${titleOf(item)}" [${item.id}]`;
	const versions = ops.store.versions.of(item.id);
	const pick = (n: number) => {
		const v = versions[n - 1];
		if (!v)
			throw new OpError(
				`${name} has no version ${n}; it has ${versions.length ? `versions 1 to ${versions.length}` : "no versions yet"}.`,
			);
		return v;
	};
	const textOf = (n: number) => (n === 0 ? "" : ops.store.versions.text(pick(n).id)!);

	if (opts.version !== undefined) {
		const v = pick(opts.version);
		return `Version ${versionLabel(v)} · ${v.len} characters of ${name}:\n\n${textOf(v.n)}`;
	}

	if (opts.from !== undefined || opts.to !== undefined) {
		const from = opts.from ?? Math.max(0, (opts.to ?? versions.length) - 1);
		const d = textDiff(textOf(from), opts.to === undefined ? item.body : textOf(opts.to));
		const names = `${from === 0 ? "empty text" : `#${from}`} → ${opts.to === undefined ? "the text now" : `#${opts.to}`}`;
		if (!d.hunks.length) return `${name}: ${names} – no difference.`;
		const u = unifiedDiff(d, { maxLines: 3000 });
		return `${name}: ${names}, +${d.added} −${d.removed} line(s)\n${u.text}${u.total > u.shown ? `\n… ${u.total - u.shown} more line(s) left out; compare closer versions` : ""}`;
	}

	if (!versions.length)
		return `${name} has no versions yet: its text has not changed since versions are kept. Its text now: get ref=${item.id}.`;
	const shown = versions
		.slice(-LISTED)
		.reverse()
		.map((v) => {
			const d = textDiff(textOf(v.n - 1), textOf(v.n));
			return `- ${versionLabel(v)} · ${v.len} characters · +${d.added} −${d.removed} line(s)${v.step ? ` (step ${v.step})` : ""}`;
		});
	return [
		`${versions.length} version(s) of the text of ${name}, newest first${versions.length > LISTED ? ` (the newest ${LISTED})` : ""}:`,
		...shown,
		textOf(versions.length) === item.body
			? `The text now is version ${versions.length}.`
			: `The text now differs from version ${versions.length} (changes moments ago).`,
		"version=N shows a version's text; from=N (and to=M, default the text now) shows a diff. To go back to a version, update the body with it (body_mode replace).",
	].join("\n");
}
