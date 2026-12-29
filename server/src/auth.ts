import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SECRET_FILE = path.join(DATA_DIR, 'auth_secret.txt');

const NICKNAME_REGEX = /^[\p{L}\p{N} _-]+$/u;
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_PREFS_BYTES = 16 * 1024;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface PublicUser {
  nickname: string;
  prefs: Record<string, unknown>;
  createdAt: number;
}

interface StoredUser {
  nickname: string;
  salt: string;
  hash: string;
  prefs: Record<string, unknown>;
  createdAt: number;
}

interface UsersStoreData {
  users: Record<string, StoredUser>;
}

function normalizeNickKey(nick: string): string {
  return nick.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR');
}

function validateNickname(
  raw: unknown,
): { ok: true; nickname: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Kullanıcı adı metin olmalıdır.' };
  }
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (cleaned.length < 3 || cleaned.length > 18) {
    return { ok: false, error: 'Kullanıcı adı 3–18 karakter arasında olmalıdır.' };
  }
  if (!NICKNAME_REGEX.test(cleaned)) {
    return {
      ok: false,
      error: 'Kullanıcı adı sadece harf, rakam, boşluk, "_" ve "-" içerebilir.',
    };
  }
  return { ok: true, nickname: cleaned };
}

function validatePassword(
  raw: unknown,
): { ok: true; password: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Şifre metin olmalıdır.' };
  }
  if (raw.length < 4 || raw.length > 64) {
    return { ok: false, error: 'Şifre 4–64 karakter arasında olmalıdır.' };
  }
  return { ok: true, password: raw };
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function verifyPassword(password: string, salt: string, expectedHashHex: string): boolean {
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHashHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function sanitizePrefsObject(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key) || !key || key.length > 64) continue;
    if (value === undefined) continue;
    clean[key] = value;
  }
  try {
    if (Buffer.byteLength(JSON.stringify(clean), 'utf-8') > MAX_PREFS_BYTES) {
      return null;
    }
  } catch {
    return null;
  }
  return clean;
}

class AuthStore {
  private data: UsersStoreData = { users: {} };
  private loaded = false;
  private secret: string | null = null;

  private ensureDataDir(): void {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  }

  private getSecret(): string {
    if (this.secret) return this.secret;
    const envSecret = process.env.AUTH_SECRET?.trim();
    if (envSecret && envSecret.length >= 16) {
      this.secret = envSecret;
      return envSecret;
    }
    try {
      if (fs.existsSync(SECRET_FILE)) {
        const persisted = fs.readFileSync(SECRET_FILE, 'utf-8').trim();
        if (persisted.length >= 32) {
          this.secret = persisted;
          return persisted;
        }
      }
      this.ensureDataDir();
      const generated = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(SECRET_FILE, generated, 'utf-8');
      this.secret = generated;
      return generated;
    } catch {
      this.secret = crypto.randomBytes(32).toString('hex');
      return this.secret;
    }
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (fs.existsSync(USERS_FILE)) {
        const raw = fs.readFileSync(USERS_FILE, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<UsersStoreData>;
        this.data = {
          users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
        };
      }
    } catch (err) {
      console.warn('[Auth] failed to load users.json, starting fresh:', err);
      this.data = { users: {} };
    }
  }

