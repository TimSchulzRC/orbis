// What an entry's menus offer for the inbox, as the web app's page menu does: put an open entry
// there, or check off one kept there.

import type { Index } from "@orbis/core/graph";
import type { Item } from "@orbis/core/model";
import { isInInbox } from "@orbis/core/placement";
import { isDone } from "@orbis/core/traits";

/** true: "Put in the inbox"; false: "Done in the inbox"; null: neither, for a done entry. */
export function inboxMove(item: Item, ix: Index): boolean | null {
	if (item.deleted || isDone(item, ix.schemaOf(item))) return null;
	return !isInInbox(item, ix);
}
