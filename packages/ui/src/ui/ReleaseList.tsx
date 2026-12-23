import type { ReleaseChanges } from "@orbis/core/release";
import { useT } from "../i18n";

/** What releases change, one list per release. */
export function ReleaseList({ changes }: { changes: ReleaseChanges[] }) {
	const { t } = useT();
	return changes.map((c) => (
		<div key={c.version}>
			<p className="text-xs text-muted-foreground">{t("app.newIn", { version: c.version })}</p>
			<ul className="mt-1 list-disc space-y-0.5 pl-4.5 leading-snug">
				{c.items.map((item) => (
					<li key={item}>{item}</li>
				))}
			</ul>
		</div>
	));
}
