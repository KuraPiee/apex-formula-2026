import { Client } from 'colyseus.js';
import type { Room } from 'colyseus.js';

export type RoomPhase = 'lobby' | 'racing' | 'finished';
export type AiDifficultySetting = 'easy' | 'normal' | 'hard';

export interface NetVec3 {
  x: number;
  y: number;
  z: number;
}

export interface NetQuat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface MultiplayerJoinOptions {
  name?: string;
  teamId?: string;
  circuitId?: string;
  weather?: string;
  vehicleClass?: string;
  totalLaps?: number;
  aiCount?: number;
  aiDifficulty?: AiDifficultySetting;
  damageEnabled?: boolean;
  penaltiesEnabled?: boolean;
  tireWearEnabled?: boolean;
  collisionsEnabled?: boolean;
}

export interface RoomSettingsPartial {
  circuitId?: string;
  weather?: string;
  vehicleClass?: string;
  totalLaps?: number;
  aiCount?: number;
  aiDifficulty?: AiDifficultySetting;
  damageEnabled?: boolean;
  penaltiesEnabled?: boolean;
  tireWearEnabled?: boolean;
  collisionsEnabled?: boolean;
}

export interface LocalCarNetState {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  speedKmh: number;
  gear: number;
  steerRad: number;
  wheelSpin: number;
  lap?: number;
  finished?: boolean;
  lapTimeMs?: number;
  bestLapMs?: number;
  frontWingDetached?: boolean;
  rearWingDetached?: boolean;
}

export interface NetPlayerSnapshot {
  sessionId: string;
  name: string;
  teamId: string;
  vehicleClass: string;
  ready: boolean;
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  speedKmh: number;
  gear: number;
  steerRad: number;
  wheelSpin: number;
  lap: number;
  finished: boolean;
  lapTimeMs: number;
  bestLapMs: number;
  frontWingDetached: boolean;
  rearWingDetached: boolean;
}

export interface NetChatMessage {
  sender: string;
  text: string;
  timestamp: number;
}

export interface RoomStateSnapshot {
  roomCode: string;
  phase: RoomPhase;
  hostSessionId: string;
  circuitId: string;
  weather: string;
  vehicleClass: string;
  totalLaps: number;
  aiCount: number;
  aiDifficulty: AiDifficultySetting;
  damageEnabled: boolean;
  penaltiesEnabled: boolean;
  tireWearEnabled: boolean;
  collisionsEnabled: boolean;
  players: NetPlayerSnapshot[];
  chat: NetChatMessage[];
}

export interface RaceStartConfig {
  roomCode: string;
  circuitId: string;
  weather: string;
  vehicleClass: string;
  totalLaps: number;
  aiCount: number;
  aiDifficulty: AiDifficultySetting;
  damageEnabled: boolean;
  penaltiesEnabled: boolean;
  tireWearEnabled: boolean;
  collisionsEnabled: boolean;
  startedAt: number;
}

export interface InterpolatedRemoteCar {
  sessionId: string;
  name: string;
  teamId: string;
  vehicleClass: string;
  pos: NetVec3;
  quat: NetQuat;
  speedKmh: number;
  gear: number;
  steerRad: number;
  wheelSpin: number;
  lap: number;
  finished: boolean;
  frontWingDetached: boolean;
  rearWingDetached: boolean;
}

interface RawRaceState {
  roomCode?: string;
  phase?: string;
  hostSessionId?: string;
  circuitId?: string;
  weather?: string;
  vehicleClass?: string;
  totalLaps?: number;
  aiCount?: number;
  aiDifficulty?: string;
  damageEnabled?: boolean;
  penaltiesEnabled?: boolean;
  tireWearEnabled?: boolean;
  collisionsEnabled?: boolean;
  players?: Map<string, Partial<NetPlayerSnapshot>> | Record<string, Partial<NetPlayerSnapshot>>;
  chat?: ArrayLike<Partial<NetChatMessage>>;
}

