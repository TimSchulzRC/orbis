// A passkey in software: answers registration and sign-in the way a browser hands them to the
// server (an ES256 key, attestation "none").
import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto";

export interface SoftPasskey {
	id: Buffer;
	key: KeyObject;
}

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest();
const hex = (s: string) => Buffer.from(s, "hex");
const text = (s: string) => Buffer.from(s);

const b64 = (bytes: Buffer) => bytes.toString("base64url");
const credential = <R>(id: Buffer, response: R) => ({
	id: b64(id),
	rawId: b64(id),
	type: "public-key" as const,
	clientExtensionResults: {},
	response,
});

/**
 * Answers the registration options; the second value is the passkey for later sign-ins. With a
 * `certificate` (DER) it claims to be an Apple device that this vouches for.
 */
export function register(options: unknown, origin: string, certificate?: Buffer) {
	const { challenge, rp } = options as { challenge: string; rp: { id: string } };
	const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
	const { x, y } = publicKey.export({ format: "jwk" });
	const id = randomBytes(16);
	// CBOR written out: the key as COSE map { 1: 2, 3: -7, -1: 1, -2: x, -3: y }
	const cose = [
		hex("a5010203262001215820"),
		Buffer.from(x!, "base64url"),
		hex("225820"),
		Buffer.from(y!, "base64url"),
	];
	// flags: user present, user verified, a new credential; counter 0, no authenticator id
	const head = [sha256(rp.id), hex("4500000000"), Buffer.alloc(16), hex("0010"), id];
	const authData = Buffer.concat([...head, ...cose]);
	const length = Buffer.alloc(2);
	length.writeUInt16BE(certificate?.length ?? 0);
	const statement = certificate
		? [hex("a163"), text("x5c"), hex("8159"), length, certificate]
		: [hex("a0")];
	const attestation = [
		...[hex("a363"), text("fmt"), certificate ? hex("65") : hex("64")],
		...[text(certificate ? "apple" : "none"), hex("67"), text("attStmt"), ...statement],
		...[hex("68"), text("authData"), hex("58"), Buffer.from([authData.length]), authData],
	];
	const response = credential(id, {
		clientDataJSON: b64(text(JSON.stringify({ type: "webauthn.create", challenge, origin }))),
		attestationObject: b64(Buffer.concat(attestation)),
	});
	const passkey: SoftPasskey = { id, key: privateKey };
	return [response, passkey] as const;
}

/** Answers the sign-in options with the passkey. */
export function authenticate(options: unknown, origin: string, { id, key }: SoftPasskey) {
	const { challenge, rpId } = options as { challenge: string; rpId: string };
	const authenticatorData = Buffer.concat([sha256(rpId), hex("0500000000")]);
	const clientDataJSON = text(JSON.stringify({ type: "webauthn.get", challenge, origin }));
	const signature = sign("sha256", Buffer.concat([authenticatorData, sha256(clientDataJSON)]), key);
	return credential(id, {
		clientDataJSON: b64(clientDataJSON),
		authenticatorData: b64(authenticatorData),
		signature: b64(signature),
	});
}
