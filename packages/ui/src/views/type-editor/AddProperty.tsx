import {
	type Item,
	PROP_KINDS,
	type PropDef,
	type PropKind,
	shortId,
	titleKey,
	upsertProp,
} from "@orbis/core/model";
import { defaultStatusOptions, kindPatch, statusProp } from "@orbis/core/traits";
import { Plus } from "lucide-react";
import { useState } from "react";
import { Input } from "../../components/ui/input";
import { NativeSelect } from "../../components/ui/native-select";
import { useIndex } from "../../hooks";
import { useT } from "../../i18n";
import { TypeGlyph } from "../../ui/item-look";
import { Button, Popover } from "../../ui/primitives";
import { kindLabel, useTypeChange } from "./parts";

export function AddProperty({
	item,
	onAdded,
	align = "right",
}: {
	item: Item;
	onAdded: (id: string) => void;
	align?: "right" | "center";
}) {
	const change = useTypeChange(item.id);
	const { t } = useT();
	const ix = useIndex();
	const [open, setOpen] = useState(false);
	const [typed, setTyped] = useState("");
	const name = typed.trim();
	const [kind, setKind] = useState<PropKind>("text");
	const hasStatus = !!statusProp(item.schema);
	// Same name on another type: offer to copy its settings (the types stay independent).
	const twins = [...ix.types.values()]
		.filter((type) => name && type.id !== item.id)
		.flatMap((type) =>
			type.schema.properties
				.filter((p) => p.name.toLowerCase() === titleKey(name))
				.map((prop) => ({ type, prop })),
		);
	const add = (copy?: PropDef) => {
		if (!name) return;
		const id = shortId("p");
		// copied options keep their ids: queries by option name and conversions then work the same
		const {
			id: _id,
			sort: _sort,
			...settings
		}: Partial<PropDef> = copy ?? {
			kind,
			options: kind === "select" ? [] : undefined,
			inverseName: kind === "relation" ? t("type.inverseOf", { name }) : undefined,
		};
		change((d) => {
			upsertProp(d, id, { ...settings, name });
			if (settings.kind !== "status") return;
			// a type has one status: a copied one becomes a select
			const status = hasStatus ? "select" : "status";
			upsertProp(d, id, kindPatch(settings, status, defaultStatusOptions(t)));
		});
		onAdded(id);
		setOpen(false);
		setTyped("");
	};
	return (
		<Popover
			align={align === "center" ? "left" : "right"}
			onOpenChange={setOpen}
			open={open}
			trigger={(p) => (
				// narrow: the plus alone, the label stays for screen readers
				<Button aria-label={t("type.addProp")} variant="outline" {...p}>
					<Plus size={14} />{" "}
					<span className={align === "right" ? "max-sm:hidden" : undefined}>
						{t("type.addProp")}
					</span>
				</Button>
			)}
		>
			<div className="w-72 space-y-2 p-2">
				<Input
					autoFocus
					onChange={(e) => setTyped(e.target.value)}
					onKeyDown={(e) => e.key === "Enter" && !twins.length && add()}
					placeholder={t("props.name")}
					value={typed}
					variant="sm"
				/>
				{twins.length > 0 && (
					<div className="rounded-lg bg-surface-2 p-2 text-xs">
						<p className="mb-1 text-muted-foreground">{t("type.twins")}</p>
						{twins.map(({ type, prop }) => (
							<Button
								className="flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left hover:bg-hover"
								key={type.id + prop.id}
								onClick={() => add(prop)}
								variant="plain"
							>
								<TypeGlyph schema={type.schema} size={12} /> {type.schema.name} › {prop.name}{" "}
								<span className="ml-auto text-muted-foreground">{kindLabel(prop, t)}</span>
							</Button>
						))}
					</div>
				)}
				<NativeSelect
					aria-label={t("props.kind")}
					className="w-full rounded-md border border-line bg-bg px-1.5 py-1 text-sm"
					full
					onChange={(e) => setKind(e.target.value as PropKind)}
					value={kind}
				>
					{PROP_KINDS.filter((k) => k !== "status" || !hasStatus).map((k) => (
						<option key={k} value={k}>
							{t(`kind.prop.${k}`)}
						</option>
					))}
				</NativeSelect>
				<Button className="w-full" disabled={!name} onClick={() => add()} variant="primary">
					{twins.length ? t("type.addNew") : t("props.add")}
				</Button>
			</div>
		</Popover>
	);
}