interface RemoteInterpEntry {
  pos: NetVec3;
  quat: NetQuat;
  speedKmh: number;
  steerRad: number;
  wheelSpin: number;
  initialized: boolean;
}

function normalizeWsUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return 'ws://localhost:2567';
  if (trimmed.startsWith('ws://') || trimmed.startsWith('wss://')) return trimmed;
  if (trimmed.startsWith('https://')) return `wss://${trimmed.slice('https://'.length)}`;
  if (trimmed.startsWith('http://')) return `ws://${trimmed.slice('http://'.length)}`;
  return `ws://${trimmed}`;
}

function wsUrlToHttpUrl(wsUrl: string): string {
  if (wsUrl.startsWith('wss://')) return `https://${wsUrl.slice('wss://'.length)}`;
  if (wsUrl.startsWith('ws://')) return `http://${wsUrl.slice('ws://'.length)}`;
  return wsUrl;
}

function slerpQuat(out: NetQuat, target: NetQuat, t: number): void {
  let tx = target.x;
  let ty = target.y;
  let tz = target.z;
  let tw = target.w;

  let dot = out.x * tx + out.y * ty + out.z * tz + out.w * tw;
  if (dot < 0) {
    dot = -dot;
    tx = -tx;
    ty = -ty;
    tz = -tz;
    tw = -tw;
  }

  let rx: number;
  let ry: number;
  let rz: number;
  let rw: number;

  if (dot > 0.9995) {
    rx = out.x + (tx - out.x) * t;
    ry = out.y + (ty - out.y) * t;
    rz = out.z + (tz - out.z) * t;
    rw = out.w + (tw - out.w) * t;
  } else {
    const theta0 = Math.acos(Math.min(1, Math.max(-1, dot)));
    const theta = theta0 * t;
    const sinTheta = Math.sin(theta);
    const sinTheta0 = Math.sin(theta0);
    const s0 = Math.cos(theta) - (dot * sinTheta) / sinTheta0;
    const s1 = sinTheta / sinTheta0;
    rx = s0 * out.x + s1 * tx;
    ry = s0 * out.y + s1 * ty;
    rz = s0 * out.z + s1 * tz;
    rw = s0 * out.w + s1 * tw;
  }

  const len = Math.hypot(rx, ry, rz, rw) || 1;
  out.x = rx / len;
  out.y = ry / len;
  out.z = rz / len;
  out.w = rw / len;
}

function toAiDifficulty(value: unknown): AiDifficultySetting {
  if (value === 'easy' || value === 'hard') return value;
  return 'normal';
}

function toRoomPhase(value: unknown): RoomPhase {
  if (value === 'racing' || value === 'finished') return value;
  return 'lobby';
}

function extractPlayers(raw: RawRaceState | undefined): NetPlayerSnapshot[] {
  const playersField = raw?.players;
  if (!playersField) return [];

  const list: NetPlayerSnapshot[] = [];
  const pushPlayer = (key: string, p: Partial<NetPlayerSnapshot> | undefined) => {
    if (!p) return;
    list.push({
      sessionId: typeof p.sessionId === 'string' && p.sessionId ? p.sessionId : key,
      name: typeof p.name === 'string' ? p.name : 'Pilot',
      teamId: typeof p.teamId === 'string' ? p.teamId : 'kizil-oklar',
      vehicleClass: typeof p.vehicleClass === 'string' ? p.vehicleClass : 'af26',
      ready: Boolean(p.ready),
      x: Number(p.x ?? 0),
      y: Number(p.y ?? 0),
      z: Number(p.z ?? 0),
      qx: Number(p.qx ?? 0),
      qy: Number(p.qy ?? 0),
      qz: Number(p.qz ?? 0),
      qw: Number(p.qw ?? 1),
      speedKmh: Number(p.speedKmh ?? 0),
      gear: Number(p.gear ?? 1),
      steerRad: Number(p.steerRad ?? 0),
      wheelSpin: Number(p.wheelSpin ?? 0),
      lap: Number(p.lap ?? 1),
      finished: Boolean(p.finished),
      lapTimeMs: Number(p.lapTimeMs ?? 0),
      bestLapMs: Number(p.bestLapMs ?? 0),
      frontWingDetached: Boolean(p.frontWingDetached),
      rearWingDetached: Boolean(p.rearWingDetached),
    });
  };

  if (typeof (playersField as { forEach?: unknown }).forEach === 'function') {
    (playersField as Map<string, Partial<NetPlayerSnapshot>>).forEach((value, key) => {
      pushPlayer(key, value);
    });
  } else {
    for (const [key, value] of Object.entries(playersField)) {
      pushPlayer(key, value);
    }
  }

  return list;
}

