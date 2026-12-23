const encoder = new TextEncoder();
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0));

export const validKey = (hex: string | undefined): hex is string => /^[0-9a-f]{64}$/i.test(hex ?? "");

export function randomToken(): string {
  return b64(crypto.getRandomValues(new Uint8Array(32))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export async function sha256(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
  return [...digest].map(b => b.toString(16).padStart(2, "0")).join("");
}

// Compares hashes, so the time taken says nothing about where two values differ.
export async function sameSecret(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

// The same key for everyone, so it can be kept between requests. It can't be read back out.
let imported: { hex: string; key: CryptoKey } | null = null;
async function importKey(hex: string): Promise<CryptoKey> {
  if (imported?.hex === hex) return imported.key;
  if (!validKey(hex)) throw new Error("TOKEN_KEY must be 64 hex characters");
  const raw = Uint8Array.from(hex.match(/../g)!, h => parseInt(h, 16));
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  imported = { hex, key };
  return key;
}

// `context` ties the ciphertext to one user and field: a value copied to another row won't decrypt.
export async function seal(hexKey: string, plain: string, context: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(context) }, await importKey(hexKey), encoder.encode(plain));
  return `v1.${b64(iv)}.${b64(new Uint8Array(data))}`;
}

export async function open(hexKey: string, sealed: string, context: string): Promise<string> {
  const [version, iv, data] = sealed.split(".");
  if (version !== "v1" || !iv || !data) throw new Error("Unknown ciphertext format");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv), additionalData: encoder.encode(context) }, await importKey(hexKey), unb64(data));
  return new TextDecoder().decode(plain);
}
