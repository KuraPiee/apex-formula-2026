export const AUTH_STORAGE_KEY = 'apex26_auth_v1';
const NICKNAME_STORAGE_KEY = 'apex26_nickname_v1';
const USER_PREFS_PREFIX = 'apex26_user_prefs_';

export interface AuthSession {
  token: string;
  nickname: string;
  prefs?: Record<string, unknown>;
  offline?: boolean;
}

const NICKNAME_REGEX = /^[\p{L}\p{N} _-]+$/u;

function normalizeHttpUrl(serverUrl: string): string {
  const trimmed = serverUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return 'http://localhost:2567';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('wss://')) return `https://${trimmed.slice('wss://'.length)}`;
  if (trimmed.startsWith('ws://')) return `http://${trimmed.slice('ws://'.length)}`;
  return `http://${trimmed}`;
}

function userPrefsKey(nickname: string): string {
  return `${USER_PREFS_PREFIX}${nickname.trim().toLocaleLowerCase('tr-TR')}`;
}

function readCachedUserPrefs(nickname: string): Record<string, unknown> | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(userPrefsKey(nickname));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function writeCachedUserPrefs(nickname: string, prefs: Record<string, unknown>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const prev = readCachedUserPrefs(nickname) ?? {};
    localStorage.setItem(userPrefsKey(nickname), JSON.stringify({ ...prev, ...prefs }));
  } catch {
    // ignore quota errors
  }
}

function saveSession(session: AuthSession): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
    localStorage.setItem(NICKNAME_STORAGE_KEY, session.nickname);
    if (session.prefs && Object.keys(session.prefs).length > 0) {
      writeCachedUserPrefs(session.nickname, session.prefs);
    }
  } catch {
    // ignore quota errors
  }
}

function validateCredentials(
  nickname: string,
  password: string,
): { ok: true; nickname: string } | { ok: false; error: string } {
  const cleaned = nickname.trim().replace(/\s+/g, ' ');
  if (cleaned.length < 3 || cleaned.length > 18) {
    return { ok: false, error: 'Kullanıcı adı 3–18 karakter arasında olmalıdır.' };
  }
  if (!NICKNAME_REGEX.test(cleaned)) {
    return {
      ok: false,
      error: 'Kullanıcı adı sadece harf, rakam, boşluk, "_" ve "-" içerebilir.',
    };
  }
  if (password.length < 4 || password.length > 64) {
    return { ok: false, error: 'Şifre 4–64 karakter arasında olmalıdır.' };
  }
  return { ok: true, nickname: cleaned };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function getSavedAuthSession(): AuthSession | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (typeof parsed.token !== 'string' || typeof parsed.nickname !== 'string') return null;
    const cachedPrefs = readCachedUserPrefs(parsed.nickname);
    return {
      token: parsed.token,
      nickname: parsed.nickname,
      prefs: parsed.prefs ?? cachedPrefs ?? undefined,
      offline: parsed.offline,
    };
  } catch {
    return null;
  }
}

export function logoutAccount(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export async function registerAccount(
  serverUrl: string,
  nickname: string,
  password: string,
): Promise<{ ok: boolean; session?: AuthSession; error?: string }> {
  const check = validateCredentials(nickname, password);
  if (!check.ok) return { ok: false, error: check.error };

  const httpUrl = normalizeHttpUrl(serverUrl);
  try {
    const resp = await fetchWithTimeout(
      `${httpUrl}/api/auth/register`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: check.nickname, password }),
      },
      5500,
    );

    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      token?: string;
      nickname?: string;
      user?: { nickname?: string; prefs?: Record<string, unknown> };
      error?: string;
    };

    if (!resp.ok || !data.ok || !data.token) {
      return { ok: false, error: data.error || 'Kayıt başarısız oldu.' };
    }

    const finalNick = data.user?.nickname || data.nickname || check.nickname;
    const session: AuthSession = {
      token: data.token,
      nickname: finalNick,
      prefs: data.user?.prefs ?? readCachedUserPrefs(finalNick) ?? {},
      offline: false,
    };
    saveSession(session);
    return { ok: true, session };
  } catch {
    const cachedPrefs = readCachedUserPrefs(check.nickname) ?? {};
    const session: AuthSession = {
      token: `local:${check.nickname}`,
      nickname: check.nickname,
      prefs: cachedPrefs,
      offline: true,
    };
    saveSession(session);
    return { ok: true, session };
  }
}

