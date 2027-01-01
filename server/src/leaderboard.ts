import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../data');
const DATA_FILE = path.join(DATA_DIR, 'leaderboard.json');

const ALLOWED_CLASSES = new Set([
  'af26',
  'classic_v8',
  'classic_v10',
  'classic_v12',
  'electric_fe',
  'safety_gt',
]);
const NICKNAME_REGEX = /^[\p{L}\p{N} _-]+$/u;

export interface RegisteredPlayer {
  nickname: string;
  createdAt: number;
  totalRaces: number;
  wins: number;
}

export interface StoredLapRecord {
  nickname: string;
  circuitId: string;
  vehicleClass: string;
  teamId: string;
  lapTimeMs: number;
  penaltiesSec: number;
  totalTimeMs: number;
  updatedAt: number;
}

export interface RankedLeaderboardEntry {
  rank: number;
  nickname: string;
  teamId: string;
  vehicleClass: string;
  lapTimeMs: number;
  penaltiesSec: number;
  totalTimeMs: number;
  gapMs: number;
  updatedAt: number;
}

export interface SubmitLapPayload {
  nickname: string;
  circuitId: string;
  vehicleClass?: string;
  teamId?: string;
  lapTimeMs: number;
  penaltiesSec?: number;
}

interface LeaderboardStoreData {
  players: Record<string, RegisteredPlayer>;
  records: Record<string, StoredLapRecord>;
}

function emptyStore(): LeaderboardStoreData {
  return { players: {}, records: {} };
}

function normalizeNickKey(nick: string): string {
  return nick.trim().toLocaleLowerCase('tr-TR');
}

function makeRecordKey(nickKey: string, circuitId: string, vehicleClass: string): string {
  return `${nickKey}::${circuitId}::${vehicleClass}`;
}

