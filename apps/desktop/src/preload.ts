// What the app's pages get from the desktop app: window.orbisDesktop (see
// packages/ui/src/platform.ts). Asked synchronously, so it is there before the app's first line.

import type { DesktopBridge, DictationEntry, DictationStatus } from "@orbis/ui/platform";
import { contextBridge, ipcRenderer } from "electron";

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
					onStatus: (listener) => {
						const on = (_e: unknown, status: DictationStatus) => listener(status);
						ipcRenderer.on("orbis:dictation", on);
						return () => ipcRenderer.off("orbis:dictation", on);
					},
					history: () => ipcRenderer.invoke("orbis:dictation-history"),
					forget: (at) => ipcRenderer.invoke("orbis:dictation-forget", at),
					onHistory: (listener) => {
						const on = (_e: unknown, history: DictationEntry[]) => listener(history);
						ipcRenderer.on("orbis:dictation-history", on);
						return () => ipcRenderer.off("orbis:dictation-history", on);
					},
				},
			}
		: {}),
};

contextBridge.exposeInMainWorld("orbisDesktop", bridge);
