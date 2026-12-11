import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

interface RoomPlayer {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  weapon: string;
  health: number;
  maxHealth: number;
  isDead: boolean;
  kills: number;
  color: string;
  ws: WebSocket;
}

interface RoomState {
  code: string;
  hostId: string;
  started: boolean;
  wave: number;
  players: Map<string, RoomPlayer>;
  createdAt: number;
}

const PLAYER_COLORS = ['#f59e0b', '#38bdf8', '#22c55e', '#e879f9'];
const rooms = new Map<string, RoomState>();

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function serializeRoom(room: RoomState) {
  return {
    code: room.code,
    hostId: room.hostId,
    started: room.started,
    wave: room.wave,
    players: Array.from(room.players.values()).map((p) => ({
      id: p.id,
      name: p.name,
      x: p.x,
      y: p.y,
      z: p.z,
      yaw: p.yaw,
      weapon: p.weapon,
      health: p.health,
      maxHealth: p.maxHealth,
      isDead: p.isDead,
      kills: p.kills,
      color: p.color,
    })),
  };
}

function broadcastRoom(room: RoomState, payload: unknown, excludeId?: string) {
  const raw = JSON.stringify(payload);
  for (const player of room.players.values()) {
    if (excludeId && player.id === excludeId) continue;
    if (player.ws.readyState === WebSocket.OPEN) {
      player.ws.send(raw);
    }
  }
}

function removePlayerFromRoom(playerId: string, roomCode: string | null) {
  if (!roomCode) return;
  const room = rooms.get(roomCode);
  if (!room) return;
  room.players.delete(playerId);
  if (room.players.size === 0) {
    rooms.delete(roomCode);
    return;
  }
  if (room.hostId === playerId) {
    const nextHost = room.players.values().next().value;
    if (nextHost) {
      room.hostId = nextHost.id;
    }
  }
  broadcastRoom(room, { type: 'room_state', room: serializeRoom(room) });
}

async function startServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', activeRooms: rooms.size });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/coop' });

  wss.on('connection', (ws) => {
    let clientId = `p_${Math.random().toString(36).slice(2, 10)}`;
    let currentRoomCode: string | null = null;

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as Record<string, unknown>;
        const type = String(msg.type || '');

        if (type === 'create_room') {
          if (currentRoomCode) removePlayerFromRoom(clientId, currentRoomCode);
          const playerId = typeof msg.playerId === 'string' && msg.playerId ? msg.playerId.slice(0, 64) : clientId;
          clientId = playerId;
          const name = typeof msg.name === 'string' && msg.name.trim() ? msg.name.trim().slice(0, 24) : 'Survivor';
          const code = generateRoomCode();
          const room: RoomState = {
            code,
            hostId: clientId,
            started: false,
            wave: 1,
            players: new Map(),
            createdAt: Date.now(),
          };
          room.players.set(clientId, {
            id: clientId,
            name,
            x: 0,
            y: 0,
            z: 6,
            yaw: 0,
            weapon: 'pistol',
            health: 100,
            maxHealth: 100,
            isDead: false,
            kills: 0,
            color: PLAYER_COLORS[0],
            ws,
          });
          rooms.set(code, room);
          currentRoomCode = code;
          ws.send(JSON.stringify({ type: 'room_joined', playerId: clientId, room: serializeRoom(room) }));
        } else if (type === 'join_room') {
          const code = String(msg.code || '').trim().toUpperCase();
          const room = rooms.get(code);
          if (!room) {
            ws.send(JSON.stringify({ type: 'room_error', message: 'Room not found. Check the 6-character code.' }));
            return;
          }
          if (room.players.size >= 4 && !room.players.has(String(msg.playerId || ''))) {
            ws.send(JSON.stringify({ type: 'room_error', message: 'Room is full (max 4 players).' }));
            return;
          }
          if (currentRoomCode && currentRoomCode !== code) {
            removePlayerFromRoom(clientId, currentRoomCode);
          }
          const playerId = typeof msg.playerId === 'string' && msg.playerId ? msg.playerId.slice(0, 64) : clientId;
          clientId = playerId;
          const name = typeof msg.name === 'string' && msg.name.trim() ? msg.name.trim().slice(0, 24) : 'Survivor';
          const idx = room.players.size % PLAYER_COLORS.length;
          room.players.set(clientId, {
            id: clientId,
            name,
            x: (idx - 1.5) * 2.2,
            y: 0,
            z: 6,
            yaw: 0,
            weapon: 'pistol',
            health: 100,
            maxHealth: 100,
            isDead: false,
            kills: 0,
            color: PLAYER_COLORS[idx],
            ws,
          });
          currentRoomCode = code;
          ws.send(JSON.stringify({ type: 'room_joined', playerId: clientId, room: serializeRoom(room) }));
          broadcastRoom(room, { type: 'room_state', room: serializeRoom(room) }, clientId);
        } else if (type === 'leave_room') {
          removePlayerFromRoom(clientId, currentRoomCode);
          currentRoomCode = null;
        } else if (type === 'start_match') {
          const room = currentRoomCode ? rooms.get(currentRoomCode) : undefined;
          if (!room || room.hostId !== clientId) return;
          room.started = true;
          room.wave = 1;
          broadcastRoom(room, { type: 'match_started', room: serializeRoom(room) });
        } else if (type === 'player_state') {
          const room = currentRoomCode ? rooms.get(currentRoomCode) : undefined;
          if (!room) return;
          const player = room.players.get(clientId);
          if (!player) return;
          if (typeof msg.x === 'number') player.x = msg.x;
          if (typeof msg.y === 'number') player.y = msg.y;
          if (typeof msg.z === 'number') player.z = msg.z;
          if (typeof msg.yaw === 'number') player.yaw = msg.yaw;
          if (typeof msg.weapon === 'string') player.weapon = msg.weapon.slice(0, 20);
          if (typeof msg.health === 'number') player.health = msg.health;
          if (typeof msg.maxHealth === 'number') player.maxHealth = msg.maxHealth;
          if (typeof msg.isDead === 'boolean') player.isDead = msg.isDead;
          if (typeof msg.kills === 'number') player.kills = msg.kills;

          broadcastRoom(
            room,
            {
              type: 'player_state',
              playerId: clientId,
              x: player.x,
              y: player.y,
              z: player.z,
              yaw: player.yaw,
              weapon: player.weapon,
              health: player.health,
              maxHealth: player.maxHealth,
              isDead: player.isDead,
              kills: player.kills,
            },
            clientId,
          );
        } else if (type === 'shoot' || type === 'zombie_sync' || type === 'zombie_damage' || type === 'pickup_sync' || type === 'pickup_claim' || type === 'wave_sync') {
          const room = currentRoomCode ? rooms.get(currentRoomCode) : undefined;
          if (!room) return;
          if (type === 'wave_sync' && typeof msg.wave === 'number') {
            room.wave = msg.wave;
          }
          broadcastRoom(room, { ...msg, senderId: clientId }, clientId);
        }
      } catch {
        // Ignore malformed packets
      }
    });

    ws.on('close', () => {
      removePlayerFromRoom(clientId, currentRoomCode);
      currentRoomCode = null;
    });
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(__dirname, 'dist');

  if (!isProd || !fs.existsSync(distPath)) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Dead Zone: Survival server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