export function validateNickname(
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

class LeaderboardStore {
  private data: LeaderboardStoreData = emptyStore();
  private loaded = false;

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (fs.existsSync(DATA_FILE)) {
        const raw = fs.readFileSync(DATA_FILE, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<LeaderboardStoreData>;
        this.data = {
          players: parsed.players && typeof parsed.players === 'object' ? parsed.players : {},
          records: parsed.records && typeof parsed.records === 'object' ? parsed.records : {},
        };
      }
    } catch (err) {
      console.warn('[Leaderboard] failed to load JSON, starting fresh:', err);
      this.data = emptyStore();
    }
  }

  private persist(): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmpPath = `${DATA_FILE}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.data, null, 2), 'utf-8');
      fs.renameSync(tmpPath, DATA_FILE);
    } catch (err) {
      console.error('[Leaderboard] failed to persist JSON:', err);
    }
  }

  registerPlayer(
    rawNickname: unknown,
  ): { ok: true; player: RegisteredPlayer; isNew: boolean } | { ok: false; error: string } {
    this.ensureLoaded();
    const check = validateNickname(rawNickname);
    if (!check.ok) return check;

    const key = normalizeNickKey(check.nickname);
    const existing = this.data.players[key];
    if (existing) {
      return { ok: true, player: existing, isNew: false };
    }

    const player: RegisteredPlayer = {
      nickname: check.nickname,
      createdAt: Date.now(),
      totalRaces: 0,
      wins: 0,
    };
    this.data.players[key] = player;
    this.persist();
    return { ok: true, player, isNew: true };
  }

  submitLap(
    payload: SubmitLapPayload,
  ):
    | { ok: true; improved: boolean; record: StoredLapRecord; rank: number }
    | { ok: false; error: string } {
    this.ensureLoaded();
    const nickCheck = validateNickname(payload.nickname);
    if (!nickCheck.ok) return nickCheck;

    const circuitId =
      typeof payload.circuitId === 'string' ? payload.circuitId.trim().slice(0, 32) : '';
    if (!circuitId) {
      return { ok: false, error: 'Geçersiz pist kimliği.' };
    }

    const vehicleClass =
      typeof payload.vehicleClass === 'string' && ALLOWED_CLASSES.has(payload.vehicleClass)
        ? payload.vehicleClass
        : 'af26';

    const teamId =
      typeof payload.teamId === 'string' && payload.teamId.trim()
        ? payload.teamId.trim().slice(0, 32)
        : 'kizil-oklar';

    const lapTimeMs = Number(payload.lapTimeMs);
    if (!Number.isFinite(lapTimeMs) || lapTimeMs < 10_000 || lapTimeMs > 3_600_000) {
      return { ok: false, error: 'Geçersiz tur süresi (10 sn – 60 dk arası olmalıdır).' };
    }

    const rawPenalties = Number(payload.penaltiesSec ?? 0);
    const penaltiesSec = Number.isFinite(rawPenalties)
      ? Math.max(0, Math.min(600, Math.round(rawPenalties)))
      : 0;

    const roundedLapMs = Math.round(lapTimeMs);
    const totalTimeMs = roundedLapMs + penaltiesSec * 1000;
    const nickKey = normalizeNickKey(nickCheck.nickname);

    // Ensure profile exists & track race count
    if (!this.data.players[nickKey]) {
      this.data.players[nickKey] = {
        nickname: nickCheck.nickname,
        createdAt: Date.now(),
        totalRaces: 0,
        wins: 0,
      };
    }
    this.data.players[nickKey].totalRaces += 1;

    const recKey = makeRecordKey(nickKey, circuitId, vehicleClass);
    const existing = this.data.records[recKey];
    let improved = false;
    let activeRecord: StoredLapRecord;

    if (!existing || totalTimeMs < existing.totalTimeMs) {
      activeRecord = {
        nickname: this.data.players[nickKey].nickname,
        circuitId,
        vehicleClass,
        teamId,
        lapTimeMs: roundedLapMs,
        penaltiesSec,
        totalTimeMs,
        updatedAt: Date.now(),
      };
      this.data.records[recKey] = activeRecord;
      improved = true;
    } else {
      activeRecord = existing;
    }

    this.persist();

    const board = this.getLeaderboard(circuitId, vehicleClass, 200);
    const found = board.find((e) => normalizeNickKey(e.nickname) === nickKey);
    return {
      ok: true,
      improved,
      record: activeRecord,
      rank: found ? found.rank : board.length,
    };
  }

  getLeaderboard(
    circuitId: string,
    vehicleClass?: string,
    limit = 50,
  ): RankedLeaderboardEntry[] {
    this.ensureLoaded();
    const cleanCircuit = circuitId.trim();
    const cleanClass = vehicleClass?.trim();
    const filterClass = cleanClass && cleanClass !== 'all' ? cleanClass : undefined;
    const maxItems = Math.max(1, Math.min(200, Math.floor(Number.isFinite(limit) ? limit : 50)));

    const matching = Object.values(this.data.records).filter((rec) => {
      if (rec.circuitId !== cleanCircuit) return false;
      if (filterClass && rec.vehicleClass !== filterClass) return false;
      return true;
    });

    matching.sort((a, b) => {
      if (a.totalTimeMs !== b.totalTimeMs) return a.totalTimeMs - b.totalTimeMs;
      return a.updatedAt - b.updatedAt;
    });

    const sliced = matching.slice(0, maxItems);
    const leaderMs = sliced[0]?.totalTimeMs ?? 0;

    return sliced.map((rec, idx) => ({
      rank: idx + 1,
      nickname: rec.nickname,
      teamId: rec.teamId,
      vehicleClass: rec.vehicleClass,
      lapTimeMs: rec.lapTimeMs,
      penaltiesSec: rec.penaltiesSec,
      totalTimeMs: rec.totalTimeMs,
      gapMs: rec.totalTimeMs - leaderMs,
      updatedAt: rec.updatedAt,
    }));
  }
}

export const leaderboardStore = new LeaderboardStore();
export const registerPlayer = (nickname: unknown) => leaderboardStore.registerPlayer(nickname);
export const submitLap = (payload: SubmitLapPayload) => leaderboardStore.submitLap(payload);
export const getLeaderboard = (circuitId: string, vehicleClass?: string, limit = 50) =>
  leaderboardStore.getLeaderboard(circuitId, vehicleClass, limit);
