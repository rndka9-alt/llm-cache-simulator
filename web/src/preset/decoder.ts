import { compressSync, decompressSync } from "fflate";
import {
  decode as decodeMessagePack,
  encode as encodeMessagePack,
} from "msgpackr";

const PRESET_KEY = "risupreset";
const RPACK_MAP_BASE64 =
  "xA0eC70rP1X8RW71ZlNPGuC7MJSGumu/QVBvm+/etxBhFyDfMomonW2ryZAADF2v0sFW5RZkkYJldJfKI9ZS0f+0oOgvilg4WmAZlknb18g7PkNLpWNHqmopkvQVz2I0eNMdPOIFjipXDhvNTC3yQCwleUgPsnq1p2w35px7VH7+h9yaAuQzouuxLgPdmaaw59WIGIN89r7hXJ/DIUYfCE7QdhJf7v2PROqjXosoCTWeacwKx4UHrUrzd+ln1NqEgJO2TXP6JyZ/BMb78XI5UcI2qWis+O3FucvOdaQ9gdlCcByVEbzYjJj5WaET9xR9s+xxwOON8AGuWzEGJCI6uCz3hIvJZfu2n66zAy0BaXQf5KPs7lw0IZNKD2riYgKeIpz9PPxxx8atWWcFcG2KRBL6JIZfr9F6R87+UGPdUQZvGOBSqAmdVnNMuFNsw6AOGc8+DX4HMmhG6kj5mS6rpEkgXlU1OAy807FYFnkoChrh8s3EOduiumBydn2V73/IwN43lL+1FIGSJUWs5/Vmpys2WsET40s66I2DG3wnsJpC64eq3FSOeCbSVynUt/gvj4l18EF3wh7/2BUR5QSXF/Mx0JsA18q0Tyo72bJr2l2hPzBhvZE9Tubfvk2CjB0jEJhk9IUze5BDu6mI8dalHPbMbrlbC5bt1enFywimgEA=";

interface RpackMaps {
  decodeMap: Uint8Array;
  encodeMap: Uint8Array;
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function loadRpackMaps(): RpackMaps {
  const mapBytes = decodeBase64(RPACK_MAP_BASE64);
  if (mapBytes.length !== 512) {
    throw new Error("The embedded RPack map is invalid.");
  }
  return {
    decodeMap: mapBytes.slice(256),
    encodeMap: mapBytes.slice(0, 256),
  };
}

const RPACK_MAPS = loadRpackMaps();

export function decodeRpackBytes(data: Uint8Array): Uint8Array {
  const decoded = new Uint8Array(data.length);
  for (let index = 0; index < data.length; index += 1) {
    decoded[index] = RPACK_MAPS.decodeMap[data[index]];
  }
  return decoded;
}

export function encodeRpackBytes(data: Uint8Array): Uint8Array {
  const encoded = new Uint8Array(data.length);
  for (let index = 0; index < data.length; index += 1) {
    encoded[index] = RPACK_MAPS.encodeMap[data[index]];
  }
  return encoded;
}

function readUint32LittleEndian(data: Uint8Array, offset: number): number {
  if (offset + 4 > data.length) {
    throw new Error("The wrapped preset header is truncated.");
  }
  return (
    data[offset] +
    data[offset + 1] * 0x100 +
    data[offset + 2] * 0x10000 +
    data[offset + 3] * 0x1000000
  );
}

export function decodeRisumPayload(data: Uint8Array): Uint8Array {
  if (data.length < 6 || data[0] !== 111 || data[1] !== 0) {
    throw new Error("The data is not a supported risum wrapper.");
  }
  const payloadLength = readUint32LittleEndian(data, 2);
  const payloadStart = 6;
  const payloadEnd = payloadStart + payloadLength;
  if (payloadEnd > data.length) {
    throw new Error("The wrapped preset payload is truncated.");
  }
  return decodeRpackBytes(data.slice(payloadStart, payloadEnd));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decodePackedPreset(data: Uint8Array): unknown {
  return decodeMessagePack(decompressSync(data));
}

function encryptedPayloadFromEnvelope(value: unknown): Uint8Array | null {
  if (!isRecord(value)) {
    return null;
  }
  if (
    (value.presetVersion !== 0 && value.presetVersion !== 2) ||
    value.type !== "preset"
  ) {
    return null;
  }
  const encryptedPreset = value.preset ?? value.pres;
  if (!(encryptedPreset instanceof Uint8Array)) {
    throw new Error("Preset payload missing.");
  }
  return encryptedPreset;
}

async function createPresetKey(usage: KeyUsage): Promise<CryptoKey> {
  const keyBytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(PRESET_KEY),
  );
  return crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, [usage]);
}

async function decryptPresetPayload(data: Uint8Array): Promise<Uint8Array> {
  const decrypted = await crypto.subtle.decrypt(
    { iv: new Uint8Array(12), name: "AES-GCM" },
    await createPresetKey("decrypt"),
    Uint8Array.from(data),
  );
  return new Uint8Array(decrypted);
}

async function encryptPresetPayload(data: Uint8Array): Promise<Uint8Array> {
  const encrypted = await crypto.subtle.encrypt(
    { iv: new Uint8Array(12), name: "AES-GCM" },
    await createPresetKey("encrypt"),
    Uint8Array.from(data),
  );
  return new Uint8Array(encrypted);
}

function toError(value: unknown): Error {
  return value instanceof Error
    ? value
    : new Error("The preset decoder failed with an unknown error.");
}

export async function decodeRisup(
  data: Uint8Array,
  rpackHint = false,
): Promise<unknown> {
  const candidates: Uint8Array[] = [];
  if (rpackHint) {
    candidates.push(decodeRpackBytes(data));
    try {
      candidates.push(decodeRisumPayload(data));
    } catch {
      // Historical .risup fixtures sometimes used this wrapper, so it is only a candidate.
    }
    candidates.push(data);
  } else {
    candidates.push(data);
    try {
      candidates.push(decodeRisumPayload(data));
    } catch {
      // Plain .risupreset files do not have a wrapper.
    }
  }

  let lastError: Error | null = null;
  for (const candidate of candidates) {
    try {
      const encryptedPreset = encryptedPayloadFromEnvelope(
        decodePackedPreset(candidate),
      );
      if (encryptedPreset === null) {
        throw new Error("The file does not contain a preset envelope.");
      }
      return decodeMessagePack(await decryptPresetPayload(encryptedPreset));
    } catch (error) {
      lastError = toError(error);
    }
  }

  throw lastError ?? new Error("Could not decode the preset.");
}

export async function encodeRisup(
  preset: unknown,
  rpackOutput = true,
): Promise<Uint8Array> {
  const encryptedPreset = await encryptPresetPayload(encodeMessagePack(preset));
  const packed = compressSync(
    encodeMessagePack({
      preset: encryptedPreset,
      presetVersion: 2,
      type: "preset",
    }),
  );
  return rpackOutput ? encodeRpackBytes(packed) : packed;
}
