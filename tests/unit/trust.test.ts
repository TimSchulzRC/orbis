import { expect, test } from "bun:test";
import { allowedHosts, appOrigins } from "@orbis/server/trust";

// addresses and private names on any port, public names only when configured
const ok = allowedHosts(["orbis.example.org", "notes.example.com:8443", ""]);

test.each([
	"192.168.1.10:8480",
	"100.101.102.103:9000",
	"127.0.0.1:8480",
	"[fd7a:115c::1]:8480",
	"[::1]:8480",
	"nas:8480",
	"localhost:5180",
	"nas.local:8480",
	"nas.fritz.lan",
	"nas.tail1234.ts.net",
	"nas.tail1234.ts.net:8480",
	"orbis.example.org",
	"Orbis.Example.org:443",
	"notes.example.com:8443",
])("host %p is allowed", (h) => expect(ok(h)).toBe(true));

test.each([
	"evil.example.net",
	"evil.example.net:8480",
	"notes.example.com:8480",
	"ts.net.evil.example",
	"",
	null,
])("host %p is refused", (h) => expect(ok(h)).toBe(false));

// ORBIS_APP_ORIGINS: exact origins, or a host on any port with ":*"
const app = appOrigins([
	"orbis://app",
	" https://notes.example.org/ ",
	"https://dev.tail1234.ts.net:*",
	"http://local.example:*",
	"null",
	"null:*",
	"",
]);

test.each([
	"orbis://app",
	"https://notes.example.org",
	"https://dev.tail1234.ts.net",
	"https://dev.tail1234.ts.net:18535",
	"https://Dev.tail1234.ts.net:443",
])("origin %p is an app", (o) => expect(app(o)).toBe(true));

test.each([
	"https://notes.example.org:8443",
	"http://notes.example.org",
	"http://dev.tail1234.ts.net:18535",
	"https://evil.tail1234.ts.net:18535",
	"https://dev.tail1234.ts.net.evil.example",
	// any port only over https
	"http://local.example:5173",
	"null",
	"",
	null,
])("origin %p is no app", (o) => expect(app(o)).toBe(false));
