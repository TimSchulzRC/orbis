// What the app's pages get from the desktop app: window.orbisDesktop (see
// packages/ui/src/platform.ts). Asked synchronously, so it is there before the app's first line.

import type { DesktopBridge, MeetingEvent } from "@orbis/ui/platform";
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
	...(ipcRenderer.sendSync("orbis:meeting-available")
		? {
				meeting: {
					start: (lang) => ipcRenderer.invoke("orbis:meeting-start", lang),
					stop: () => ipcRenderer.invoke("orbis:meeting-stop"),
					transcribe: (audio, lang) => ipcRenderer.invoke("orbis:meeting-transcribe", audio, lang),
					languages: () => ipcRenderer.invoke("orbis:meeting-languages"),
					status: (status) => ipcRenderer.send("orbis:meeting-status", status),
					takeCommand: () => ipcRenderer.invoke("orbis:meeting-take"),
					detectCalls: () => ipcRenderer.invoke("orbis:meeting-detect"),
					setDetectCalls: (on) => ipcRenderer.invoke("orbis:meeting-set-detect", on),
					summarize: (transcript, lang) =>
						ipcRenderer.invoke("orbis:meeting-summarize", transcript, lang),
					onEvent: (listener) => {
						const on = (_e: unknown, event: MeetingEvent) => listener(event);
						ipcRenderer.on("orbis:meeting", on);
						return () => ipcRenderer.off("orbis:meeting", on);
					},
				},
			}
		: {}),
};

contextBridge.exposeInMainWorld("orbisDesktop", bridge);
