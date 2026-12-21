function ipv4ToNumber(ip: string): number | undefined {
	const parts = ip.split(".");
	if (parts.length !== 4) return undefined;
	let n = 0;
	for (const p of parts) {
		if (!/^\d{1,3}$/.test(p) || Number(p) > 255) return undefined;
		n = n * 256 + Number(p);
	}
	return n;
}

// Host check against DNS rebinding. The attack needs a name the attacker controls in public DNS,
// so IP addresses, dotless names and private suffixes (incl. MagicDNS .ts.net) are safe on any
// port. Public names must be listed (ORBIS_PUBLIC_URL, ORBIS_ALLOWED_HOSTS).
const PRIVATE_SUFFIX = /\.(local|lan|home\.arpa|internal|ts\.net)$/;

/** `named` entries may be host or host:port. */
export function allowedHosts(named: string[]): (host: string | null) => boolean {
	const list = new Set(named.map((h) => h.trim().toLowerCase()).filter(Boolean));
	return (host) => {
		if (!host) return false;
		const h = host.toLowerCase();
		if (list.has(h)) return true;
		const name = h.startsWith("[") ? h.slice(1, h.indexOf("]")) : h.replace(/:\d+$/, "");
		if (list.has(name)) return true;
		if (name.includes(":") || ipv4ToNumber(name) !== undefined) return true;
		return !name.includes(".") || PRIVATE_SUFFIX.test(name);
	};
}

/**
 * Which origins count as apps (ORBIS_APP_ORIGINS). An entry is an origin; ":*" as its port lets in
 * that https host on any port (dev servers on changing ports) – every service on that host then
 * counts as an app. "null" is every opaque origin (sandboxed frames, file:), never an app.
 */
export function appOrigins(named: string[]): (origin: string | null) => boolean {
	const exact = new Set<string>();
	const anyPort = new Set<string>();
	for (const raw of named) {
		const entry = raw.trim().replace(/\/$/, "").toLowerCase();
		const wild = entry.endsWith(":*");
		const o = wild ? entry.slice(0, -2) : entry;
		if (!o || o === "null") continue;
		if (!wild) exact.add(o);
		else if (o.startsWith("https://")) anyPort.add(o);
	}
	return (origin) => {
		if (!origin) return false;
		const o = origin.toLowerCase();
		return exact.has(o) || anyPort.has(o.replace(/:\d+$/, ""));
	};
}
