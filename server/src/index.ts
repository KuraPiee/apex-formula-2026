import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { Server, matchMaker } from 'colyseus';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { RaceRoom } from './rooms/RaceRoom.js';
import type { RaceRoomMetadata } from './rooms/RaceRoom.js';
import { getLeaderboard, registerPlayer, submitLap } from './leaderboard.js';
import type { SubmitLapPayload } from './leaderboard.js';

const PORT = Number(process.env.PORT || 2567);
const STARTED_AT = Date.now();

function buildCorsOrigin(): cors.CorsOptions['origin'] {
  const raw = process.env.CORS_ORIGIN?.trim();
  if (!raw || raw === '*') return true;
  const list = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? list : true;
}

const app = express();
app.use(cors({ origin: buildCorsOrigin() }));
app.use(express.json());

app.get('/health', async (_req, res) => {
  try {
    const rooms = await matchMaker.query({ name: 'race' });
    res.json({
      status: 'ok',
      uptimeSec: Math.round((Date.now() - STARTED_AT) / 1000),
      rooms: rooms.length,
      maxPlayersPerRoom: 20,
    });
  } catch {
    res.json({
      status: 'ok',
      uptimeSec: Math.round((Date.now() - STARTED_AT) / 1000),
      rooms: 0,
      maxPlayersPerRoom: 20,
    });
  }
});

app.get('/api/rooms', async (_req, res) => {
  try {
    const rooms = await matchMaker.query({ name: 'race' });
    res.json(
      rooms.map((room) => {
        const meta = (room.metadata ?? {}) as Partial<RaceRoomMetadata>;
        return {
          roomId: room.roomId,
          roomCode: meta.roomCode ?? '',
          phase: meta.phase ?? 'lobby',
          circuitId: meta.circuitId ?? 'it-1922',
          weather: meta.weather ?? 'day',
          vehicleClass: meta.vehicleClass ?? 'af26',
          totalLaps: meta.totalLaps ?? 5,
          aiCount: meta.aiCount ?? 4,
          aiDifficulty: meta.aiDifficulty ?? 'normal',
          damageEnabled: meta.damageEnabled ?? true,
          penaltiesEnabled: meta.penaltiesEnabled ?? true,
          tireWearEnabled: meta.tireWearEnabled ?? true,
          players: room.clients,
          maxPlayers: room.maxClients,
        };
      }),
    );
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.get('/api/rooms/:code', async (req, res) => {
  const code = String(req.params.code || '')
    .trim()
    .toUpperCase();
  if (!/^[A-Z0-9]{4,8}$/.test(code)) {
    res.status(400).json({ error: 'Geçersiz oda kodu biçimi.' });
    return;
  }

  try {
    const rooms = await matchMaker.query({ name: 'race' });
    const match = rooms.find((room) => {
      const meta = (room.metadata ?? {}) as Partial<RaceRoomMetadata>;
      return meta.roomCode?.toUpperCase() === code;
    });

    if (!match) {
      res.status(404).json({ error: `Oda bulunamadı: ${code}` });
      return;
    }

    const meta = (match.metadata ?? {}) as Partial<RaceRoomMetadata>;
    res.json({
      roomId: match.roomId,
      roomCode: meta.roomCode ?? code,
      phase: meta.phase ?? 'lobby',
      circuitId: meta.circuitId ?? 'it-1922',
      weather: meta.weather ?? 'day',
      vehicleClass: meta.vehicleClass ?? 'af26',
      totalLaps: meta.totalLaps ?? 5,
      aiCount: meta.aiCount ?? 4,
      aiDifficulty: meta.aiDifficulty ?? 'normal',
      damageEnabled: meta.damageEnabled ?? true,
      penaltiesEnabled: meta.penaltiesEnabled ?? true,
      tireWearEnabled: meta.tireWearEnabled ?? true,
      players: match.clients,
      maxPlayers: match.maxClients,
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.post('/api/auth/register', (req, res) => {
  const body = (req.body ?? {}) as { nickname?: unknown };
  const result = registerPlayer(body.nickname);
  if (!result.ok) {
    res.status(400).json({ ok: false, error: result.error });
    return;
  }
  res.json({
    ok: true,
    nickname: result.player.nickname,
    player: result.player,
    isNew: result.isNew,
  });
});

app.post('/api/leaderboard/submit', (req, res) => {
  const body = (req.body ?? {}) as Partial<SubmitLapPayload>;
  const result = submitLap({
    nickname: String(body.nickname ?? ''),
    circuitId: String(body.circuitId ?? ''),
    vehicleClass: typeof body.vehicleClass === 'string' ? body.vehicleClass : undefined,
    teamId: typeof body.teamId === 'string' ? body.teamId : undefined,
    lapTimeMs: Number(body.lapTimeMs),
    penaltiesSec: body.penaltiesSec !== undefined ? Number(body.penaltiesSec) : 0,
  });
  if (!result.ok) {
    res.status(400).json({ ok: false, error: result.error });
    return;
  }
  res.json(result);
});

app.get('/api/leaderboard', (req, res) => {
  const circuitId = String(req.query.circuitId ?? '').trim();
  if (!circuitId) {
    res.status(400).json({ error: 'circuitId parametresi gereklidir.' });
    return;
  }
  const vehicleClass =
    typeof req.query.vehicleClass === 'string' ? req.query.vehicleClass : undefined;
  const limitRaw = req.query.limit !== undefined ? Number(req.query.limit) : 50;
  const entries = getLeaderboard(circuitId, vehicleClass, limitRaw);
  res.json({
    circuitId,
    vehicleClass: vehicleClass ?? 'all',
    entries,
  });
});

const httpServer = http.createServer(app);
const gameServer = new Server({
  transport: new WebSocketTransport({
    server: httpServer,
  }),
});

gameServer.define('race', RaceRoom);

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`[Apex Formula Server] Listening on http://0.0.0.0:${PORT} (ws://localhost:${PORT})`);
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Apex Formula Server] Shutting down (${signal})...`);
  try {
    await gameServer.gracefullyShutdown(false);
  } catch {
    // ignore shutdown race
  }
  httpServer.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