function extractChat(raw: RawRaceState | undefined): NetChatMessage[] {
  const chatField = raw?.chat;
  if (!chatField) return [];
  const list: NetChatMessage[] = [];
  for (let i = 0; i < chatField.length; i++) {
    const item = chatField[i];
    if (!item) continue;
    list.push({
      sender: typeof item.sender === 'string' ? item.sender : 'SİSTEM',
      text: typeof item.text === 'string' ? item.text : '',
      timestamp: Number(item.timestamp ?? Date.now()),
    });
  }
  return list;
}

export class MultiplayerClient {
  private room: Room | null = null;
  private snapshot: RoomStateSnapshot | null = null;
  private remoteInterp = new Map<string, RemoteInterpEntry>();
  private intentionalLeave = false;

  private stateListeners = new Set<(snapshot: RoomStateSnapshot) => void>();
  private raceStartListeners = new Set<(config: RaceStartConfig) => void>();
  private chatListeners = new Set<(msg: NetChatMessage) => void>();
  private disconnectListeners = new Set<(reason: string) => void>();

  get isConnected(): boolean {
    return this.room !== null;
  }

  get roomCode(): string {
    return this.snapshot?.roomCode ?? '';
  }

  get sessionId(): string {
    return this.room?.sessionId ?? '';
  }

  get isHost(): boolean {
    return Boolean(
      this.room && this.snapshot && this.snapshot.hostSessionId === this.room.sessionId,
    );
  }

  getSnapshot(): RoomStateSnapshot | null {
    return this.snapshot;
  }

  async hostRoom(
    serverUrl: string,
    options: MultiplayerJoinOptions = {},
  ): Promise<{ roomCode: string; sessionId: string }> {
    await this.leave();
    this.intentionalLeave = false;

    const wsUrl = normalizeWsUrl(serverUrl);
    const client = new Client(wsUrl);
    const room = await client.create('race', options);

    this.attachRoom(room);

    const code = await this.waitForRoomCode(room);
    return { roomCode: code, sessionId: room.sessionId };
  }

