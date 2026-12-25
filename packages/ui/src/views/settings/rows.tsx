// The rows of a list in the settings: the accounts, the workspaces.
import { ChevronRight, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../ui/primitives";

/** Opens a page of its own; `children` say more about it at the right. */
export function PageRow({
	name,
	onClick,
	children,
}: {
	name: string;
	onClick: () => void;
	children?: ReactNode;
}) {
	return (
		<Button
			className="tap-row flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-hover"
			onClick={onClick}
			variant="plain"
		>
			<span className="min-w-0 flex-1 truncate font-medium">{name}</span>
			{children}
			<ChevronRight className="shrink-0 text-faint" size={15} />
		</Button>
	);
}

/** The last row, which adds one. */
export function AddRow({ label, onClick }: { label: string; onClick: () => void }) {
	return (
		<Button
			className="tap-row flex w-full items-center gap-3 px-4 py-3 text-left text-sm text-muted-foreground hover:bg-hover hover:text-fg"
			onClick={onClick}
			variant="plain"
		>
			<Plus size={15} /> {label}
		</Button>
	);
}
