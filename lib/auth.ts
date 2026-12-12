import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { localDataDirectory } from "./local-data";

export const sessionCookie = "tomada_session";
export const sessionLifetime = 7 * 24 * 60 * 60;
export type AuthUser = { id: string; name: string; email: string; legacyOwner: boolean };
type Account = { id: string; name: string; email: string; password_hash: string };
let database: { path: string; instance: DatabaseSync } | undefined;

function db() {
  const directory = localDataDirectory();
  if (database?.path === directory) return database.instance;
  database?.instance.close();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, "auth.sqlite");
  const instance = new DatabaseSync(file);
  chmodSync(file, 0o600);
  instance.exec(`PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  database = { path: directory, instance };
  return instance;
}

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function passwordKey(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
    (error, key) => error ? reject(error) : resolve(key)));
}

function publicUser(account: Pick<Account, "id" | "name" | "email">): AuthUser {
  const owner = db().prepare("SELECT value FROM settings WHERE key = 'legacy_owner'").get() as { value: string } | undefined;
  return { id: account.id, name: account.name, email: account.email, legacyOwner: owner?.value === account.id };
}

export async function registerAccount(name: string, email: string, password: string): Promise<AuthUser | null> {
  const database = db();
  if (database.prepare("SELECT id FROM accounts WHERE email = ?").get(email)) return null;
  const salt = randomBytes(24).toString("hex");
  const hash = (await passwordKey(password, salt)).toString("hex");
  const id = randomUUID();
  database.exec("BEGIN IMMEDIATE");
  try {
    if (database.prepare("SELECT id FROM accounts WHERE email = ?").get(email)) {
      database.exec("ROLLBACK");
      return null;
    }
    database.prepare("INSERT INTO accounts VALUES (?, ?, ?, ?, ?)").run(id, name, email, `${salt}:${hash}`, Date.now());
    database.prepare("INSERT OR IGNORE INTO settings VALUES ('legacy_owner', ?)").run(id);
    database.exec("COMMIT");
  } catch (error) { database.exec("ROLLBACK"); throw error; }
  return publicUser({ id, name, email });
}

export async function authenticateAccount(email: string, password: string): Promise<AuthUser | null> {
  const account = db().prepare("SELECT id, name, email, password_hash FROM accounts WHERE email = ?").get(email) as Account | undefined;
  const [salt, hash] = account?.password_hash.split(":") ?? ["tomada-invalid-account-salt", ""];
  const key = await passwordKey(password, salt);
  if (!account) return null;
  const expected = Buffer.from(hash, "hex");
  return expected.length === key.length && timingSafeEqual(expected, key) ? publicUser(account) : null;
}

export function createSession(user: AuthUser) {
  const token = randomBytes(32).toString("base64url");
  const database = db();
  database.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
  database.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run(tokenHash(token), user.id, Date.now() + sessionLifetime * 1000);
  return token;
}

export function userFromToken(token: string | undefined): AuthUser | null {
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const account = db().prepare(`SELECT a.id, a.name, a.email FROM accounts a JOIN sessions s ON s.user_id = a.id
    WHERE s.token_hash = ? AND s.expires_at > ?`).get(tokenHash(token), Date.now()) as Pick<Account, "id" | "name" | "email"> | undefined;
  return account ? publicUser(account) : null;
}

export function requestToken(request: Request) {
  return request.headers.get("cookie")?.split(";").map(value => value.trim()).find(value => value.startsWith(sessionCookie + "="))?.slice(sessionCookie.length + 1);
}

export function requestUser(request: Request) {
  return userFromToken(requestToken(request));
}

export function revokeSession(token: string | undefined) {
  if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) db().prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash(token));
}
