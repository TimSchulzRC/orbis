import type { ItemInit } from "@orbis/core/model";
import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Input } from "../components/ui/input";
import { useIndex } from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { repo } from "../repo";
import { Button, IconButton } from "./primitives";

/** "+ Task": asks for a title first, nothing is created without one. */
export function NewRowButton({
	init,
	compact,
	card,
	typing: startTyping = false,
}: {
	init: ItemInit;
	compact?: boolean;
	/** At the foot of a board column: as wide as the cards. */
	card?: boolean;
	/** Asks for the title right away. */
	typing?: boolean;
}) {
	const { t } = useT();
	const ix = useIndex();
	const name = ix.typeName(init.type) ?? t("kind.note");
	const label = t("view.new", { name });
	const [typing, setTyping] = useState(startTyping);
	const [title, setTitle] = useState("");
	const ref = useRef<HTMLInputElement>(null);
	useEffect(() => void (typing && ref.current?.focus()), [typing]);
	const create = () => {
		const trimmed = title.trim();
		if (trimmed) repo.create({ ...init, title: trimmed });
		setTitle("");
		return !!trimmed;
	};
	if (typing)
		return (
			<Input
				aria-label={label}
				className={compact ? "w-48" : card ? "w-full" : "ml-2 mt-1 w-72"}
				onBlur={() => {
					create();
					setTyping(false);
				}}
				onChange={(e) => setTitle(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Enter") create(); // and the next one
					if (e.key === "Escape") {
						setTitle("");
						setTyping(false);
					}
				}}
				placeholder={t("table.newTitle")}
				ref={ref}
				value={title}
				variant="sm"
			/>
		);
	return compact ? (
		<IconButton icon={Plus} iconSize={15} label={label} onClick={() => setTyping(true)} size="xs" />
	) : (
		<Button
			aria-label={label}
			className={cn(
				"tap-y flex items-center gap-1.5 px-2 py-1.5 text-sm text-muted-foreground hover:text-fg",
				card && "w-full rounded-lg hover:bg-hover",
			)}
			onClick={() => setTyping(true)}
			variant="plain"
		>
			<Plus size={14} /> {t("table.addIn", { name })}
		</Button>
	);
}
