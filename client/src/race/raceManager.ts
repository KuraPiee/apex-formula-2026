import {
  type BuiltCircuit,
  type CarTelemetry,
  type TeamSpec,
  computeSectorProgress,
  projectOntoCircuit,
} from '@apex/shared';
import type { AiStandingSnapshot } from './aiDriver.js';

export type SessionMode = 'practice' | 'qualifying' | 'race';

export const SESSION_MODE_LABELS_TR: Record<SessionMode, string> = {
  practice: 'Antrenman',
  qualifying: 'Sıralama',
  race: 'Yarış',
};

export type RacePhase = 'idle' | 'countdown' | 'lights_out' | 'racing' | 'finished';

export interface SectorTiming {
  s1: number | null;
  s2: number | null;
  s3: number | null;
}

export interface StewardNotice {
  text: string;
  isPenalty: boolean;
  isBlackWhiteFlag?: boolean;
  timer: number;
}

export interface PenaltyLogEntry {
  reason: string;
  seconds: number;
  lap: number;
}

export interface StandingEntry {
  position: number;
  code: string;
  name: string;
  teamName: string;
  teamColor: string;
  driverNumber: number;
  isPlayer: boolean;
  totalProgress: number;
  gapText: string;
  finished: boolean;
  finishTimeSec: number | null;
  penaltiesSec: number;
  dnf?: boolean;
  dnfReason?: string;
}

export interface RaceSnapshot {
  mode: SessionMode;
  phase: RacePhase;
  litRedLights: number; // 0..5
  greenLightOn: boolean;
  launchBlocked: boolean;
  currentLap: number;
  totalLaps: number;
  currentLapTimeSec: number;
  lastLapTimeSec: number | null;
  bestLapTimeSec: number | null;
  totalRaceTimeSec: number;
  currentSector: 1 | 2 | 3;
  sectors: SectorTiming;
  bestSectors: SectorTiming;
  lastCompletedSector: { index: 1 | 2 | 3; timeSec: number; isBest: boolean; timer: number } | null;
  playerPosition: number;
  totalCars: number;
  standings: StandingEntry[];
  offTrack: boolean;
  wrongWay: boolean;
  lapProgressPct: number;
  playerS: number;
  playerProgress: number;
  playerTeamColor: string;
  // FIA Stewards & Penalty state
  trackLimitWarnings: number;
  totalPenaltySec: number;
  penaltyLog: PenaltyLogEntry[];
  lapInvalid: boolean;
  jumpStartWarning: boolean;
  stewardNotice: StewardNotice | null;
  newCompletedLap: { lapTimeSec: number; penaltiesSec: number; valid: boolean } | null;
  playerDnf: boolean;
  playerDnfReason: string;
}

