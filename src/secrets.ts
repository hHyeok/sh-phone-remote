import crypto from "node:crypto";
import fs from "node:fs";
import { SECRETS_FILE, ensureStateDir } from "./config.js";

export interface Secrets {
  user: string;
  pass: string;
}

export function loadSecrets(): Secrets | null {
  if (!fs.existsSync(SECRETS_FILE)) return null;
  try {
    return JSON.parse(fs.readFileSync(SECRETS_FILE, "utf8")) as Secrets;
  } catch {
    return null;
  }
}

/** Load existing credentials or generate a fresh random password. */
export function ensureSecrets(): Secrets {
  const existing = loadSecrets();
  if (existing) return existing;
  ensureStateDir();
  const secrets: Secrets = {
    user: "phone",
    pass: crypto.randomBytes(15).toString("base64url"),
  };
  fs.writeFileSync(SECRETS_FILE, JSON.stringify(secrets, null, 2), {
    mode: 0o600,
  });
  fs.chmodSync(SECRETS_FILE, 0o600);
  return secrets;
}
