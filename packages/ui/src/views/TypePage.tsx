// A type is a note with a schema; changing it is editing, not programming.

import type { Item } from "@orbis/core/model";
import { useDocumentTitle, useIndex } from "../hooks";
import { useT } from "../i18n";
import { TypeGlyph } from "../ui/item-look";
import { PagePeople } from "../ui/PagePeople";
import { PagePlaceholder } from "../ui/primitives";
import { TypeMenu } from "../ui/TypeMenu";
import { TypeList } from "./Lists";

export function TypePage({ item }: { item: Item }) {
	const { t } = useT();
	const ix = useIndex();
	const plural = ix.typePlural(item.id);
	useDocumentTitle(plural);
	if (item.deleted)
		return <PagePlaceholder>{t("type.isDeleted", { name: item.schema!.name })}</PagePlaceholder>;
	return (
		<div className="page-wide">
			<div className="mb-4 flex items-center gap-3">
				<TypeGlyph schema={item.schema} size={22} />
				<div className="flex min-w-0 flex-1 items-baseline gap-2.5">
					<h1 className="page-title truncate">{plural}</h1>
					<span className="text-[15px] tabular-nums text-muted-foreground">
						{ix.itemsOfType(item.id).length}
					</span>
				</div>
				<PagePeople id={item.id} />
				<TypeMenu id={item.id} />
			</div>
			<TypeList type={item} />
		</div>
	);
}
