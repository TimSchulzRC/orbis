import { useState } from "react";
import { type Space, useAccounts } from "../accounts";

/** `only`: the choice as far as it is shown; with none of it shown (or one workspace) there is none. */
export function narrow(shown: Space[], ids: string[] | null) {
	const chosen = shown.filter((s) => ids?.includes(s.id));
	if (shown.length < 2 || !chosen.length) return { spaces: shown, only: null };
	return { spaces: chosen, only: chosen.map((s) => s.id) };
}

/** A page's own choice among the workspaces the sidebar shows, made with the SpaceFilter. */
export function useSpaceChoice() {
	const { shown } = useAccounts();
	const [picked, setOnly] = useState<string[] | null>(null);
	return { ...narrow(shown, picked), setOnly };
}

/** The name of a workspace, only with several shown: else it says nothing. */
export function useSpaceName() {
	const { shown } = useAccounts();
	return (id: string) => (shown.length > 1 ? shown.find((s) => s.id === id)?.name : undefined);
}