  async joinRoomByCode(
    serverUrl: string,
    roomCode: string,
    options: MultiplayerJoinOptions = {},
  ): Promise<{ roomCode: string; sessionId: string }> {
    const cleanCode = roomCode.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,8}$/.test(cleanCode)) {
      throw new Error('Geçersiz oda kodu. 6 haneli kod girin.');
    }

    await this.leave();
    this.intentionalLeave = false;

    const wsUrl = normalizeWsUrl(serverUrl);
    const httpUrl = wsUrlToHttpUrl(wsUrl);

    const resp = await fetch(`${httpUrl}/api/rooms/${encodeURIComponent(cleanCode)}`);
    if (!resp.ok) {
      let message = `Oda bulunamadı (${cleanCode}).`;
      try {
        const body = (await resp.json()) as { error?: string };
        if (body.error) message = body.error;
      } catch {
        // use default message
      }
      throw new Error(message);
    }

    const info = (await resp.json()) as { roomId: string; roomCode?: string };
    const client = new Client(wsUrl);
    const room = await client.joinById(info.roomId, options);

    this.attachRoom(room);

    const resolvedCode = info.roomCode?.toUpperCase() || (await this.waitForRoomCode(room));
    return { roomCode: resolvedCode, sessionId: room.sessionId };
  }

  sendChat(text: string): void {
    const trimmed = text.trim();
    if (!this.room || !trimmed) return;
    this.room.send('chat', { text: trimmed });
  }

  setReady(ready: boolean): void {
    if (!this.room) return;
    this.room.send('set_ready', { ready });
  }

  setPlayerCar(vehicleClass: string, teamId: string): void {
    if (!this.room) return;
    this.room.send('set_player_car', { vehicleClass, teamId });
  }

  updateSettings(partial: RoomSettingsPartial): void {
    if (!this.room) return;
    this.room.send('update_settings', partial);
  }

  startRace(): void {
    if (!this.room) return;
    this.room.send('start_race');
  }

  returnToLobby(): void {
    if (!this.room) return;
    this.room.send('return_to_lobby');
  }

  sendCarState(state: LocalCarNetState): void {
    if (!this.room) return;
    this.room.send('car_state', state);
  }

  async leave(): Promise<void> {
    const activeRoom = this.room;
    this.intentionalLeave = true;
    this.room = null;
    this.snapshot = null;
    this.remoteInterp.clear();

    if (activeRoom) {
      try {
        await activeRoom.leave(true);
      } catch {
        // ignore close errors
      }
    }
  }

  onStateChange(cb: (snapshot: RoomStateSnapshot) => void): () => void {
    this.stateListeners.add(cb);
    if (this.snapshot) cb(this.snapshot);
    return () => {
      this.stateListeners.delete(cb);
    };
  }

  onRaceStart(cb: (config: RaceStartConfig) => void): () => void {
    this.raceStartListeners.add(cb);
    return () => {
      this.raceStartListeners.delete(cb);
    };
  }

  onChat(cb: (msg: NetChatMessage) => void): () => void {
    this.chatListeners.add(cb);
    return () => {
      this.chatListeners.delete(cb);
    };
  }

  onDisconnected(cb: (reason: string) => void): () => void {
    this.disconnectListeners.add(cb);
    return () => {
      this.disconnectListeners.delete(cb);
    };
  }

  getInterpolatedRemotes(dt: number): InterpolatedRemoteCar[] {
    if (!this.snapshot || !this.room) return [];

    const clampedDt = Math.max(0.001, Math.min(dt, 0.1));
    const alpha = 1 - Math.exp(-12 * clampedDt);
    const localId = this.room.sessionId;
    const seen = new Set<string>();
    const results: InterpolatedRemoteCar[] = [];

    for (const p of this.snapshot.players) {
      if (p.sessionId === localId) continue;
      seen.add(p.sessionId);

      let entry = this.remoteInterp.get(p.sessionId);
      if (!entry) {
        entry = {
          pos: { x: p.x, y: p.y, z: p.z },
          quat: { x: p.qx, y: p.qy, z: p.qz, w: p.qw || 1 },
          speedKmh: p.speedKmh,
          steerRad: p.steerRad,
          wheelSpin: p.wheelSpin,
          initialized: true,
        };
        this.remoteInterp.set(p.sessionId, entry);
      } else {
        const distSq =
          (p.x - entry.pos.x) ** 2 + (p.y - entry.pos.y) ** 2 + (p.z - entry.pos.z) ** 2;
        if (distSq > 45 * 45) {
          // Teleport on large reset/respawn instead of flying across the circuit.
          entry.pos.x = p.x;
          entry.pos.y = p.y;
          entry.pos.z = p.z;
          entry.quat.x = p.qx;
          entry.quat.y = p.qy;
          entry.quat.z = p.qz;
          entry.quat.w = p.qw || 1;
          entry.speedKmh = p.speedKmh;
          entry.steerRad = p.steerRad;
          entry.wheelSpin = p.wheelSpin;
        } else {
          entry.pos.x += (p.x - entry.pos.x) * alpha;
          entry.pos.y += (p.y - entry.pos.y) * alpha;
          entry.pos.z += (p.z - entry.pos.z) * alpha;
          slerpQuat(entry.quat, { x: p.qx, y: p.qy, z: p.qz, w: p.qw || 1 }, alpha);
          entry.speedKmh += (p.speedKmh - entry.speedKmh) * alpha;
          entry.steerRad += (p.steerRad - entry.steerRad) * alpha;
          entry.wheelSpin += (p.wheelSpin - entry.wheelSpin) * alpha;
        }
      }

      results.push({
        sessionId: p.sessionId,
        name: p.name,
        teamId: p.teamId,
        vehicleClass: p.vehicleClass,
        pos: { x: entry.pos.x, y: entry.pos.y, z: entry.pos.z },
        quat: { x: entry.quat.x, y: entry.quat.y, z: entry.quat.z, w: entry.quat.w },
        speedKmh: entry.speedKmh,
        gear: p.gear,
        steerRad: entry.steerRad,
        wheelSpin: entry.wheelSpin,
        lap: p.lap,
        finished: p.finished,
        frontWingDetached: p.frontWingDetached,
        rearWingDetached: p.rearWingDetached,
      });
    }

    for (const key of this.remoteInterp.keys()) {
      if (!seen.has(key)) this.remoteInterp.delete(key);
    }

    return results;
  }

  private attachRoom(room: Room): void {
    this.room = room;

    const emitSnapshot = () => {
      const raw = room.state as RawRaceState | undefined;
      if (!raw) return;
      const snap: RoomStateSnapshot = {
        roomCode: typeof raw.roomCode === 'string' ? raw.roomCode : '',
        phase: toRoomPhase(raw.phase),
        hostSessionId: typeof raw.hostSessionId === 'string' ? raw.hostSessionId : '',
        circuitId: typeof raw.circuitId === 'string' ? raw.circuitId : 'it-1922',
        weather: typeof raw.weather === 'string' ? raw.weather : 'day',
        vehicleClass: typeof raw.vehicleClass === 'string' ? raw.vehicleClass : 'af26',
        totalLaps: Number(raw.totalLaps ?? 5),
        aiCount: Number(raw.aiCount ?? 4),
        aiDifficulty: toAiDifficulty(raw.aiDifficulty),
        damageEnabled: raw.damageEnabled !== false,
        penaltiesEnabled: raw.penaltiesEnabled !== false,
        tireWearEnabled: raw.tireWearEnabled !== false,
        collisionsEnabled: raw.collisionsEnabled !== false,
        players: extractPlayers(raw),
        chat: extractChat(raw),
      };
      this.snapshot = snap;
      this.stateListeners.forEach((cb) => cb(snap));
    };

    room.onStateChange(() => {
      emitSnapshot();
    });

    room.onMessage('race_start', (config: RaceStartConfig) => {
      this.raceStartListeners.forEach((cb) => cb(config));
    });

    room.onMessage('chat', (msg: NetChatMessage) => {
      this.chatListeners.forEach((cb) => cb(msg));
    });

    room.onLeave((code: number) => {
      const wasIntentional = this.intentionalLeave;
      if (this.room === room) {
        this.room = null;
        this.snapshot = null;
        this.remoteInterp.clear();
      }
      if (!wasIntentional) {
        const reason = `Sunucu bağlantısı kesildi (kod: ${code}).`;
        this.disconnectListeners.forEach((cb) => cb(reason));
      }
    });

    room.onError((code: number, message?: string) => {
      console.warn('[MultiplayerClient] room error:', code, message);
    });

    emitSnapshot();
  }

  private waitForRoomCode(room: Room, timeoutMs = 4000): Promise<string> {
    const existing = (room.state as RawRaceState | undefined)?.roomCode;
    if (existing) return Promise.resolve(existing);

    return new Promise((resolve) => {
      let settled = false;
      const cleanup = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          room.onStateChange.remove(listener);
        }
      };
      const listener = (state: unknown) => {
        const code = (state as RawRaceState | undefined)?.roomCode ?? '';
        if (code) {
          cleanup();
          resolve(code);
        }
      };
      const timer = setTimeout(() => {
        cleanup();
        resolve(this.snapshot?.roomCode ?? '');
      }, timeoutMs);

      room.onStateChange(listener);
    });
  }
}