  private persist(): void {
    try {
      this.ensureDataDir();
      const tmpPath = `${USERS_FILE}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.data, null, 2), 'utf-8');
      fs.renameSync(tmpPath, USERS_FILE);
    } catch (err) {
      console.error('[Auth] failed to persist users.json:', err);
    }
  }

  private signToken(nickKey: string): string {
    const payload = Buffer.from(
      JSON.stringify({ u: nickKey, exp: Date.now() + TOKEN_TTL_MS }),
      'utf-8',
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.getSecret())
      .update(payload)
      .digest('base64url');
    return `${payload}.${sig}`;
  }

  private toPublicUser(user: StoredUser): PublicUser {
    return {
      nickname: user.nickname,
      prefs: user.prefs ?? {},
      createdAt: user.createdAt,
    };
  }

  registerUser(
    rawNickname: unknown,
    rawPassword: unknown,
  ):
    | { ok: true; token: string; user: PublicUser }
    | { ok: false; status: number; error: string } {
    this.ensureLoaded();
    const nickCheck = validateNickname(rawNickname);
    if (!nickCheck.ok) return { ok: false, status: 400, error: nickCheck.error };

    const passCheck = validatePassword(rawPassword);
    if (!passCheck.ok) return { ok: false, status: 400, error: passCheck.error };

    const key = normalizeNickKey(nickCheck.nickname);
    if (Object.prototype.hasOwnProperty.call(this.data.users, key)) {
      return {
        ok: false,
        status: 409,
        error: 'Bu kullanıcı adı zaten kayıtlı. Giriş yapmayı dene.',
      };
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPassword(passCheck.password, salt);
    const stored: StoredUser = {
      nickname: nickCheck.nickname,
      salt,
      hash,
      prefs: {},
      createdAt: Date.now(),
    };
    this.data.users[key] = stored;
    this.persist();

    return {
      ok: true,
      token: this.signToken(key),
      user: this.toPublicUser(stored),
    };
  }

  loginUser(
    rawNickname: unknown,
    rawPassword: unknown,
  ):
    | { ok: true; token: string; user: PublicUser }
    | { ok: false; status: number; error: string } {
    this.ensureLoaded();
    const nickCheck = validateNickname(rawNickname);
    if (!nickCheck.ok) {
      return { ok: false, status: 401, error: 'Kullanıcı adı veya şifre hatalı.' };
    }
    const passCheck = validatePassword(rawPassword);
    if (!passCheck.ok) {
      return { ok: false, status: 401, error: 'Kullanıcı adı veya şifre hatalı.' };
    }

    const key = normalizeNickKey(nickCheck.nickname);
    const stored = Object.prototype.hasOwnProperty.call(this.data.users, key)
      ? this.data.users[key]
      : undefined;

    if (!stored || !verifyPassword(passCheck.password, stored.salt, stored.hash)) {
      return { ok: false, status: 401, error: 'Kullanıcı adı veya şifre hatalı.' };
    }

    return {
      ok: true,
      token: this.signToken(key),
      user: this.toPublicUser(stored),
    };
  }

  verifyToken(token: string | null | undefined): PublicUser | null {
    this.ensureLoaded();
    if (!token || typeof token !== 'string') return null;
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) return null;

    const payload = token.slice(0, dotIdx);
    const sig = token.slice(dotIdx + 1);
    if (!payload || !sig || sig.includes('.')) return null;

    const expectedSig = crypto
      .createHmac('sha256', this.getSecret())
      .update(payload)
      .digest('base64url');
    const sigBuf = Buffer.from(sig, 'utf-8');
    const expectedBuf = Buffer.from(expectedSig, 'utf-8');
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }

    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
        u?: unknown;
        exp?: unknown;
      };
      if (typeof parsed.u !== 'string' || typeof parsed.exp !== 'number') return null;
      if (Date.now() > parsed.exp) return null;

      const stored = Object.prototype.hasOwnProperty.call(this.data.users, parsed.u)
        ? this.data.users[parsed.u]
        : undefined;
      return stored ? this.toPublicUser(stored) : null;
    } catch {
      return null;
    }
  }

  updateUserPrefs(
    nickname: string,
    rawPrefs: unknown,
  ): { ok: true; prefs: Record<string, unknown> } | { ok: false; status: number; error: string } {
    this.ensureLoaded();
    const cleanPatch = sanitizePrefsObject(rawPrefs);
    if (!cleanPatch) {
      return { ok: false, status: 400, error: 'Geçersiz ayar verisi.' };
    }

    const key = normalizeNickKey(nickname);
    const stored = Object.prototype.hasOwnProperty.call(this.data.users, key)
      ? this.data.users[key]
      : undefined;
    if (!stored) {
      return { ok: false, status: 404, error: 'Kullanıcı bulunamadı.' };
    }

    const merged = { ...(stored.prefs ?? {}), ...cleanPatch };
    if (Buffer.byteLength(JSON.stringify(merged), 'utf-8') > MAX_PREFS_BYTES) {
      return { ok: false, status: 400, error: 'Ayar verisi çok büyük.' };
    }
    stored.prefs = merged;
    this.persist();
    return { ok: true, prefs: merged };
  }
}

export const authStore = new AuthStore();
export const registerUser = (nickname: unknown, password: unknown) =>
  authStore.registerUser(nickname, password);
export const loginUser = (nickname: unknown, password: unknown) =>
  authStore.loginUser(nickname, password);
export const verifyToken = (token: string | null | undefined) => authStore.verifyToken(token);
export const updateUserPrefs = (nickname: string, prefs: unknown) =>
  authStore.updateUserPrefs(nickname, prefs);
