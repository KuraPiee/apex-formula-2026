import { FICTIONAL_TEAMS, type VehicleClassId } from '@apex/shared';
import type { AiDifficulty } from './aiDriver.js';
import type { StandingEntry } from './raceManager.js';
import type { WeatherPreset } from '../render/sceneManager.js';

export const CHAMPIONSHIP_STORAGE_KEY = 'apex26_championship_v1';

export interface SeasonRound {
  round: number;
  circuitId: string;
  nameTr: string;
  countryTr: string;
  weather: WeatherPreset;
  laps: number;
  completed: boolean;
  winnerName: string | null;
  playerPosition: number | null;
}

export interface DriverStanding {
  id: string;
  name: string;
  code: string;
  teamId: string;
  teamName: string;
  teamColor: string;
  isPlayer: boolean;
  points: number;
  wins: number;
  podiums: number;
}

export interface TeamStanding {
  teamId: string;
  teamName: string;
  teamCode: string;
  teamColor: string;
  points: number;
  wins: number;
}

export interface ChampionshipState {
  active: boolean;
  seasonNumber: number;
  currentRoundIndex: number; // 0..7
  playerTeamId: string;
  playerName: string;
  vehicleClass: VehicleClassId;
  difficulty: AiDifficulty;
  rounds: SeasonRound[];
  drivers: DriverStanding[];
  teams: TeamStanding[];
  lastRoundAwarded: boolean;
}

export const SEASON_CALENDAR_TEMPLATE: ReadonlyArray<{
  circuitId: string;
  nameTr: string;
  countryTr: string;
  weather: WeatherPreset;
  laps: number;
}> = [
  { circuitId: 'tr-2005', nameTr: 'İstanbul Park', countryTr: 'Türkiye', weather: 'sunset', laps: 3 },
  { circuitId: 'it-1922', nameTr: 'Monza Park Pisti', countryTr: 'İtalya', weather: 'day', laps: 3 },
  { circuitId: 'mc-1929', nameTr: 'Monte Carlo Liman Pisti', countryTr: 'Monako', weather: 'day', laps: 3 },
  { circuitId: 'be-1925', nameTr: 'Spa Ardenler Pisti', countryTr: 'Belçika', weather: 'rain', laps: 3 },
  { circuitId: 'gb-1948', nameTr: 'Silverstone Pisti', countryTr: 'İngiltere', weather: 'day', laps: 3 },
  { circuitId: 'jp-1962', nameTr: 'Suzuka Pisti', countryTr: 'Japonya', weather: 'day', laps: 3 },
  { circuitId: 'bh-2002', nameTr: 'Sakhir Çöl Pisti', countryTr: 'Bahreyn', weather: 'night', laps: 3 },
  { circuitId: 'us-2023', nameTr: 'Las Vegas Bulvar Pisti', countryTr: 'ABD', weather: 'night', laps: 3 },
];

export const FIA_POINTS = [25, 18, 15, 12, 10, 8, 6, 4] as const;

export class ChampionshipManager {
  private state: ChampionshipState | null = null;

  constructor() {
    this.load();
  }

