import type { ReleaseNotes } from "@orbis/core/release";
import { useT } from "../i18n";

/** What releases change, one list per release, newest first; long lists scroll. */
export function ReleaseNotesList({
	notes,
	className,
}: {
	notes: ReleaseNotes;
	className?: string;
}) {
	const { t } = useT();
	return (
		<div className={className}>
			<div className="max-h-[min(420px,60vh)] space-y-2.5 overflow-y-auto">
				{notes.changes.map((c) => (
					<div key={c.version}>
						<p className="text-xs text-muted-foreground">
							{t("app.newIn", { version: c.version })}
						</p>
						<ul className="mt-1 list-disc space-y-0.5 pl-4.5 leading-snug">
							{c.items.map((item) => (
								<li key={item}>{item}</li>
							))}
						</ul>
					</div>
				))}
			</div>
			{notes.page && (
				<a
					className="mt-2.5 inline-block text-xs text-link hover:underline"
					href={notes.page}
					rel="noreferrer"
					target="_blank"
				>
					{t("app.releaseNotes")}
				</a>
			)}
		</div>
	);
}
