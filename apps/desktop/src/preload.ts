// What the app's pages get from the desktop app: window.orbisDesktop (see
// packages/ui/src/platform.ts). Asked synchronously, so it is there before the app's first line.

import type { DesktopBridge } from "@orbis/ui/platform";
import { contextBridge, ipcRenderer } from "electron";

/** Calls `listener` with what the app sends on `channel`, until the returned function is called. */
const listenTo =
	<T>(channel: string) =>
	(listener: (value: T) => void) => {
		const on = (_e: unknown, value: T) => listener(value);
		ipcRenderer.on(channel, on);
		return () => ipcRenderer.off(channel, on);
	};

const bridge: DesktopBridge = {
	os: process.platform,
	local: ipcRenderer.sendSync("orbis:local"),
	renewLocal: () => ipcRenderer.invoke("orbis:renew"),
	theme: (choice) => ipcRenderer.send("orbis:theme", choice),
	language: (lang) => ipcRenderer.send("orbis:language", lang),
	checkUpdate: () => ipcRenderer.invoke("orbis:update"),
	canInstall: ipcRenderer.sendSync("orbis:can-install"),
	installUpdate: () => ipcRenderer.invoke("orbis:install"),
	...(ipcRenderer.sendSync("orbis:dictation-available")
		? {
				dictation: {
					status: () => ipcRenderer.invoke("orbis:dictation-status"),
					set: (patch) => ipcRenderer.invoke("orbis:dictation-set", patch),
					languages: () => ipcRenderer.invoke("orbis:dictation-languages"),
					grant: () => ipcRenderer.send("orbis:dictation-grant"),
					recordShortcut: () => ipcRenderer.send("orbis:dictation-record"),
					onStatus: listenTo("orbis:dictation"),
					history: () => ipcRenderer.invoke("orbis:dictation-history"),
					forget: (at) => ipcRenderer.invoke("orbis:dictation-forget", at),
					onHistory: listenTo("orbis:dictation-history"),
				},
			}
		: {}),
};

contextBridge.exposeInMainWorld("orbisDesktop", bridge);
