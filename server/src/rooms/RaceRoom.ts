import { Room } from 'colyseus';
import type { Client } from 'colyseus';
import { ChatMessage, PlayerState, RaceState } from '../schema/RaceState.js';
import type { RoomPhase } from '../schema/RaceState.js';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;
const MAX_CHAT_MESSAGES = 50;
const MAX_CHAT_LENGTH = 240;
const RECONNECT_WINDOW_SEC = 20;

const ALLOWED_WEATHERS = new Set(['day', 'sunset', 'night', 'rain']);
const ALLOWED_CLASSES = new Set([
  'af26',
  'classic_v8',
  'classic_v10',
  'classic_v12',
  'electric_fe',
  'safety_gt',
]);
const ALLOWED_DIFFICULTIES = new Set(['easy', 'normal', 'hard']);

const activeRoomCodes = new Set<string>();

function generateUniqueRoomCode(): string {
  for (let attempt = 0; attempt < 200; attempt++) {
    let code = '';
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
      const idx = Math.floor(Math.random() * ROOM_CODE_ALPHABET.length);
      code += ROOM_CODE_ALPHABET[idx];
    }
    if (!activeRoomCodes.has(code)) {
      activeRoomCodes.add(code);
      return code;
    }
  }
  const fallback = `${Date.now().toString(36).toUpperCase()}ABCDEF`.slice(-ROOM_CODE_LENGTH);
  activeRoomCodes.add(fallback);
  return fallback;
}

function sanitizeString(value: unknown, fallback: string, maxLen: number): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export interface RaceRoomMetadata {
  roomCode: string;
  phase: RoomPhase;
  circuitId: string;
  weather: string;
  vehicleClass: string;
  totalLaps: number;
  aiCount: number;
  aiDifficulty: string;
  damageEnabled: boolean;
  penaltiesEnabled: boolean;
  tireWearEnabled: boolean;
  collisionsEnabled: boolean;
}

export interface CreateRaceRoomOptions {
  name?: string;
  teamId?: string;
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
}

export interface CarStatePayload {
  x?: number;
  y?: number;
  z?: number;
  qx?: number;
  qy?: number;
  qz?: number;
  qw?: number;
  speedKmh?: number;
  gear?: number;
  steerRad?: number;
  wheelSpin?: number;
  lap?: number;
  finished?: boolean;
  lapTimeMs?: number;
  bestLapMs?: number;
  frontWingDetached?: boolean;
  rearWingDetached?: boolean;
}

export interface LobbySettingsPayload {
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
}

export class RaceRoom extends Room<RaceState, RaceRoomMetadata> {
  override maxClients = 20;
  private roomCode = '';

  override onCreate(options: CreateRaceRoomOptions = {}): void {
    this.roomCode = generateUniqueRoomCode();
    this.setPatchRate(50); // 20 Hz state snapshots

    const state = new RaceState();
    state.roomCode = this.roomCode;
    state.phase = 'lobby';
    state.circuitId = sanitizeString(options.circuitId, 'it-1922', 32);
    state.weather =
      typeof options.weather === 'string' && ALLOWED_WEATHERS.has(options.weather)
        ? options.weather
        : 'day';
    state.vehicleClass =
      typeof options.vehicleClass === 'string' && ALLOWED_CLASSES.has(options.vehicleClass)
        ? options.vehicleClass
        : 'af26';
    state.totalLaps = clampInt(options.totalLaps, 1, 70, 5);
    state.aiCount = clampInt(options.aiCount, 0, 7, 4);
    state.aiDifficulty =
      typeof options.aiDifficulty === 'string' && ALLOWED_DIFFICULTIES.has(options.aiDifficulty)
        ? options.aiDifficulty
        : 'normal';
    state.damageEnabled =
      typeof options.damageEnabled === 'boolean' ? options.damageEnabled : true;
    state.penaltiesEnabled =
      typeof options.penaltiesEnabled === 'boolean' ? options.penaltiesEnabled : true;
    state.tireWearEnabled =
      typeof options.tireWearEnabled === 'boolean' ? options.tireWearEnabled : true;
    state.collisionsEnabled =
      typeof options.collisionsEnabled === 'boolean' ? options.collisionsEnabled : true;
    this.setState(state);

    this.syncMetadata();
    this.registerHandlers();
    this.appendChat('SİSTEM', `Oda kuruldu. Kod: ${this.roomCode}`);
    console.log(`[RaceRoom] created ${this.roomId} (code=${this.roomCode})`);
  }