export function formatLapTime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '--:--.---';
  const totalMs = Math.floor(seconds * 1000);
  const mins = Math.floor(totalMs / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${mins}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`;
}

export function formatSectorTime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '--.---';
  return seconds.toFixed(3);
}

const LIGHT_STEP_SEC = 0.85;

export class RaceManager {
  private circuit: BuiltCircuit | null = null;
  private mode: SessionMode = 'practice';
  private totalLaps = 3;
  private playerTeam: TeamSpec | null = null;

  private phase: RacePhase = 'idle';
  private countdownTimer = 0;
  private holdAfterFiveSec = 1.0;
  private greenDisplayTimer = 0;
  private litRedLights = 0;

  private totalRaceTimeSec = 0;
  private currentLap = 1;
  private lapStarted = false;
  private currentLapTimeSec = 0;
  private lastLapTimeSec: number | null = null;
  private bestLapTimeSec: number | null = null;

  private sectorStartTimeSec = 0;
  private currentSector: 1 | 2 | 3 = 1;
  private sectors: SectorTiming = { s1: null, s2: null, s3: null };
  private bestSectors: SectorTiming = { s1: null, s2: null, s3: null };
  private lastCompletedSector: { index: 1 | 2 | 3; timeSec: number; isBest: boolean; timer: number } | null = null;

  private lastHintIndex: number | undefined;
  private lastPlayerS = 0;
  private playerTotalProgress = 0;
  private hasCrossedStartOnce = false;
  private offTrack = false;
  private wrongWay = false;
  private playerFinishTimeSec: number | null = null;

  // FIA Stewards & Penalties
  private trackLimitWarnings = 0;
  private totalPenaltySec = 0;
  private penaltyLog: PenaltyLogEntry[] = [];
  private lapInvalid = false;
  private offTrackAccumSec = 0;
  private trackLimitCooldown = 0;
  private cornerCutCooldown = 0;
  private collisionCooldown = 0;
  private pitSpeedCooldown = 0;
  private scInfringeCooldown = 0;
  private jumpStartWarning = false;
  private stewardNotice: StewardNotice | null = null;
  private pendingCompletedLap: { lapTimeSec: number; penaltiesSec: number; valid: boolean } | null = null;
  private playerDnf = false;
  private playerDnfReason = '';
  private dnfFinishTimer = 0;
  private penaltiesEnabled = true;

  private lastSnapshot: RaceSnapshot | null = null;

  public startSession(
    circuit: BuiltCircuit,
    mode: SessionMode,
    totalLaps: number,
    playerTeam: TeamSpec,
    playerGridSlotIndex: number,
  ): void {
    this.circuit = circuit;
    this.mode = mode;
    this.totalLaps = Math.max(1, totalLaps);
    this.playerTeam = playerTeam;

    this.countdownTimer = 0;
    this.holdAfterFiveSec = 0.65 + Math.random() * 0.85;
    this.greenDisplayTimer = 0;
    this.litRedLights = 0;

    this.totalRaceTimeSec = 0;
    this.currentLap = 1;
    this.lapStarted = mode !== 'race';
    this.currentLapTimeSec = 0;
    this.lastLapTimeSec = null;
    this.bestLapTimeSec = null;

    this.sectorStartTimeSec = 0;
    this.currentSector = 1;
    this.sectors = { s1: null, s2: null, s3: null };
    this.bestSectors = { s1: null, s2: null, s3: null };
    this.lastCompletedSector = null;

    this.lastHintIndex = undefined;
    const row = Math.floor(playerGridSlotIndex / 2);
    const distBehind = mode === 'race' ? 8 + row * 8.5 : 8;
    const startS = (((circuit.lengthMeters - distBehind) % circuit.lengthMeters) + circuit.lengthMeters) % circuit.lengthMeters;
    this.lastPlayerS = startS;
    this.playerTotalProgress = -distBehind;
    this.hasCrossedStartOnce = false;
    this.offTrack = false;
    this.wrongWay = false;
    this.playerFinishTimeSec = null;

    // Reset Stewards & Penalties
    this.trackLimitWarnings = 0;
    this.totalPenaltySec = 0;
    this.penaltyLog = [];
    this.lapInvalid = false;
    this.offTrackAccumSec = 0;
    this.trackLimitCooldown = 0;
    this.cornerCutCooldown = 0;
    this.collisionCooldown = 0;
    this.pitSpeedCooldown = 0;
    this.scInfringeCooldown = 0;
    this.jumpStartWarning = false;
    this.stewardNotice = null;
    this.pendingCompletedLap = null;
    this.playerDnf = false;
    this.playerDnfReason = '';
    this.dnfFinishTimer = 0;

    if (mode === 'race') {
      this.phase = 'countdown';
    } else {
      this.phase = 'racing';
      this.greenDisplayTimer = 1.6;
    }

    this.lastSnapshot = this.buildSnapshot([]);
  }

  public getPhase(): RacePhase {
    return this.phase;
  }

  public getMode(): SessionMode {
    return this.mode;
  }

  public isLaunchBlocked(): boolean {
    return this.phase === 'countdown';
  }

  public isPlayerDnf(): boolean {
    return this.playerDnf;
  }

  public triggerPlayerDnf(reasonTr: string): boolean {
    if (this.playerDnf || this.phase === 'finished' || this.phase === 'idle') return false;
    this.playerDnf = true;
    this.playerDnfReason = reasonTr;
    this.dnfFinishTimer = 2.6;
    this.pushStewardNotice(`YARIŞ DIŞI (DNF) — ${reasonTr}`, true);
    return true;
  }

  public pushNotice(text: string, isPenalty = false): void {
    this.pushStewardNotice(text, isPenalty);
  }

  public isAiActive(): boolean {
    return this.phase === 'lights_out' || this.phase === 'racing' || this.phase === 'finished';
  }

  public getTotalPenaltySec(): number {
    return this.totalPenaltySec;
  }

  public getLastSnapshot(): RaceSnapshot | null {
    return this.lastSnapshot;
  }

  public notifyJumpStartThrottle(active: boolean): void {
    this.jumpStartWarning = this.phase === 'countdown' && active;
  }

  public consumeCompletedLap(): { lapTimeSec: number; penaltiesSec: number; valid: boolean } | null {
    const out = this.pendingCompletedLap;
    this.pendingCompletedLap = null;
    return out;
  }

  public getPenaltyLog(): readonly PenaltyLogEntry[] {
    return this.penaltyLog;
  }

  public setPenaltiesEnabled(enabled: boolean): void {
    this.penaltiesEnabled = enabled;
  }

  public notifyCollision(impactG: number): void {
    if (!this.penaltiesEnabled) return;
    if (this.collisionCooldown > 0) return;
    if (impactG < 3) return;
    this.collisionCooldown = 4.0;
    if (impactG < 6.5) {
      this.pushStewardNotice('UYARI: TEMAS / DİKKATLİ SÜRÜŞ', false);
    } else if (impactG <= 18) {
      this.addPenalty(5, 'Çarpışma', 'KOMİSERLER KURULU: +5 SN CEZA — ÇARPIŞMA');
    } else {
      this.addPenalty(10, 'Ağır Çarpışma', 'KOMİSERLER KURULU: +10 SN AĞIR ÇARPIŞMA CEZASI');
    }
  }

  private addPenalty(seconds: number, reason: string, bannerText: string): void {
    this.totalPenaltySec += seconds;
    this.penaltyLog.push({ reason, seconds, lap: this.currentLap });
    this.pushStewardNotice(bannerText, true);
  }

  private pushStewardNotice(text: string, isPenalty: boolean, isBlackWhiteFlag = false): void {
    this.stewardNotice = { text, isPenalty, isBlackWhiteFlag, timer: 3.8 };
  }

  public update(
    dt: number,
    telemetry: CarTelemetry,
    aiSnapshots: readonly AiStandingSnapshot[],
    inPitLane = false,
    safetyCarActive = false,
  ): RaceSnapshot {
    if (!this.circuit) {
      return this.buildSnapshot(aiSnapshots);
    }

    // Tick cooldowns & banners
    if (this.stewardNotice) {
      this.stewardNotice.timer -= dt;
      if (this.stewardNotice.timer <= 0) this.stewardNotice = null;
    }
    if (this.trackLimitCooldown > 0) this.trackLimitCooldown -= dt;
    if (this.cornerCutCooldown > 0) this.cornerCutCooldown -= dt;
    if (this.collisionCooldown > 0) this.collisionCooldown -= dt;
    if (this.pitSpeedCooldown > 0) this.pitSpeedCooldown -= dt;
    if (this.scInfringeCooldown > 0) this.scInfringeCooldown -= dt;

    // Count down to finish modal after player terminal crash (DNF)
    if (this.playerDnf && this.phase !== 'finished') {
      this.dnfFinishTimer -= dt;
      if (this.dnfFinishTimer <= 0) {
        this.phase = 'finished';
        this.playerFinishTimeSec = null;
      }
      this.lastSnapshot = this.buildSnapshot(aiSnapshots);
      return this.lastSnapshot;
    }

    // 1. Update start lights sequence
    if (this.phase === 'countdown') {
      this.countdownTimer += dt;
      this.litRedLights = Math.min(5, Math.floor(this.countdownTimer / LIGHT_STEP_SEC) + 1);
      const goTime = 5 * LIGHT_STEP_SEC + this.holdAfterFiveSec;
      if (this.countdownTimer >= goTime) {
        this.litRedLights = 0;
        this.phase = 'lights_out';
        this.greenDisplayTimer = 1.6;
        this.lapStarted = true;
        this.jumpStartWarning = false;
      }
    } else if (this.phase === 'lights_out') {
      this.greenDisplayTimer -= dt;
      if (this.greenDisplayTimer <= 0) {
        this.phase = 'racing';
      }
    } else if (this.phase === 'racing' && this.greenDisplayTimer > 0) {
      this.greenDisplayTimer -= dt;
    }

    // 2. Project player onto circuit spline
    const proj = projectOntoCircuit(this.circuit, telemetry.position, this.lastHintIndex);
    this.lastHintIndex = proj.index;

    const halfRoad = proj.sample.roadWidth * 0.5;
    const absLat = Math.abs(proj.lateralOffset);
    // True F1 4-wheels-beyond-white-line rule: riding kerbs legally never triggers off-track
    this.offTrack = absLat > halfRoad + 1.15;

    // Check wrong-way driving
    const q = telemetry.rotation;
    const fx = -(2 * (q.x * q.z + q.w * q.y));
    const fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
    const dotFwd = fx * proj.sample.tangent.x + fz * proj.sample.tangent.z;
    this.wrongWay = telemetry.speedMs > 4.5 && dotFwd < -0.35;

    // 3. FIA Stewards & Escalating Penalty Checks while racing
    if ((this.phase === 'lights_out' || this.phase === 'racing') && dt > 0 && this.penaltiesEnabled) {
      // Pit Lane Speeding (> 84 km/h in pit lane)
      if (inPitLane && telemetry.speedKmh > 84 && this.pitSpeedCooldown <= 0) {
        this.pitSpeedCooldown = 6.0;
        this.addPenalty(5, 'Pit Hız Limiti', 'KOMİSERLER KURULU: +5 SN PİT HIZ LİMİTİ CEZASI');
      }

      // Safety Car Infringement (> 165 km/h during active SC)
      if (safetyCarActive && telemetry.speedKmh > 165 && this.scInfringeCooldown <= 0) {
        this.scInfringeCooldown = 6.0;
        this.addPenalty(10, 'Güvenlik Aracı İhlali', 'KOMİSERLER KURULU: +10 SN GÜVENLİK ARACI İHLALİ');
      }

      // Only apply track limits / corner cuts when NOT legitimately driving inside the pit lane!
      if (!inPitLane) {
        // Corner cutting (deep off-track at high speed)
        if (absLat > halfRoad + 2.8 && telemetry.speedKmh > 90 && this.cornerCutCooldown <= 0) {
          if (this.mode === 'qualifying') this.lapInvalid = true;
          this.cornerCutCooldown = 5.0;
          this.trackLimitCooldown = 3.5;
          if (absLat > halfRoad + 4.8 && telemetry.speedKmh > 140) {
            this.addPenalty(10, 'Ağır Viraj Kesme', 'KOMİSERLER KURULU: +10 SN AĞIR VİRAJ KESME CEZASI');
          } else {
            this.addPenalty(5, 'Viraj Kesme', 'KOMİSERLER KURULU: +5 SN CEZA — VİRAJ KESME');
          }
        } else if (this.offTrack && telemetry.speedKmh > 35) {
          if (this.mode === 'qualifying' && !this.lapInvalid) {
            this.lapInvalid = true;
            this.pushStewardNotice('TUR GEÇERSİZ — PİST DIŞI', false);
          }
          // Escalating Track Limits: 1/3 -> 2/3 -> 3/3 B&W Flag -> 4th: +5s -> 5th+: +10s
          this.offTrackAccumSec += dt;
          if (this.offTrackAccumSec >= 0.35 && this.trackLimitCooldown <= 0) {
            this.trackLimitCooldown = 3.5;
            this.offTrackAccumSec = 0;
            this.trackLimitWarnings += 1;
            if (this.trackLimitWarnings <= 2) {
              this.pushStewardNotice(`PİST LİMİTİ UYARISI ${this.trackLimitWarnings}/3`, false);
            } else if (this.trackLimitWarnings === 3) {
              this.pushStewardNotice('SİYAH-BEYAZ BAYRAK — SON UYARI (3/3)', false, true);
            } else if (this.trackLimitWarnings === 4) {
              this.addPenalty(5, 'Pist Limiti', 'KOMİSERLER KURULU: +5 SN CEZA — PİST LİMİTİ');
            } else {
              this.addPenalty(10, 'Tekrarlayan Pist Limiti', 'KOMİSERLER KURULU: +10 SN CEZA — PİST LİMİTİ');
            }
          }
        } else {
          this.offTrackAccumSec = 0;
        }
      } else {
        this.offTrack = false;
      }
    }

    // 4. Sector & lap timing when session is live
    if (this.phase === 'lights_out' || this.phase === 'racing') {
      this.totalRaceTimeSec += dt;
      if (this.lapStarted) {
        this.currentLapTimeSec += dt;
      }

      if (this.lastCompletedSector) {
        this.lastCompletedSector.timer -= dt;
        if (this.lastCompletedSector.timer <= 0) {
          this.lastCompletedSector = null;
        }
      }

      const len = this.circuit.lengthMeters;
      let deltaS = proj.s - this.lastPlayerS;
      if (deltaS < -len * 0.5) deltaS += len;
      if (deltaS > len * 0.5) deltaS -= len;

      this.playerTotalProgress += deltaS;

      const crossedStartLine = this.lastPlayerS > len * 0.78 && proj.s < len * 0.22;
      if (crossedStartLine) {
        if (!this.hasCrossedStartOnce) {
          this.hasCrossedStartOnce = true;
          this.currentSector = 1;
          if (this.mode !== 'race') {
            this.currentLapTimeSec = 0;
            this.sectorStartTimeSec = 0;
          }
        } else {
          const s3Time = this.currentLapTimeSec - this.sectorStartTimeSec;
          if (s3Time > 3) {
            this.recordSector(3, s3Time);
          }

          const lapTime = this.currentLapTimeSec;
          const isValid = !(this.mode === 'qualifying' && this.lapInvalid);
          if (lapTime > 12) {
            this.lastLapTimeSec = lapTime;
            if (isValid && (this.bestLapTimeSec === null || lapTime < this.bestLapTimeSec)) {
              this.bestLapTimeSec = lapTime;
            }
            this.pendingCompletedLap = {
              lapTimeSec: lapTime,
              penaltiesSec: this.totalPenaltySec,
              valid: isValid,
            };
          }

          this.currentLap += 1;
          this.currentLapTimeSec = 0;
          this.sectorStartTimeSec = 0;
          this.currentSector = 1;
          this.lapInvalid = false;
          this.sectors = { s1: null, s2: null, s3: null };

          if (this.mode === 'race' && this.currentLap > this.totalLaps) {
            this.phase = 'finished';
            this.playerFinishTimeSec = this.totalRaceTimeSec + this.totalPenaltySec;
            this.currentLap = this.totalLaps;
          }
        }
      } else if (this.hasCrossedStartOnce || this.currentLapTimeSec > 4) {
        const sectorNow = computeSectorProgress(this.circuit, proj.s);
        if (sectorNow > this.currentSector) {
          const splitTime = this.currentLapTimeSec - this.sectorStartTimeSec;
          if (splitTime > 2.5) {
            this.recordSector(this.currentSector, splitTime);
          }
          this.sectorStartTimeSec = this.currentLapTimeSec;
          this.currentSector = sectorNow;
        }
      }

      this.lastPlayerS = proj.s;
    }

    this.lastSnapshot = this.buildSnapshot(aiSnapshots);
    return this.lastSnapshot;
  }

  private recordSector(sector: 1 | 2 | 3, timeSec: number): void {
    const key = sector === 1 ? 's1' : sector === 2 ? 's2' : 's3';
    this.sectors[key] = timeSec;
    const prevBest = this.bestSectors[key];
    const isBest = prevBest === null || timeSec < prevBest;
    if (isBest) {
      this.bestSectors[key] = timeSec;
    }
    this.lastCompletedSector = {
      index: sector,
      timeSec,
      isBest,
      timer: 3.2,
    };
  }

  private buildSnapshot(aiSnapshots: readonly AiStandingSnapshot[]): RaceSnapshot {
    const len = this.circuit?.lengthMeters ?? 1;
    const team = this.playerTeam;

    const playerEntry = {
      code: team?.drivers[0].code ?? 'OYU',
      name: team?.drivers[0].name ?? 'Sen',
      teamName: team?.name ?? 'Apex Racing',
      teamColor: team?.primaryColor ?? '#e10600',
      driverNumber: team?.drivers[0].number ?? 1,
      isPlayer: true,
      totalProgress: this.playerTotalProgress,
      finished: this.phase === 'finished',
      finishTimeSec: this.playerFinishTimeSec,
      penaltiesSec: this.totalPenaltySec,
      dnf: this.playerDnf,
      dnfReason: this.playerDnfReason,
    };

    const all = [
      playerEntry,
      ...aiSnapshots.map((a) => ({
        code: a.code,
        name: a.name,
        teamName: a.teamName,
        teamColor: a.teamColor,
        driverNumber: a.driverNumber,
        isPlayer: false,
        totalProgress: a.totalProgress,
        finished: a.finished,
        finishTimeSec: a.finishTimeSec,
        penaltiesSec: 0,
        dnf: Boolean(a.dnf),
        dnfReason: a.dnfReason ?? '',
      })),
    ];

    all.sort((a, b) => {
      if (a.dnf !== b.dnf) return a.dnf ? 1 : -1;
      if (a.finished && b.finished) {
        return (a.finishTimeSec ?? 99999) - (b.finishTimeSec ?? 99999);
      }
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      return b.totalProgress - a.totalProgress;
    });

    const leaderProgress = all[0]?.totalProgress ?? 0;
    const standings: StandingEntry[] = all.map((item, idx) => {
      let gapText = '';
      if (item.dnf) {
        gapText = 'DNF';
      } else if (idx === 0) {
        gapText = item.finished && item.finishTimeSec !== null ? formatLapTime(item.finishTimeSec) : 'LİDER';
      } else if (item.finished && item.finishTimeSec !== null && all[0].finishTimeSec !== null) {
        gapText = `+${(item.finishTimeSec - all[0].finishTimeSec).toFixed(2)}s`;
      } else {
        const gapMeters = Math.max(0, leaderProgress - item.totalProgress);
        const estSec = gapMeters / 58;
        gapText = estSec < 60 ? `+${estSec.toFixed(1)}s` : `+${Math.floor(gapMeters / len)} TUR`;
      }
      return {
        position: idx + 1,
        code: item.code,
        name: item.name,
        teamName: item.teamName,
        teamColor: item.teamColor,
        driverNumber: item.driverNumber,
        isPlayer: item.isPlayer,
        totalProgress: item.totalProgress,
        gapText,
        finished: item.finished,
        finishTimeSec: item.finishTimeSec,
        penaltiesSec: item.penaltiesSec,
        dnf: item.dnf,
        dnfReason: item.dnfReason,
      };
    });

    const playerPos = standings.find((s) => s.isPlayer)?.position ?? 1;

    return {
      mode: this.mode,
      phase: this.phase,
      litRedLights: this.litRedLights,
      greenLightOn: this.greenDisplayTimer > 0 && (this.phase === 'lights_out' || this.phase === 'racing'),
      launchBlocked: this.phase === 'countdown',
      currentLap: this.currentLap,
      totalLaps: this.mode === 'race' ? this.totalLaps : 99,
      currentLapTimeSec: this.currentLapTimeSec,
      lastLapTimeSec: this.lastLapTimeSec,
      bestLapTimeSec: this.bestLapTimeSec,
      totalRaceTimeSec: this.totalRaceTimeSec,
      currentSector: this.currentSector,
      sectors: { ...this.sectors },
      bestSectors: { ...this.bestSectors },
      lastCompletedSector: this.lastCompletedSector ? { ...this.lastCompletedSector } : null,
      playerPosition: playerPos,
      totalCars: standings.length,
      standings,
      offTrack: this.offTrack,
      wrongWay: this.wrongWay,
      lapProgressPct: Math.max(0, Math.min(100, (this.lastPlayerS / len) * 100)),
      playerS: this.lastPlayerS,
      playerProgress: this.playerTotalProgress,
      playerTeamColor: playerEntry.teamColor,
      trackLimitWarnings: this.trackLimitWarnings,
      totalPenaltySec: this.totalPenaltySec,
      penaltyLog: this.penaltyLog.slice(),
      lapInvalid: this.lapInvalid,
      jumpStartWarning: this.jumpStartWarning,
      stewardNotice: this.stewardNotice ? { ...this.stewardNotice } : null,
      newCompletedLap: this.pendingCompletedLap ? { ...this.pendingCompletedLap } : null,
      playerDnf: this.playerDnf,
      playerDnfReason: this.playerDnfReason,
    };
  }
}
