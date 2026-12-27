// Values as a document holds them. Devices write them, so a value can be anything: a reader returns
// it if it is what the model says, else undefined. No reader throws, and what it returns fits JSON.

import * as Y from "yjs";

export type Reader<T> = (v: unknown) => T | undefined;

export const text: Reader<string> = (v) => (typeof v === "string" ? v : undefined);
export const flag: Reader<boolean> = (v) => (typeof v === "boolean" ? v : undefined);
export const number: Reader<number> = (v) =>
	typeof v === "number" && Number.isFinite(v) ? v : undefined;

/** The years 68 to 3871: a Date far outside them throws when it is written out. */
const MAX_TIME = 6e13;
/** A moment in milliseconds. */
export const time: Reader<number> = (v) => {
	const ms = number(v);
	return ms !== undefined && Math.abs(ms) < MAX_TIME ? ms : undefined;
};

/** What a map or a plain object holds. */
function entries(v: unknown): [string, unknown][] | undefined {
	if (v instanceof Y.Map) return [...v.entries()];
	const plain = !!v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;
	return plain ? Object.entries(v) : undefined;
}

/** Each entry through its reader; those it does not read are left out. */
function readEntries(v: unknown, read: (key: string, v: unknown) => unknown) {
	const got = entries(v)?.map(([k, x]) => [k, read(k, x)] as const);
	return got && Object.fromEntries(got.filter(([, x]) => x !== undefined));
}

export const record =
	<T>(read: Reader<T>): Reader<Record<string, T>> =>
	(v) =>
		readEntries(v, (_, x) => read(x)) as Record<string, T> | undefined;

export const list =
	<T>(read: Reader<T>): Reader<T[]> =>
	(v) => {
		const items: unknown = v instanceof Y.Array ? v.toArray() : v;
		if (!Array.isArray(items)) return;
		return items.map((x) => read(x)).filter((x) => x !== undefined);
	};

/** How deep `json` follows a value: far deeper than the app writes any. */
const MAX_DEPTH = 100;

/** Whatever it is, as far as JSON can hold it. */
export function json(v: unknown, depth = 0): unknown {
	if (v === null || typeof v === "string" || typeof v === "boolean") return v;
	if (typeof v === "number") return number(v);
	if (depth > MAX_DEPTH) return undefined;
	const inside = (x: unknown) => json(x, depth + 1);
	return list(inside)(v) ?? record(inside)(v);
}

/** An object of the model. Fields this version does not know stay, so writing it back loses none. */
export const shape =
	<T>(fields: { [K in keyof Required<T>]: Reader<T[K]> }): Reader<Partial<T>> =>
	(v) =>
		readEntries(v, (k, x) => (Object.hasOwn(fields, k) ? fields[k as keyof T] : json)(x)) as
			| Partial<T>
			| undefined;

/** Only with these fields, else nothing. */
export const needs =
	<T, K extends keyof T>(read: Reader<T>, ...keys: K[]): Reader<T & Required<Pick<T, K>>> =>
	(v) => {
		const got = read(v);
		return got && keys.every((k) => got[k] !== undefined)
			? (got as T & Required<Pick<T, K>>)
			: undefined;
	};