  override onJoin(client: Client, options: CreateRaceRoomOptions = {}): void {
    const player = new PlayerState();
    player.sessionId = client.sessionId;
    const defaultName = `Pilot ${this.state.players.size + 1}`;
    player.name = sanitizeString(options.name, defaultName, 24);
    player.teamId = sanitizeString(options.teamId, 'kizil-oklar', 32);
    player.vehicleClass =
      typeof options.vehicleClass === 'string' && ALLOWED_CLASSES.has(options.vehicleClass)
        ? options.vehicleClass
        : this.state.vehicleClass;
    player.ready = false;
    player.qw = 1;
    player.lap = 1;

    this.state.players.set(client.sessionId, player);

    if (!this.state.hostSessionId || !this.state.players.has(this.state.hostSessionId)) {
      this.state.hostSessionId = client.sessionId;
    }

    this.appendChat('SİSTEM', `${player.name} odaya katıldı.`);
    this.syncMetadata();
  }

  override async onLeave(client: Client, consented: boolean): Promise<void> {
    const player = this.state.players.get(client.sessionId);
    const displayName = player?.name || 'Pilot';

    if (!consented) {
      try {
        this.appendChat('SİSTEM', `${displayName} bağlantısı koptu (20 sn bekleniyor).`);
        await this.allowReconnection(client, RECONNECT_WINDOW_SEC);
        this.appendChat('SİSTEM', `${displayName} yeniden bağlandı.`);
        return;
      } catch {
        // Reconnection window expired — proceed to remove player.
      }
    }

    this.state.players.delete(client.sessionId);
    this.appendChat('SİSTEM', `${displayName} odadan ayrıldı.`);

    if (this.state.hostSessionId === client.sessionId) {
      const nextHost = this.state.players.keys().next().value;
      this.state.hostSessionId = typeof nextHost === 'string' ? nextHost : '';
      if (this.state.hostSessionId) {
        const nextPlayer = this.state.players.get(this.state.hostSessionId);
        if (nextPlayer) {
          this.appendChat('SİSTEM', `${nextPlayer.name} yeni oda sahibi (Host) oldu.`);
        }
      }
    }

    this.syncMetadata();
  }

  override onDispose(): void {
    if (this.roomCode) {
      activeRoomCodes.delete(this.roomCode);
    }
    console.log(`[RaceRoom] disposed ${this.roomId} (code=${this.roomCode})`);
  }

  private registerHandlers(): void {
    this.onMessage('chat', (client, payload: { text?: unknown } | undefined) => {
      const player = this.state.players.get(client.sessionId);
      const text = sanitizeString(payload?.text, '', MAX_CHAT_LENGTH);
      if (!player || !text) return;
      this.appendChat(player.name, text);
    });

    this.onMessage('set_ready', (client, payload: { ready?: unknown } | undefined) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      player.ready = Boolean(payload?.ready);
    });

    this.onMessage(
      'set_player_car',
      (client, payload: { vehicleClass?: unknown; teamId?: unknown } | undefined) => {
        if (this.state.phase !== 'lobby' || !payload) return;
        const player = this.state.players.get(client.sessionId);
        if (!player) return;

        if (
          typeof payload.vehicleClass === 'string' &&
          ALLOWED_CLASSES.has(payload.vehicleClass)
        ) {
          player.vehicleClass = payload.vehicleClass;
        }
        if (typeof payload.teamId === 'string' && payload.teamId.trim()) {
          player.teamId = payload.teamId.trim().slice(0, 32);
        }
      },
    );

    this.onMessage('update_settings', (client, payload: LobbySettingsPayload | undefined) => {
      if (client.sessionId !== this.state.hostSessionId || !payload) return;
      if (this.state.phase !== 'lobby') return;

      if (typeof payload.circuitId === 'string' && payload.circuitId.trim()) {
        this.state.circuitId = payload.circuitId.trim().slice(0, 32);
      }
      if (typeof payload.weather === 'string' && ALLOWED_WEATHERS.has(payload.weather)) {
        this.state.weather = payload.weather;
      }
      if (typeof payload.vehicleClass === 'string' && ALLOWED_CLASSES.has(payload.vehicleClass)) {
        this.state.vehicleClass = payload.vehicleClass;
      }
      if (payload.totalLaps !== undefined) {
        this.state.totalLaps = clampInt(payload.totalLaps, 1, 70, this.state.totalLaps);
      }
      if (payload.aiCount !== undefined) {
        this.state.aiCount = clampInt(payload.aiCount, 0, 7, this.state.aiCount);
      }
      if (
        typeof payload.aiDifficulty === 'string' &&
        ALLOWED_DIFFICULTIES.has(payload.aiDifficulty)
      ) {
        this.state.aiDifficulty = payload.aiDifficulty;
      }
      if (typeof payload.damageEnabled === 'boolean') {
        this.state.damageEnabled = payload.damageEnabled;
      }
      if (typeof payload.penaltiesEnabled === 'boolean') {
        this.state.penaltiesEnabled = payload.penaltiesEnabled;
      }
      if (typeof payload.tireWearEnabled === 'boolean') {
        this.state.tireWearEnabled = payload.tireWearEnabled;
      }
      if (typeof payload.collisionsEnabled === 'boolean') {
        this.state.collisionsEnabled = payload.collisionsEnabled;
      }

      this.syncMetadata();
    });

