import { type Claims, InputError } from "./subject.ts";

export interface DecodedToken {
  /** Only a JWT has a header; pasted JSON claims do not. */
  header: Record<string, unknown> | null;
  payload: Record<string, unknown>;
  claims: Claims;
}

const MAX_LENGTH = 65_536;

function decodeSegment(segment: string, label: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new InputError(`The ${label} of this token is not base64url text.`);
  }
  try {
    const binary = atob(segment.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new InputError(`The ${label} of this token could not be decoded.`);
  }
}

// Messages never quote the input: it may be a live credential.
function parseObject(text: string, label: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new InputError(`The ${label} is not valid JSON.`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new InputError(`The ${label} is not a JSON object.`);
  }
  return value as Record<string, unknown>;
}

function toClaims(payload: Record<string, unknown>): Claims {
  const values: Record<string, string> = {};
  const unreadable: string[] = [];
  for (const [name, value] of Object.entries(payload)) {
    if (["string", "number", "boolean"].includes(typeof value)) {
      Object.defineProperty(values, name, {
        value: String(value),
        enumerable: true,
      });
    } else {
      unreadable.push(name);
    }
  }
  return { origin: "token", values, unreadable };
}

/** Reads a JWT, or claims already decoded to JSON. The signature is not verified. */
export function decodeToken(text: string): DecodedToken {
  const input = text.trim().replace(/^bearer\s+/i, "");
  if (input === "") {
    throw new InputError("There is no token to read.");
  }
  if (input.length > MAX_LENGTH) {
    throw new InputError("This is too long to be a GitHub OIDC token.");
  }
  if (input.startsWith("{")) {
    const payload = parseObject(input, "pasted text");
    return { header: null, payload, claims: toClaims(payload) };
  }
  const parts = input.split(".");
  if (parts.length !== 3) {
    throw new InputError(
      "This is neither a JWT (three parts separated by dots) nor a JSON object of claims.",
    );
  }
  const [head = "", body = ""] = parts;
  const header = parseObject(decodeSegment(head, "header"), "token header");
  const payload = parseObject(decodeSegment(body, "payload"), "token payload");
  return { header, payload, claims: toClaims(payload) };
}
