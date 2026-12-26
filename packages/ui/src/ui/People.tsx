// People as values: how they read, and the menu that chooses them.

import type { KnownPerson } from "@orbis/core/graph";
import type { InboxReason } from "@orbis/core/inbox";
import type { Item, PropDef } from "@orbis/core/model";
import { plainText } from "@orbis/core/search";
import { Bot, X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useIndex } from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { repo } from "../repo";
import { agentLabel } from "./actor";
import { PersonAvatar } from "./PersonAvatar";
import { Button, EmptyValueButton, MenuItem, Popover } from "./primitives";

/** Mark and name. Somebody who left the workspace is dimmed. */
export function PersonName({ person, size = 18 }: { person: KnownPerson; size?: number }) {
	const { t } = useT();
	return (
		<span
			className={cn("inline-flex min-w-0 items-center gap-1.5", person.left && "opacity-60")}
			title={person.left ? `${person.name} (${t("person.former")})` : undefined}
		>
			<PersonAvatar aria-hidden person={person} size={size} />
			<span className="truncate">{person.name}</span>
			{person.left && <span className="sr-only">({t("person.former")})</span>}
		</span>
	);
}

/** Why an entry is in one's inbox: who put it there, and what they said. */
export function InboxWhy({ reason }: { reason: InboxReason }) {
	const { t } = useT();
	const { why, person, agent, comment } = reason;
	const name = agent === undefined ? (person?.name ?? "") : agentLabel(agent, t);
	return (
		<span className="inline-flex min-w-0 items-center gap-1.5">
			{agent !== undefined ? (
				<Bot aria-hidden className="shrink-0" size={14} />
			) : (
				person && <PersonAvatar aria-hidden person={person} size={16} />
			)}
			<span className="truncate">
				{t(`inbox.${why}`, { name })}
				{comment && `: ${plainText(comment.text)}`}
			</span>
		</span>
	);
}

export function PeopleNames({ people }: { people: KnownPerson[] }) {
	return (
		<span className="flex min-w-0 flex-wrap gap-x-2.5 gap-y-1">
			{people.map((p) => (
				<PersonName key={p.id} person={p} />
			))}
		</span>
	);
}

/** The members to choose from, oneself first. Several stay checked, one closes the menu. */
export function PeopleMenu({
	item,
	prop,
	trigger,
}: {
	item: Item;
	prop: PropDef;
	trigger: ComponentProps<typeof Popover>["trigger"];
}) {
	const { t } = useT();
	const ix = useIndex();
	const chosen = ix.peopleIn(item.props[prop.id]);
	const members = ix.members();
	const mine = members.filter((p) => p.id === ix.me);
	const others = members.filter((p) => p.id !== ix.me);
	const set = (ids: string[]) => repo.setProp(item.id, prop.id, ids.length ? ids : null);
	const row = (p: KnownPerson, close: () => void) => {
		const on = chosen.some((x) => x.id === p.id);
		const rest = prop.multiple ? chosen.filter((x) => x.id !== p.id).map((x) => x.id) : [];
		return (
			<MenuItem
				active={on}
				icon={<PersonAvatar aria-hidden person={p} size={18} />}
				key={p.id}
				onClick={() => {
					if (!prop.multiple) close();
					set(on && prop.multiple ? rest : [...rest, p.id]);
				}}
			>
				{p.name}
			</MenuItem>
		);
	};
	return (
		<Popover trigger={trigger}>
			{(close) => (
				<>
					<p className="px-2.5 pb-1 pt-1.5 text-xs text-muted-foreground">{prop.name}</p>
					{/* somebody who left can be taken out, not chosen */}
					{[...mine, ...others, ...chosen.filter((p) => p.left)].map((p) => row(p, close))}
					{!members.length && (
						<p className="max-w-64 px-2.5 py-1.5 text-sm text-muted-foreground">
							{t("person.none")}
						</p>
					)}
					{chosen.length > 0 && (
						<>
							<div className="my-1 border-t border-line" />
							<MenuItem
								icon={<X size={13} />}
								onClick={() => {
									close();
									set([]);
								}}
							>
								{t("props.removeValue")}
							</MenuItem>
						</>
					)}
				</>
			)}
		</Popover>
	);
}

/** Who a property names; a click opens the menu. `badge`: as a chip that says the property's name. */
export function PersonField({ item, prop, badge }: { item: Item; prop: PropDef; badge?: boolean }) {
	const { t } = useT();
	const people = useIndex().peopleIn(item.props[prop.id]);
	const label = t("props.set", { name: prop.name });
	const names: ReactNode = <PeopleNames people={people} />;
	return (
		<PeopleMenu
			item={item}
			prop={prop}
			trigger={(p) =>
				people.length ? (
					<Button
						{...p}
						aria-label={`${label} (${people.map((x) => x.name).join(", ")})`}
						className={cn(
							"tap-y inline-flex min-w-0 max-w-full text-left",
							badge
								? "items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-xs hover:bg-hover"
								: "text-sm",
						)}
						title={badge ? prop.description || prop.name : undefined}
						variant="plain"
					>
						{badge && <span className="text-muted-foreground">{prop.name}</span>}
						{names}
					</Button>
				) : (
					<EmptyValueButton {...p} aria-label={label} />
				)
			}
		/>
	);
}
