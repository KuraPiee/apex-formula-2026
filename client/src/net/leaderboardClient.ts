export const NICKNAME_STORAGE_KEY = 'apex26_nickname_v1';
const LOCAL_BOARD_STORAGE_KEY = 'apex26_local_leaderboard_v1';

export interface LeaderboardEntry {
  rank: number;
  nickname: string;
  teamId: string;
  vehicleClass: string;
  lapTimeMs: number;
  penaltiesSec: number;
  totalTimeMs: number;
  gapMs: number;
  updatedAt: number;
  isBenchmark?: boolean;
}

export interface SubmitLapInput {
  nickname: string;
  circuitId: string;
  vehicleClass: string;
  teamId: string;
  lapTimeMs: number;
  penaltiesSec: number;
}

interface LocalRecord {
  nickname: string;
  circuitId: string;
  vehicleClass: string;
  teamId: string;
  lapTimeMs: number;
  penaltiesSec: number;
  totalTimeMs: number;
  updatedAt: number;
}

const BENCHMARK_DRIVERS: ReadonlyArray<{ nickname: string; teamId: string; offsetMs: number }> = [
  { nickname: 'K. Demir', teamId: 'kizil-oklar', offsetMs: 0 },
  { nickname: 'M. Lindholm', teamId: 'borealis', offsetMs: 420 },
  { nickname: 'M. Conti', teamId: 'alabaster', offsetMs: 890 },
  { nickname: 'A. Kaya', teamId: 'solstice', offsetMs: 1380 },
  { nickname: 'K. Takahashi', teamId: 'obsidian', offsetMs: 1940 },
  { nickname: 'D. Navarro', teamId: 'valerian', offsetMs: 2650 },
];

const CLASS_BASE_MS: Readonly<Record<string, number>> = {
  af26: 84_500,
  classic_v8: 83_400,
  classic_v10: 82_200,
  classic_v12: 86_900,
  electric_fe: 95_400,
  safety_gt: 102_500,
};

function normalizeHttpUrl(serverUrl: string): string {
  const trimmed = serverUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return 'http://localhost:2567';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('wss://')) return `https://${trimmed.slice('wss://'.length)}`;
  if (trimmed.startsWith('ws://')) return `http://${trimmed.slice('ws://'.length)}`;
  return `http://${trimmed}`;
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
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

function loadLocalRecords(): Record<string, LocalRecord> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(LOCAL_BOARD_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, LocalRecord>) : {};
  } catch {
    return {};
  }
}

function saveLocalRecords(records: Record<string, LocalRecord>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_BOARD_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // ignore storage quota errors
  }
}

function upsertLocalRecord(entry: SubmitLapInput): boolean {
  const nick = entry.nickname.trim();
  const lapMs = Math.round(entry.lapTimeMs);
  const penSec = Math.max(0, Math.round(entry.penaltiesSec));
  const totalTimeMs = lapMs + penSec * 1000;
  if (!nick || !Number.isFinite(lapMs) || lapMs < 10_000) return false;

  const records = loadLocalRecords();
  const key = `${nick.toLowerCase()}::${entry.circuitId}::${entry.vehicleClass}`;
  const existing = records[key];
  if (!existing || totalTimeMs < existing.totalTimeMs) {
    records[key] = {
      nickname: nick,
      circuitId: entry.circuitId,
      vehicleClass: entry.vehicleClass,
      teamId: entry.teamId,
      lapTimeMs: lapMs,
      penaltiesSec: penSec,
      totalTimeMs,
      updatedAt: Date.now(),
    };
    saveLocalRecords(records);
    return true;
  }
  return false;
}

function buildBenchmarkRecords(circuitId: string, vehicleClass: string): LocalRecord[] {
  const baseClassMs = CLASS_BASE_MS[vehicleClass] ?? CLASS_BASE_MS.af26;
  const jitter = (hashString(circuitId) % 18_000) - 4_500;
  const poleMs = Math.max(62_000, Math.round(baseClassMs + jitter));
  return BENCHMARK_DRIVERS.map((drv, idx) => {
    const lapTimeMs = poleMs + drv.offsetMs + ((hashString(circuitId + drv.nickname) % 380) | 0);
    return {
      nickname: drv.nickname,
      circuitId,
      vehicleClass,
      teamId: drv.teamId,
      lapTimeMs,
      penaltiesSec: 0,
      totalTimeMs: lapTimeMs,
      updatedAt: Date.now() - (BENCHMARK_DRIVERS.length - idx) * 86_400_000,
    };
  });
}

