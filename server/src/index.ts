import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { Server, matchMaker } from 'colyseus';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { RaceRoom } from './rooms/RaceRoom.js';
import type { RaceRoomMetadata } from './rooms/RaceRoom.js';
import { getLeaderboard, registerPlayer, submitLap } from './leaderboard.js';
import type { SubmitLapPayload } from './leaderboard.js';
import { loginUser, registerUser, updateUserPrefs, verifyToken } from './auth.js';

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

app.get('/', (_req, res) => {
  res.status(200).json({
    name: 'Kurapie Formula 2027 Server',
    status: 'ok',
    playUrl: 'https://kurapiee.github.io/apex-formula-2026/',
  });
});

app.get('/health', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    uptimeSec: Math.round((Date.now() - STARTED_AT) / 1000),
    maxPlayersPerRoom: 20,
  });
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
          collisionsEnabled: meta.collisionsEnabled ?? true,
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
      collisionsEnabled: meta.collisionsEnabled ?? true,
      players: match.clients,
      maxPlayers: match.maxClients,
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

function extractBearerToken(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

app.post('/api/auth/register', (req, res) => {
  const body = (req.body ?? {}) as { nickname?: unknown; password?: unknown };
  const result = registerUser(body.nickname, body.password);
  if (!result.ok) {
    res.status(result.status).json({ ok: false, error: result.error });
    return;
  }
  registerPlayer(result.user.nickname);
  res.status(200).json({
    ok: true,
    token: result.token,
    nickname: result.user.nickname,
    user: result.user,
  });
});

app.post('/api/auth/login', (req, res) => {
  const body = (req.body ?? {}) as { nickname?: unknown; password?: unknown };
  const result = loginUser(body.nickname, body.password);
  if (!result.ok) {
    res.status(result.status).json({ ok: false, error: result.error });
    return;
  }
  res.status(200).json({
    ok: true,
    token: result.token,
    nickname: result.user.nickname,
    user: result.user,
  });
});

app.get('/api/auth/me', (req, res) => {
  const user = verifyToken(extractBearerToken(req));
  if (!user) {
    res.status(401).json({ ok: false, error: 'Oturum geçersiz veya süresi dolmuş.' });
    return;
  }
  res.status(200).json({ ok: true, user });
});

app.put('/api/auth/prefs', (req, res) => {
  const user = verifyToken(extractBearerToken(req));
  if (!user) {
    res.status(401).json({ ok: false, error: 'Oturum geçersiz veya süresi dolmuş.' });
    return;
  }
  const body = (req.body ?? {}) as { prefs?: unknown };
  const updated = updateUserPrefs(user.nickname, body.prefs);
  if (!updated.ok) {
    res.status(updated.status).json({ ok: false, error: updated.error });
    return;
  }
  res.status(200).json({ ok: true, prefs: updated.prefs });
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

const FEEDBACK_WINDOW_MS = 10 * 60 * 1000;
const FEEDBACK_MAX_PER_WINDOW = 4;
const feedbackRateLimits = new Map<string, number[]>();

const FEEDBACK_CATEGORIES: Readonly<Record<string, { label: string; color: number }>> = {
  bug: { label: 'Hata / Bug', color: 0xe10600 },
  sikayet: { label: 'Şikayet', color: 0xf59e0b },
  oneri: { label: 'Öneri', color: 0x06b6d4 },
  genel: { label: 'Genel', color: 0x10b981 },
};

function getClientIp(req: express.Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function checkFeedbackRateLimit(ip: string): boolean {
  const now = Date.now();
  const prev = feedbackRateLimits.get(ip) ?? [];
  const recent = prev.filter((ts) => now - ts < FEEDBACK_WINDOW_MS);
  if (recent.length >= FEEDBACK_MAX_PER_WINDOW) {
    feedbackRateLimits.set(ip, recent);
    return false;
  }
  recent.push(now);
  feedbackRateLimits.set(ip, recent);
  return true;
}

app.post('/api/feedback', async (req, res) => {
  const body = (req.body ?? {}) as {
    category?: unknown;
    nickname?: unknown;
    message?: unknown;
    circuit?: unknown;
    vehicleClass?: unknown;
  };

  const rawCategory = typeof body.category === 'string' ? body.category.trim().toLowerCase() : 'genel';
  const categoryKey = Object.prototype.hasOwnProperty.call(FEEDBACK_CATEGORIES, rawCategory)
    ? rawCategory
    : 'genel';
  const catMeta = FEEDBACK_CATEGORIES[categoryKey];

  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (message.length < 5 || message.length > 1500) {
    res.status(400).json({
      ok: false,
      error: 'Mesaj 5–1500 karakter arasında olmalıdır.',
    });
    return;
  }

  const ip = getClientIp(req);
  if (!checkFeedbackRateLimit(ip)) {
    res.status(429).json({
      ok: false,
      error: 'Çok sık geri bildirim gönderdiniz. Lütfen birkaç dakika sonra tekrar deneyin.',
    });
    return;
  }

  const nickname =
    typeof body.nickname === 'string' && body.nickname.trim()
      ? body.nickname.trim().slice(0, 24)
      : 'Anonim Pilot';
  const circuit =
    typeof body.circuit === 'string' && body.circuit.trim()
      ? body.circuit.trim().slice(0, 40)
      : '-';
  const vehicleClass =
    typeof body.vehicleClass === 'string' && body.vehicleClass.trim()
      ? body.vehicleClass.trim().slice(0, 24)
      : '-';

  const webhookUrl = process.env.DISCORD_WEBHOOK_URL?.trim();
  if (!webhookUrl) {
    console.log(
      `[Feedback][server_log] (${catMeta.label}) ${nickname} | ${circuit} / ${vehicleClass}: ${message}`,
    );
    res.status(200).json({ ok: true, delivered: 'server_log' });
    return;
  }

  try {
    const discordResp = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'Kurapie Formula 2027',
        embeds: [
          {
            title: `${catMeta.label} — Yeni Geri Bildirim`,
            description: message,
            color: catMeta.color,
            fields: [
              { name: 'Pilot', value: nickname, inline: true },
              { name: 'Kategori', value: catMeta.label, inline: true },
              { name: 'Pist / Araç', value: `${circuit} / ${vehicleClass}`, inline: true },
            ],
            footer: { text: 'Kurapie Formula 2027' },
            timestamp: new Date().toISOString(),
          },
        ],
      }),
    });

    if (!discordResp.ok) {
      console.error('[Feedback] Discord webhook returned HTTP', discordResp.status);
      res.status(502).json({
        ok: false,
        error: 'Geri bildirim şu anda iletilemedi. Lütfen daha sonra tekrar deneyin.',
      });
      return;
    }

    res.status(200).json({ ok: true, delivered: 'discord' });
  } catch (err) {
    console.error('[Feedback] Discord webhook error:', err);
    res.status(502).json({
      ok: false,
      error: 'Geri bildirim sunucusuna ulaşılamadı. Lütfen daha sonra tekrar deneyin.',
    });
  }
});

const httpServer = http.createServer(app);
const gameServer = new Server({
  transport: new WebSocketTransport({
    server: httpServer,
  }),
});

gameServer.define('race', RaceRoom);

void gameServer.listen(PORT, '0.0.0.0').then(() => {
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
