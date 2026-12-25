// The properties of an item as its page shows them, for the tests about them.

import { useRepo } from "../../packages/ui/src/hooks";
import { PropertyBlock } from "../../packages/ui/src/ui/Properties";

export function Properties({ id }: { id: string }) {
	const repo = useRepo();
	const item = repo.get(id)!;
	return <PropertyBlock item={item} schema={repo.index().schemaOf(item)} />;
}

/** The names of the rows, top to bottom. */
export const propertyNames = () => [
	...document.querySelectorAll(".group\\/props .grid > div.truncate"),
];