  private load(): void {
    try {
      const raw = localStorage.getItem(CHAMPIONSHIP_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as ChampionshipState;
      if (parsed && Array.isArray(parsed.rounds) && Array.isArray(parsed.drivers)) {
        this.state = parsed;
      }
    } catch {
      this.state = null;
    }
  }

  private save(): void {
    try {
      if (this.state) {
        localStorage.setItem(CHAMPIONSHIP_STORAGE_KEY, JSON.stringify(this.state));
      } else {
        localStorage.removeItem(CHAMPIONSHIP_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota issues
    }
  }

  public getState(): ChampionshipState | null {
    return this.state;
  }

  public startNewSeason(
    playerTeamId: string,
    playerName: string,
    vehicleClass: VehicleClassId,
    difficulty: AiDifficulty,
  ): ChampionshipState {
    const prevSeason = this.state?.seasonNumber ?? 0;
    const playerTeam = FICTIONAL_TEAMS.find((t) => t.id === playerTeamId) ?? FICTIONAL_TEAMS[0];
    const otherTeams = FICTIONAL_TEAMS.filter((t) => t.id !== playerTeam.id).slice(0, 7);

    const drivers: DriverStanding[] = [
      {
        id: `player-${playerTeam.id}`,
        name: playerName || playerTeam.drivers[0].name,
        code: (playerName || playerTeam.drivers[0].code).slice(0, 3).toUpperCase(),
        teamId: playerTeam.id,
        teamName: playerTeam.name,
        teamColor: playerTeam.primaryColor,
        isPlayer: true,
        points: 0,
        wins: 0,
        podiums: 0,
      },
      ...otherTeams.map((t) => ({
        id: `ai-${t.id}`,
        name: t.drivers[0].name,
        code: t.drivers[0].code,
        teamId: t.id,
        teamName: t.name,
        teamColor: t.primaryColor,
        isPlayer: false,
        points: 0,
        wins: 0,
        podiums: 0,
      })),
    ];

    const teams: TeamStanding[] = [playerTeam, ...otherTeams].map((t) => ({
      teamId: t.id,
      teamName: t.name,
      teamCode: t.code,
      teamColor: t.primaryColor,
      points: 0,
      wins: 0,
    }));

    const rounds: SeasonRound[] = SEASON_CALENDAR_TEMPLATE.map((r, idx) => ({
      round: idx + 1,
      circuitId: r.circuitId,
      nameTr: r.nameTr,
      countryTr: r.countryTr,
      weather: r.weather,
      laps: r.laps,
      completed: false,
      winnerName: null,
      playerPosition: null,
    }));

    this.state = {
      active: true,
      seasonNumber: prevSeason + 1,
      currentRoundIndex: 0,
      playerTeamId: playerTeam.id,
      playerName: playerName || 'Pilot',
      vehicleClass,
      difficulty,
      rounds,
      drivers,
      teams,
      lastRoundAwarded: false,
    };

    this.save();
    return this.state;
  }

  public getCurrentRound(): SeasonRound | null {
    if (!this.state) return null;
    if (this.state.currentRoundIndex >= this.state.rounds.length) return null;
    return this.state.rounds[this.state.currentRoundIndex];
  }

  public isSeasonComplete(): boolean {
    if (!this.state) return false;
    return this.state.currentRoundIndex >= this.state.rounds.length;
  }

  public recordRoundResult(standings: StandingEntry[]): ChampionshipState | null {
    if (!this.state) return null;
    const round = this.state.rounds[this.state.currentRoundIndex];
    if (!round || round.completed) return this.state;

    for (let i = 0; i < standings.length; i++) {
      const s = standings[i];
      const pts = FIA_POINTS[s.position - 1] ?? 0;

      const d = this.state.drivers.find((dr) =>
        s.isPlayer ? dr.isPlayer : !dr.isPlayer && dr.code === s.code,
      );
      if (d) {
        d.points += pts;
        if (s.position === 1) d.wins += 1;
        if (s.position <= 3) d.podiums += 1;
      }

      const tm = this.state.teams.find((t) => t.teamName === s.teamName);
      if (tm) {
        tm.points += pts;
        if (s.position === 1) tm.wins += 1;
      }
    }

    this.state.drivers.sort((a, b) => b.points - a.points || b.wins - a.wins);
    this.state.teams.sort((a, b) => b.points - a.points || b.wins - a.wins);

    const winner = standings.find((s) => s.position === 1);
    const player = standings.find((s) => s.isPlayer);
    round.completed = true;
    round.winnerName = winner?.name ?? null;
    round.playerPosition = player?.position ?? null;

    this.state.currentRoundIndex += 1;
    this.state.lastRoundAwarded = true;
    this.save();
    return this.state;
  }

  public resetSeason(): void {
    this.state = null;
    this.save();
  }
}
