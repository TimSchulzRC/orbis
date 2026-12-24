import { useRepo } from "../hooks";
import { useT } from "../i18n";
import { NOTE_ICON } from "./icons";
import { TypeGlyph } from "./item-look";
import { MenuItem } from "./primitives";

/** The entries of a menu that asks what to add: a note (without a type, null) or one of the types. */
export function TypeChoice({ onPick }: { onPick: (type: string | null) => void }) {
	const { t } = useT();
	const ix = useRepo().index();
	return (
		<>
			<MenuItem
				icon={<NOTE_ICON size={14} style={{ color: "var(--t-note)" }} />}
				onClick={() => onPick(null)}
			>
				{t("kind.note")}
			</MenuItem>
			{ix.typesByName().map((x) => (
				<MenuItem
					icon={<TypeGlyph schema={x.schema} size={14} />}
					key={x.id}
					onClick={() => onPick(x.id)}
				>
					{x.schema.name}
				</MenuItem>
			))}
		</>
	);
}
