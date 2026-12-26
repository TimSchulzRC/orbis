// A place in a text that moves along with what is written before it (a relative position of Yjs), as
// text to send and store.

import * as Y from "yjs";
import { fromB64, toB64 } from "./protocol";

/** `stays`: at the end of the character before it, so what is typed there comes after the place. */
export const placeIn = (text: Y.Text, at: number, stays = false): string =>
	toB64(Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, at, stays ? -1 : 0)));

/** Undefined while the text here lacks what the place refers to, and for one of another text. */
export function findPlace(text: Y.Text, place: string): number | undefined {
	try {
		const found = Y.createAbsolutePositionFromRelativePosition(
			Y.decodeRelativePosition(fromB64(place)),
			text.doc!,
		);
		return found?.type === text ? found.index : undefined;
	} catch {
		return; // not a position
	}
}
