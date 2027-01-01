import { ArraySchema, MapSchema, Schema, defineTypes } from '@colyseus/schema';

export type RoomPhase = 'lobby' | 'racing' | 'finished';

export class PlayerState extends Schema {
  declare sessionId: string;
  declare name: string;
  declare teamId: string;
  declare vehicleClass: string;
  declare ready: boolean;

  declare x: number;
  declare y: number;
  declare z: number;
  declare qx: number;
  declare qy: number;
  declare qz: number;
  declare qw: number;

  declare speedKmh: number;
  declare gear: number;
  declare steerRad: number;
  declare wheelSpin: number;

  declare lap: number;
  declare finished: boolean;
  declare lapTimeMs: number;
  declare bestLapMs: number;
  declare frontWingDetached: boolean;
  declare rearWingDetached: boolean;

  constructor() {
    super();
    this.sessionId = '';
    this.name = '';
    this.teamId = 'kizil-oklar';
    this.vehicleClass = 'af26';
    this.ready = false;
    this.x = 0;
    this.y = 0;
    this.z = 0;
    this.qx = 0;
    this.qy = 0;
    this.qz = 0;
    this.qw = 1;
    this.speedKmh = 0;
    this.gear = 1;
    this.steerRad = 0;
    this.wheelSpin = 0;
    this.lap = 1;
    this.finished = false;
    this.lapTimeMs = 0;
    this.bestLapMs = 0;
    this.frontWingDetached = false;
    this.rearWingDetached = false;
  }
}

defineTypes(PlayerState, {
  sessionId: 'string',
  name: 'string',
  teamId: 'string',
  vehicleClass: 'string',
  ready: 'boolean',
  x: 'float32',
  y: 'float32',
  z: 'float32',
  qx: 'float32',
  qy: 'float32',
  qz: 'float32',
  qw: 'float32',
  speedKmh: 'float32',
  gear: 'int8',
  steerRad: 'float32',
  wheelSpin: 'float32',
  lap: 'uint8',
  finished: 'boolean',
  lapTimeMs: 'uint32',
  bestLapMs: 'uint32',
  frontWingDetached: 'boolean',
  rearWingDetached: 'boolean',
});

export class ChatMessage extends Schema {
  declare sender: string;
  declare text: string;
  declare timestamp: number;

  constructor() {
    super();
    this.sender = '';
    this.text = '';
    this.timestamp = 0;
  }
}

defineTypes(ChatMessage, {
  sender: 'string',
  text: 'string',
  timestamp: 'float64',
});

export class RaceState extends Schema {
  declare roomCode: string;
  declare phase: RoomPhase;
  declare hostSessionId: string;
  declare circuitId: string;
  declare weather: string;
  declare vehicleClass: string;
  declare totalLaps: number;
  declare aiCount: number;
  declare aiDifficulty: string;
  declare damageEnabled: boolean;
  declare penaltiesEnabled: boolean;
  declare tireWearEnabled: boolean;
  declare collisionsEnabled: boolean;
  declare players: MapSchema<PlayerState>;
  declare chat: ArraySchema<ChatMessage>;

  constructor() {
    super();
    this.roomCode = '';
    this.phase = 'lobby';
    this.hostSessionId = '';
    this.circuitId = 'it-1922';
    this.weather = 'day';
    this.vehicleClass = 'af26';
    this.totalLaps = 5;
    this.aiCount = 4;
    this.aiDifficulty = 'normal';
    this.damageEnabled = true;
    this.penaltiesEnabled = true;
    this.tireWearEnabled = true;
    this.collisionsEnabled = true;
    this.players = new MapSchema<PlayerState>();
    this.chat = new ArraySchema<ChatMessage>();
  }
}

defineTypes(RaceState, {
  roomCode: 'string',
  phase: 'string',
  hostSessionId: 'string',
  circuitId: 'string',
  weather: 'string',
  vehicleClass: 'string',
  totalLaps: 'uint8',
  aiCount: 'uint8',
  aiDifficulty: 'string',
  damageEnabled: 'boolean',
  penaltiesEnabled: 'boolean',
  tireWearEnabled: 'boolean',
  collisionsEnabled: 'boolean',
  players: { map: PlayerState },
  chat: [ChatMessage],
});
