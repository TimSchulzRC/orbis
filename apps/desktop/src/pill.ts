// While a meeting records, a small pill floats at the bottom of the screen, over every app and
// space: a red dot, how long, the language, and a stop mark; a click on it opens the note. When
// macOS shows no notifications for Orbis, it also offers to record a call that began. A panel that
// never takes the focus: the app in front keeps it.

import { BrowserWindow, screen } from "electron";

export interface PillState {
	/** recording since (ms); else what is being done after it ("Summarizing …") */
	since?: number;
	busy?: string;
	/** "DE", or "…" while the language is found */
	lang?: string;
	/** a call that could be recorded ("Meeting in Zoom"), with "Record" and a mark to dismiss it */
	offer?: string;
}

export interface PillLabels {
	stop: string;
	open: string;
	record: string;
	dismiss: string;
}

/** Wide enough for an offer ("Meeting in Microsoft Teams" in one line); what the pill leaves of it
 * is clear and lets clicks through. */
const WIDTH = 360;
const HEIGHT = 44;
/** Above the Dock (24 points). */
const BOTTOM = 24;

const page = (labels: PillLabels) => `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;font:500 12px -apple-system,system-ui,sans-serif;-webkit-user-select:none;cursor:default}
body{display:flex;align-items:center;justify-content:center}
#pill{display:flex;align-items:center;gap:8px;height:32px;padding:0 6px 0 14px;border-radius:16px;box-sizing:border-box;min-width:0;
background:rgba(23,23,23,.94);border:1px solid rgba(255,255,255,.14);color:rgba(255,255,255,.85);cursor:pointer}
#pill.busy{padding-right:14px}
#dot{flex-shrink:0;width:8px;height:8px;border-radius:50%;background:#e5484d;animation:pulse 1.6s ease-in-out infinite}
#time{font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#lang{font-size:10px;letter-spacing:.04em;color:rgba(255,255,255,.5)}
#stop{display:flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:11px}
#stop:hover{background:rgba(255,255,255,.12)}
#stop i{width:8px;height:8px;border-radius:2px;background:rgba(255,255,255,.75)}
.busy #dot{background:#f0b040}.busy #stop,.busy #lang{display:none}
#rec,#dismiss{display:none;flex-shrink:0}
.offer #dot{animation:none}.offer #stop,.offer #lang{display:none}
.offer #rec{display:block;padding:3px 10px;border-radius:11px;background:#e5484d;color:#fff}
.offer #rec:hover{background:#d13d42}
.offer #dismiss{display:flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:11px;color:rgba(255,255,255,.6)}
.offer #dismiss:hover{background:rgba(255,255,255,.12)}
@keyframes pulse{50%{opacity:.35}}
</style></head><body>
<div id="pill" title="${labels.open}"><span id="dot"></span><span id="time"></span><span id="lang"></span>
<span id="stop" role="button" title="${labels.stop}" aria-label="${labels.stop}"><i></i></span>
<span id="rec" role="button">${labels.record}</span>
<span id="dismiss" role="button" title="${labels.dismiss}" aria-label="${labels.dismiss}">✕</span></div>
<script>
let since = 0;
const two = (n) => String(n).padStart(2, "0");
function clock() {
	const s = Math.max(0, Math.floor((Date.now() - since) / 1000));
	const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
	return h ? h + ":" + two(m) + ":" + two(s % 60) : m + ":" + two(s % 60);
}
function tick() { if (since) document.getElementById("time").textContent = clock(); }
setInterval(tick, 1000);
let offer = false;
window.set = (s) => {
	since = s.since || 0;
	offer = !!s.offer;
	document.getElementById("pill").className = s.offer ? "offer" : s.since ? "" : "busy";
	document.getElementById("lang").textContent = s.lang || "";
	document.getElementById("time").textContent = s.since ? clock() : s.offer || s.busy || "";
};
const go = (what) => (e) => { e.stopPropagation(); location.href = "orbis-pill:" + what; };
document.getElementById("stop").onclick = go("stop");
document.getElementById("rec").onclick = go("record");
document.getElementById("dismiss").onclick = go("dismiss");
document.getElementById("pill").onclick = (e) => go(offer ? "record" : "open")(e);
</script></body></html>`;

export class MeetingPill {
	private win: BrowserWindow | null = null;
	private loaded: Promise<void> | null = null;
	private state: PillState | null = null;

	constructor(
		private labels: () => PillLabels,
		private on: { stop(): void; open(): void; record(): void; dismiss(): void },
	) {}

	private make() {
		const win = new BrowserWindow({
			width: WIDTH,
			height: HEIGHT,
			type: "panel",
			frame: false,
			transparent: true,
			hasShadow: false,
			resizable: false,
			movable: false,
			focusable: false,
			acceptFirstMouse: true,
			skipTaskbar: true,
			show: false,
			webPreferences: { sandbox: true, contextIsolation: true, javascript: true },
		});
		win.setAlwaysOnTop(true, "status");
		win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
		win.webContents.on("will-navigate", (e, url) => {
			e.preventDefault();
			if (url === "orbis-pill:stop") this.on.stop();
			else if (url === "orbis-pill:open") this.on.open();
			else if (url === "orbis-pill:record") this.on.record();
			else if (url === "orbis-pill:dismiss") this.on.dismiss();
		});
		win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
		win.on("closed", () => {
			this.win = null;
			this.loaded = null;
		});
		this.loaded = win.loadURL(
			`data:text/html;charset=utf-8,${encodeURIComponent(page(this.labels()))}`,
		);
		this.win = win;
		return win;
	}

	/** Bottom centre of the screen with the pointer. */
	private place(win: BrowserWindow) {
		const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
		win.setPosition(
			Math.round(area.x + (area.width - WIDTH) / 2),
			Math.round(area.y + area.height - BOTTOM - HEIGHT),
		);
	}

	/** Shows `state`, or nothing with null. */
	set(state: PillState | null) {
		const shown = !!this.state;
		this.state = state;
		if (!state) return this.win?.hide();
		const win = this.win ?? this.make();
		void this.loaded?.then(() => {
			if (this.state !== state) return;
			void win.webContents.executeJavaScript(`set(${JSON.stringify(state)})`);
			if (!shown) this.place(win);
			if (!win.isVisible()) win.showInactive();
		});
	}

	/** The app's language changed: the labels with it. */
	relabel() {
		this.win?.destroy();
		const state = this.state;
		this.state = null;
		if (state) this.set(state);
	}

	destroy() {
		this.win?.destroy();
	}
}
