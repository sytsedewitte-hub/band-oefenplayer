const MAGIC = "BOP1";
const AAD_BYTES = new TextEncoder().encode(MAGIC);

function hexToBytes(hex) {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function deriveVaultKey(passphrase, vaultMeta) {
  if (!passphrase) {
    throw new Error("Voer een geldige toegangscode in.");
  }
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: hexToBytes(vaultMeta.salt_hex),
      iterations: Number(vaultMeta.iterations || 250000),
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export function canEncryptWithKey(cryptoKey) {
  return Boolean(cryptoKey && Array.isArray(cryptoKey.usages) && cryptoKey.usages.includes("encrypt"));
}

export async function encryptBop1(data, cryptoKey) {
  const plainBytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: AAD_BYTES,
    },
    cryptoKey,
    plainBytes
  );
  const ctBytes = new Uint8Array(encrypted);
  const out = new Uint8Array(4 + 12 + ctBytes.byteLength);
  out.set(AAD_BYTES, 0);
  out.set(iv, 4);
  out.set(ctBytes, 16);
  return out.buffer;
}

export async function decryptBop1(arrayBuffer, cryptoKey) {
  const bytes = new Uint8Array(arrayBuffer);
  if (bytes.byteLength < 4 + 12 + 16) {
    throw new Error("Versleuteld bestand is te kort of beschadigd.");
  }
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== MAGIC) {
    throw new Error(`Ongeldig bestandsformaat (${magic}).`);
  }
  const iv = bytes.slice(4, 16);
  const ciphertext = bytes.slice(16);
  return crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: AAD_BYTES,
    },
    cryptoKey,
    ciphertext
  );
}

export async function encryptJson(obj, cryptoKey) {
  const encoded = new TextEncoder().encode(JSON.stringify(obj));
  return encryptBop1(encoded, cryptoKey);
}

export async function decryptJson(arrayBuffer, cryptoKey) {
  const plainBuf = await decryptBop1(arrayBuffer, cryptoKey);
  const text = new TextDecoder().decode(plainBuf);
  return JSON.parse(text);
}
