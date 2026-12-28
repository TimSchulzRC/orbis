// The native modules the iPhone app's own logic (apps/mobile/src/lib) uses, on Bun: a real SQLite,
// a keychain and settings in memory, and alerts answered by the test. Neither the modules nor their
// types may be needed: the app's packages are not installed where the other tests run (CI).
import { Database } from "bun:sqlite";
import { mock } from "bun:test";
import { rm } from "node:fs/promises";
import { join } from "node:path";

const app = join(import.meta.dir, "../../apps/mobile");

type Params = (string | number | null | Uint8Array)[];
const flat = (p: unknown[]) => (Array.isArray(p[0]) ? p[0] : p) as Params;

/** The part of expo-sqlite the storage uses. */
function openDatabase(path: string) {
	const db = new Database(path);
	return {
		execAsync: async (sql: string) => void db.exec(sql),
		getAllAsync: async (sql: string, ...p: unknown[]) => db.query(sql).all(...flat(p)),
		getFirstAsync: async (sql: string, ...p: unknown[]) => db.query(sql).get(...flat(p)),
		getFirstSync: (sql: string, ...p: unknown[]) => db.query(sql).get(...flat(p)),
		runAsync: async (sql: string, ...p: unknown[]) => db.query(sql).run(...flat(p)),
		prepareAsync: async (sql: string) => ({
			executeAsync: async (...p: unknown[]) => db.query(sql).run(...flat(p)),
			finalizeAsync: async () => undefined,
		}),
		closeAsync: async () => db.close(),
	};
}

interface Button {
	style?: string;
	onPress?(): void;
}
/** What the app asked, and which button (its style) the test presses. */
export const alerts = { asked: [] as (string | undefined)[], press: "cancel" };

function store() {
	const values = new Map<string, string>();
	return {
		getItem: (k: string) => values.get(k) ?? null,
		getItemSync: (k: string) => values.get(k) ?? null,
		setItem: (k: string, v: string) => void values.set(k, v),
		setItemSync: (k: string, v: string) => void values.set(k, v),
		removeItemSync: (k: string) => void values.delete(k),
		deleteItemAsync: async (k: string) => void values.delete(k),
	};
}

const modules = (dir: string): Record<string, object> => ({
	"expo-sqlite": {
		openDatabaseAsync: async (name: string) => openDatabase(join(dir, name)),
		deleteDatabaseAsync: (name: string) =>
			rm(join(dir, name)).catch(() => {
				throw new Error(`Database '${name}' not found`);
			}),
	},
	"expo-sqlite/kv-store": { default: store() },
	"expo-secure-store": store(),
	// no file was ever opened
	"expo-file-system": {
		Directory: class {
			exists = false;
		},
		File: class {},
		Paths: {},
	},
	"expo-localization": { getLocales: () => [{ languageCode: "en" }] },
	"react-native": {
		Alert: {
			alert(_title: string, body?: string, buttons: Button[] = []) {
				alerts.asked.push(body);
				buttons.find((b) => b.style === alerts.press)?.onPress?.();
			},
		},
		AppState: { addEventListener: () => ({ remove: () => undefined }) },
	},
});

/** A module of the app (src/lib/…); its databases lie in `dir`. */
export async function mobileModule<T>(file: string, dir: string): Promise<T> {
	for (const [name, exports] of Object.entries(modules(dir))) {
		let path = name;
		try {
			path = require.resolve(name, { paths: [app] });
		} catch {
			// not installed
		}
		void mock.module(path, () => exports);
	}
	return (await import(join(app, "src/lib", file))) as T;
}
