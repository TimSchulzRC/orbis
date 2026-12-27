// "Edit type": a dialog laid out like the app's settings, with a page each for the type itself, its
// properties and its capabilities (./type-editor). A property opens a page of its own, with a way
// back to the list.

import type { Item } from "@orbis/core/model";
import { ListChecks, Settings2, Sparkles } from "lucide-react";
import { useState } from "react";
import { useT } from "../i18n";
import { TypeGlyph } from "../ui/item-look";
import { SectionsDialog, SectionTab } from "../ui/SectionsDialog";
import { Capabilities } from "./type-editor/Capabilities";
import { General } from "./type-editor/General";
import { type Left, PropertyList } from "./type-editor/PropertyList";
import { PropertyPage } from "./type-editor/PropertyPage";

export function TypeEditor({ item, onClose }: { item: Item; onClose: () => void }) {
	const { t } = useT();
	const schema = item.schema!;
	const pages = [
		{ id: "general", label: t("type.general"), icon: Settings2 },
		{ id: "props", label: t("type.properties"), icon: ListChecks, count: schema.properties.length },
		{ id: "caps", label: t("caps.title"), icon: Sparkles },
	] as const;
	const [page, setPage] = useState<(typeof pages)[number]["id"]>("general");
	/** The property whose page is open. */
	const [open, setOpen] = useState<string>();
	const [added, setAdded] = useState<string>();
	const [left, setLeft] = useState<Left>();
	// a property that is gone (removed here or on another device) shows the list again
	const prop = page === "props" ? schema.properties.find((p) => p.id === open) : undefined;
	const label = pages.find((p) => p.id === page)!.label;
	const back = () => {
		if (open) setLeft({ id: open, added: open === added });
		setOpen(undefined);
	};
	return (
		<SectionsDialog
			className="h-[min(52rem,90vh)] sm:max-w-5xl"
			label={t("type.edit")}
			lead={<TypeGlyph schema={schema} size={18} />}
			name={schema.name}
			onBack={prop && back}
			onClose={onClose}
			page={page + (prop?.id ?? "")}
			path={prop ? [{ label, onClick: back }, { label: prop.name }] : [{ label }]}
			tabs={
				<div className="flex gap-0.5 px-2 pb-2 md:flex-col">
					{pages.map(({ id, ...tab }) => (
						<SectionTab
							{...tab}
							current={page === id}
							key={id}
							onClick={() => {
								setPage(id);
								setOpen(undefined);
								setLeft(undefined);
							}}
						/>
					))}
				</div>
			}
		>
			{page === "general" && <General item={item} />}
			{page === "caps" && <Capabilities item={item} />}
			{page === "props" &&
				(prop ? (
					<PropertyPage item={item} key={prop.id} prop={prop} />
				) : (
					<PropertyList
						item={item}
						left={left}
						onAdded={(id) => {
							setAdded(id);
							setOpen(id);
						}}
						onOpen={setOpen}
					/>
				))}
		</SectionsDialog>
	);
}