function rankRecords(records: LocalRecord[], benchmarkSet: Set<string>): LeaderboardEntry[] {
  const sorted = [...records].sort((a, b) => {
    if (a.totalTimeMs !== b.totalTimeMs) return a.totalTimeMs - b.totalTimeMs;
    return a.updatedAt - b.updatedAt;
  });
  const leaderMs = sorted[0]?.totalTimeMs ?? 0;
  return sorted.map((r, i) => ({
    rank: i + 1,
    nickname: r.nickname,
    teamId: r.teamId,
    vehicleClass: r.vehicleClass,
    lapTimeMs: r.lapTimeMs,
    penaltiesSec: r.penaltiesSec,
    totalTimeMs: r.totalTimeMs,
    gapMs: r.totalTimeMs - leaderMs,
    updatedAt: r.updatedAt,
    isBenchmark: benchmarkSet.has(r.nickname.toLowerCase()),
  }));
}

export function getSavedNickname(): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const value = localStorage.getItem(NICKNAME_STORAGE_KEY)?.trim();
    return value && value.length >= 3 ? value : null;
  } catch {
    return null;
  }
}

export function saveNickname(nick: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const cleaned = nick.trim().replace(/\s+/g, ' ').slice(0, 18);
    if (cleaned) localStorage.setItem(NICKNAME_STORAGE_KEY, cleaned);
  } catch {
    // ignore storage errors
  }
}

export async function registerNickname(
  serverUrl: string,
  nickname: string,
): Promise<{ ok: boolean; nickname: string; offline?: boolean; error?: string }> {
  const cleaned = nickname.trim().replace(/\s+/g, ' ');
  if (cleaned.length < 3 || cleaned.length > 18) {
    return {
      ok: false,
      nickname: cleaned,
      error: 'Kullanıcı adı 3–18 karakter arasında olmalıdır.',
    };
  }
  if (!/^[\p{L}\p{N} _-]+$/u.test(cleaned)) {
    return {
      ok: false,
      nickname: cleaned,
      error: 'Kullanıcı adı sadece harf, rakam, boşluk, "_" ve "-" içerebilir.',
    };
  }

  saveNickname(cleaned);
  const httpUrl = normalizeHttpUrl(serverUrl);

  try {
    const resp = await fetchWithTimeout(
      `${httpUrl}/api/auth/register`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: cleaned }),
      },
      3500,
    );

    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      nickname?: string;
      error?: string;
    };

    if (!resp.ok) {
      return {
        ok: false,
        nickname: cleaned,
        error: data.error || 'Kayıt sunucu tarafından reddedildi.',
      };
    }

    const finalNick = data.nickname || cleaned;
    saveNickname(finalNick);
    return { ok: true, nickname: finalNick, offline: false };
  } catch {
    return { ok: true, nickname: cleaned, offline: true };
  }
}

export async function submitLapTime(
  serverUrl: string,
  entry: SubmitLapInput,
): Promise<{ ok: boolean; offline?: boolean; improved?: boolean; rank?: number }> {
  const improvedLocal = upsertLocalRecord(entry);
  const httpUrl = normalizeHttpUrl(serverUrl);

  try {
    const resp = await fetchWithTimeout(
      `${httpUrl}/api/leaderboard/submit`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry),
      },
      3500,
    );

    if (!resp.ok) {
      return { ok: true, offline: true, improved: improvedLocal };
    }

    const data = (await resp.json()) as {
      ok?: boolean;
      improved?: boolean;
      rank?: number;
    };
    return {
      ok: Boolean(data.ok ?? true),
      offline: false,
      improved: data.improved,
      rank: data.rank,
    };
  } catch {
    return { ok: true, offline: true, improved: improvedLocal };
  }
}

export async function fetchLeaderboard(
  serverUrl: string,
  circuitId: string,
  vehicleClass: string,
): Promise<{ entries: LeaderboardEntry[]; source: 'server' | 'local' }> {
  const httpUrl = normalizeHttpUrl(serverUrl);

  try {
    const qs = new URLSearchParams({ circuitId, vehicleClass, limit: '50' });
    const resp = await fetchWithTimeout(`${httpUrl}/api/leaderboard?${qs.toString()}`, {}, 3000);
    if (resp.ok) {
      const data = (await resp.json()) as { entries?: LeaderboardEntry[] };
      if (Array.isArray(data.entries)) {
        return { entries: data.entries, source: 'server' };
      }
    }
  } catch {
    // Fall back to local cache + benchmark AI times
  }

  const localMap = loadLocalRecords();
  const userRecords = Object.values(localMap).filter(
    (r) => r.circuitId === circuitId && r.vehicleClass === vehicleClass,
  );
  const benchmarks = buildBenchmarkRecords(circuitId, vehicleClass);
  const benchNames = new Set<string>();
  const combined: LocalRecord[] = [...userRecords];
  const existingNames = new Set(userRecords.map((r) => r.nickname.toLowerCase()));

  for (const b of benchmarks) {
    if (!existingNames.has(b.nickname.toLowerCase())) {
      benchNames.add(b.nickname.toLowerCase());
      combined.push(b);
    }
  }

  return { entries: rankRecords(combined, benchNames), source: 'local' };
}
