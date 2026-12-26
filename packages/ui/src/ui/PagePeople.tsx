// The others who have this page open, as small avatars in its head. Nothing when alone.

import { Tip } from "../components/ui/tooltip";
import { usePhone } from "../hooks";
import { useT } from "../i18n";
import { usePeople } from "../peers";
import { PersonAvatar } from "./PersonAvatar";
import { Button, Popover } from "./primitives";

const MOST = 4;
/** On a phone the page's path needs the room. */
const MOST_PHONE = 2;

/** Pointing at them or focusing them shows the names; so does a tap, as touch has no hover. */
export function PagePeople({ id }: { id: string }) {
	const { t } = useT();
	const people = usePeople(id);
	const most = usePhone() ? MOST_PHONE : MOST;
	if (!people.length) return null;
	const more = people.length - most;
	const label = t("page.people", { names: people.map((person) => person.name).join(", ") });
	const names = (
		<>
			<p className="text-xs text-muted-foreground">{t("page.peopleTitle")}</p>
			<ul className="mt-1.5 space-y-1.5">
				{people.map((person) => (
					<li className="flex items-center gap-2 text-sm" key={person.id}>
						<PersonAvatar aria-hidden person={person} /> {person.name}
					</li>
				))}
			</ul>
		</>
	);
	return (
		<Popover
			align="right"
			trigger={(p) => (
				<Tip card={names} label={label} off={p["aria-expanded"]} side="bottom">
					<Button
						{...p}
						aria-label={label}
						className="tap mr-1 flex items-center gap-0.5 rounded-full p-0.5"
						variant="plain"
					>
						{people.slice(0, most).map((person) => (
							<PersonAvatar aria-hidden key={person.id} person={person} size={24} />
						))}
						{more > 0 && (
							<span className="px-0.5 text-xs tabular-nums text-muted-foreground">+{more}</span>
						)}
					</Button>
				</Tip>
			)}
		>
			<div className="px-2.5 py-2">{names}</div>
		</Popover>
	);
}