    this.onMessage('start_race', (client) => {
      if (client.sessionId !== this.state.hostSessionId) return;
      if (this.state.phase === 'racing') return;

      this.state.phase = 'racing';
      this.state.players.forEach((p) => {
        p.lap = 1;
        p.finished = false;
        p.lapTimeMs = 0;
        p.frontWingDetached = false;
        p.rearWingDetached = false;
        p.ready = false;
      });
      this.syncMetadata();

      const startConfig = {
        roomCode: this.roomCode,
        circuitId: this.state.circuitId,
        weather: this.state.weather,
        vehicleClass: this.state.vehicleClass,
        totalLaps: this.state.totalLaps,
        aiCount: this.state.aiCount,
        aiDifficulty: this.state.aiDifficulty,
        damageEnabled: this.state.damageEnabled,
        penaltiesEnabled: this.state.penaltiesEnabled,
        tireWearEnabled: this.state.tireWearEnabled,
        collisionsEnabled: this.state.collisionsEnabled,
        startedAt: Date.now(),
      };
      this.broadcast('race_start', startConfig);
      this.appendChat('SİSTEM', 'Yarış başlıyor!');
    });

    this.onMessage('return_to_lobby', (client) => {
      if (client.sessionId !== this.state.hostSessionId) return;
      this.state.phase = 'lobby';
      this.state.players.forEach((p) => {
        p.ready = false;
        p.finished = false;
        p.lap = 1;
        p.lapTimeMs = 0;
      });
      this.syncMetadata();
      this.appendChat('SİSTEM', 'Lobiye dönüldü.');
    });

    this.onMessage('car_state', (client, payload: CarStatePayload | undefined) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload) return;

      player.x = finiteOr(payload.x, player.x);
      player.y = finiteOr(payload.y, player.y);
      player.z = finiteOr(payload.z, player.z);
      player.qx = finiteOr(payload.qx, player.qx);
      player.qy = finiteOr(payload.qy, player.qy);
      player.qz = finiteOr(payload.qz, player.qz);
      player.qw = finiteOr(payload.qw, player.qw);

      player.speedKmh = finiteOr(payload.speedKmh, player.speedKmh);
      player.gear = clampInt(payload.gear, -1, 10, player.gear);
      player.steerRad = finiteOr(payload.steerRad, player.steerRad);
      player.wheelSpin = finiteOr(payload.wheelSpin, player.wheelSpin);

      if (payload.lap !== undefined) {
        player.lap = clampInt(payload.lap, 1, 99, player.lap);
      }
      if (payload.lapTimeMs !== undefined) {
        player.lapTimeMs = clampInt(payload.lapTimeMs, 0, 86_400_000, player.lapTimeMs);
      }
      if (payload.bestLapMs !== undefined) {
        player.bestLapMs = clampInt(payload.bestLapMs, 0, 86_400_000, player.bestLapMs);
      }
      if (typeof payload.frontWingDetached === 'boolean') {
        player.frontWingDetached = payload.frontWingDetached;
      }
      if (typeof payload.rearWingDetached === 'boolean') {
        player.rearWingDetached = payload.rearWingDetached;
      }

      if (typeof payload.finished === 'boolean' && payload.finished !== player.finished) {
        player.finished = payload.finished;
        if (player.finished && this.state.phase === 'racing') {
          this.appendChat('SİSTEM', `${player.name} yarışı tamamladı!`);
          let allFinished = this.state.players.size > 0;
          this.state.players.forEach((p) => {
            if (!p.finished) allFinished = false;
          });
          if (allFinished) {
            this.state.phase = 'finished';
            this.syncMetadata();
          }
        }
      }
    });
  }

  private appendChat(sender: string, text: string): void {
    const msg = new ChatMessage();
    msg.sender = sender;
    msg.text = text;
    msg.timestamp = Date.now();
    this.state.chat.push(msg);

    while (this.state.chat.length > MAX_CHAT_MESSAGES) {
      this.state.chat.shift();
    }

    this.broadcast('chat', {
      sender: msg.sender,
      text: msg.text,
      timestamp: msg.timestamp,
    });
  }

  private syncMetadata(): void {
    void this.setMetadata({
      roomCode: this.roomCode,
      phase: this.state.phase,
      circuitId: this.state.circuitId,
      weather: this.state.weather,
      vehicleClass: this.state.vehicleClass,
      totalLaps: this.state.totalLaps,
      aiCount: this.state.aiCount,
      aiDifficulty: this.state.aiDifficulty,
      damageEnabled: this.state.damageEnabled,
      penaltiesEnabled: this.state.penaltiesEnabled,
      tireWearEnabled: this.state.tireWearEnabled,
      collisionsEnabled: this.state.collisionsEnabled,
    });
  }
}
