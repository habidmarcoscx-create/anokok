// Browser-only Zero-Knowledge E2EE using Web Crypto API (PBKDF2 + AES-GCM-256)

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function generateSalt(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return toBase64Url(bytes);
}

export function generateRandomPassword(length = 16): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
  const rand = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(rand, (b) => chars[b % chars.length]).join("");
}

export interface DerivedSecrets {
  encryptionKey: CryptoKey;
  authVerifier: string;
}

/**
 * Derives 512 bits via PBKDF2(password, salt):
 * - Bytes 0..31  -> AES-GCM-256 encryption key (never leaves the browser)
 * - Bytes 32..63 -> authVerifier sent to server for password verification
 */
export async function deriveRoomSecrets(
  password: string,
  saltB64: string
): Promise<DerivedSecrets> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const saltBytes = fromBase64Url(saltB64);
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: 100_000,
      hash: "SHA-256",
    },
    keyMaterial,
    512
  );

  const allBytes = new Uint8Array(bits);
  const encKeyBytes = allBytes.slice(0, 32);
  const authBytes = allBytes.slice(32, 64);

  const encryptionKey = await crypto.subtle.importKey(
    "raw",
    encKeyBytes.buffer as ArrayBuffer,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );

  return {
    encryptionKey,
    authVerifier: toBase64Url(authBytes),
  };
}

export async function encryptText(
  key: CryptoKey,
  plaintext: string
): Promise<{ ciphertext: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv.buffer as ArrayBuffer },
    key,
    encoded
  );
  return {
    ciphertext: toBase64Url(new Uint8Array(encrypted)),
    iv: toBase64Url(iv),
  };
}

export async function decryptText(
  key: CryptoKey,
  ciphertextB64: string,
  ivB64: string
): Promise<string> {
  const iv = fromBase64Url(ivB64);
  const cipherBytes = fromBase64Url(ciphertextB64);
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv.buffer as ArrayBuffer },
    key,
    cipherBytes.buffer as ArrayBuffer
  );
  return new TextDecoder().decode(decrypted);
}

export interface EncryptedFilePayload {
  name: string;
  mime: string;
  size: number;
  dataB64: string;
}

export async function compressImageIfNeeded(file: File): Promise<File> {
  const isImage =
    file.type.startsWith("image/") || /\.(jpe?g|png|webp|bmp)$/i.test(file.name);
  if (!isImage || file.type === "image/gif" || file.size <= 350 * 1024) {
    return file;
  }
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        URL.revokeObjectURL(url);
        resolve(image);
      };
      image.onerror = (err) => {
        URL.revokeObjectURL(url);
        reject(err);
      };
      image.src = url;
    });

    const maxDim = 1400;
    let { width, height } = img;
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.8)
    );
    if (!blob || blob.size >= file.size) return file;

    const baseName = file.name ? file.name.replace(/\.[^.]+$/, "") : "foto";
    return new File([blob], `${baseName}.jpg`, { type: "image/jpeg" });
  } catch {
    return file;
  }
}

export async function encryptFilePayload(
  key: CryptoKey,
  file: File
): Promise<{ ciphertext: string; iv: string }> {
  const prepared = await compressImageIfNeeded(file);
  const buffer = new Uint8Array(await prepared.arrayBuffer());
  const payload: EncryptedFilePayload = {
    name: prepared.name,
    mime: prepared.type || "application/octet-stream",
    size: prepared.size,
    dataB64: toBase64Url(buffer),
  };
  return encryptText(key, JSON.stringify(payload));
}

export function decodeFileDataUrl(payload: EncryptedFilePayload): string {
  const bytes = fromBase64Url(payload.dataB64);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: payload.mime });
  return URL.createObjectURL(blob);
}

const ADJECTIVES = [
  "Ártico",
  "Nocturno",
  "Silencioso",
  "Cifrado",
  "Solar",
  "Cósmico",
  "Rápido",
  "Oculto",
  "Austral",
  "Digital",
];

const NOUNS = [
  "Zorro",
  "Búho",
  "Lince",
  "Halcón",
  "Puma",
  "Cuervo",
  "Delfín",
  "Fénix",
  "Tigre",
  "Lobo",
];

export function randomNickname(): string {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  const num = String(Math.floor(10 + Math.random() * 89));
  return `${noun}${adj}-${num}`;
}