export async function loginAccount(
  serverUrl: string,
  nickname: string,
  password: string,
): Promise<{ ok: boolean; session?: AuthSession; error?: string }> {
  const check = validateCredentials(nickname, password);
  if (!check.ok) return { ok: false, error: check.error };

  const httpUrl = normalizeHttpUrl(serverUrl);
  try {
    const resp = await fetchWithTimeout(
      `${httpUrl}/api/auth/login`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: check.nickname, password }),
      },
      5500,
    );

    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      token?: string;
      nickname?: string;
      user?: { nickname?: string; prefs?: Record<string, unknown> };
      error?: string;
    };

    if (!resp.ok || !data.ok || !data.token) {
      return { ok: false, error: data.error || 'Kullanıcı adı veya şifre hatalı.' };
    }

    const finalNick = data.user?.nickname || data.nickname || check.nickname;
    const cachedPrefs = readCachedUserPrefs(finalNick) ?? {};
    const serverPrefs = data.user?.prefs ?? {};
    const mergedPrefs = { ...cachedPrefs, ...serverPrefs };

    const session: AuthSession = {
      token: data.token,
      nickname: finalNick,
      prefs: mergedPrefs,
      offline: false,
    };
    saveSession(session);
    return { ok: true, session };
  } catch {
    return {
      ok: false,
      error: 'Sunucuya ulaşılamadı. Lütfen birkaç saniye sonra tekrar deneyin.',
    };
  }
}

export async function restoreAuthSession(serverUrl: string): Promise<AuthSession | null> {
  const saved = getSavedAuthSession();
  if (!saved) return null;

  if (saved.token.startsWith('local:')) {
    return {
      ...saved,
      prefs: readCachedUserPrefs(saved.nickname) ?? saved.prefs ?? {},
      offline: true,
    };
  }

  const httpUrl = normalizeHttpUrl(serverUrl);
  try {
    const resp = await fetchWithTimeout(
      `${httpUrl}/api/auth/me`,
      {
        headers: { Authorization: `Bearer ${saved.token}` },
      },
      4500,
    );

    if (resp.status === 401) {
      logoutAccount();
      return null;
    }

    if (!resp.ok) {
      return saved;
    }

    const data = (await resp.json()) as {
      ok?: boolean;
      user?: { nickname?: string; prefs?: Record<string, unknown> };
    };
    if (!data.ok || !data.user?.nickname) return saved;

    const mergedPrefs = {
      ...(readCachedUserPrefs(data.user.nickname) ?? {}),
      ...(data.user.prefs ?? {}),
    };
    const refreshed: AuthSession = {
      token: saved.token,
      nickname: data.user.nickname,
      prefs: mergedPrefs,
      offline: false,
    };
    saveSession(refreshed);
    return refreshed;
  } catch {
    return {
      ...saved,
      prefs: readCachedUserPrefs(saved.nickname) ?? saved.prefs ?? {},
      offline: true,
    };
  }
}

export async function syncPrefsToAccount(
  serverUrl: string,
  prefs: Record<string, unknown>,
): Promise<void> {
  const session = getSavedAuthSession();
  if (!session) return;

  writeCachedUserPrefs(session.nickname, prefs);
  saveSession({
    ...session,
    prefs: { ...(session.prefs ?? {}), ...prefs },
  });

  if (session.token.startsWith('local:')) return;

  const httpUrl = normalizeHttpUrl(serverUrl);
  try {
    await fetchWithTimeout(
      `${httpUrl}/api/auth/prefs`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({ prefs }),
      },
      4500,
    );
  } catch {
    // Offline — cached locally in apex26_user_prefs_<nick>
  }
}
