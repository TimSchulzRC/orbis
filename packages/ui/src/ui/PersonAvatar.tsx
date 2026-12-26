// A person as a small round mark: their initials in a colour of their own.

import { COLORS } from "@orbis/core/palette";
import { UserRound } from "lucide-react";
import type { ComponentProps } from "react";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { pal } from "./item-look";

// not the two greys, which are left to people without a name, and not red, which warns and deletes
const PERSON_COLORS = COLORS.filter((color) => !["slate", "gray", "red"].includes(color));

/** A person's palette colour, from the account id alone: the same on every device, without asking anyone. */
export function personColor(id: string): (typeof COLORS)[number] {
	let hash = 0;
	for (const char of id) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
	return PERSON_COLORS[hash % PERSON_COLORS.length]!;
}

/** "Mia Bergmann" → "MB", "Mia" → "M". */
export function initials(name: string): string {
	const words = name.trim().split(/\s+/);
	const ends = words.length > 1 ? [words[0]!, words.at(-1)!] : words;
	return ends.map((word) => [...word][0]?.toUpperCase() ?? "").join("");
}

/**
 * Without a name it stands for somebody who left the workspace. Give it `aria-hidden` where the name
 * is written next to it. Forwards span props, so it works as a tooltip's trigger.
 */
export function PersonAvatar({
	person,
	size = 20,
	className,
	style,
	...rest
}: { person: { id: string; name?: string }; size?: number } & Omit<
	ComponentProps<"span">,
	"children"
>) {
	const { t } = useT();
	const name = person.name?.trim();
	const color = pal(personColor(person.id));
	return (
		<span
			aria-label={name || t("person.former")}
			role="img"
			{...rest}
			className={cn(
				"inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold leading-none",
				!name && "bg-surface-2 text-muted-foreground",
				className,
			)}
			style={{
				width: size,
				height: size,
				fontSize: Math.round(size * 0.42),
				...(name && {
					color: `color-mix(in srgb, ${color} 62%, var(--text))`,
					background: `color-mix(in srgb, ${color} 22%, var(--card))`,
				}),
				...style,
			}}
		>
			{name ? initials(name) : <UserRound aria-hidden size={Math.round(size * 0.62)} />}
		</span>
	);
}
