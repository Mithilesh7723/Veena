// =========================================================
// VEENA — Party Mode: High-Precision LAN WebSocket Server
// High-precision NTP + 6-digit room codes + synchronized queue + multi-peer arbitration
// Run: node server/partyServer.js
// =========================================================

import { WebSocketServer, WebSocket } from 'ws';
import { createServer } from 'http';
import { handleCatalogMiddleware } from './catalogMiddleware.js';
import { networkInterfaces } from 'os';
import { readFile, stat } from 'fs/promises';
import { join, extname, dirname, resolve, sep } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DIST_DIR = resolve(__dirname, '..', 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
};

async function serveStatic(req, res) {
  try {
    const urlObj = new URL(req.url, 'http://localhost');
    let pathname = decodeURIComponent(urlObj.pathname || '/');
    if (pathname === '/') pathname = '/index.html';

    let filePath = resolve(DIST_DIR, '.' + (pathname.startsWith('/') ? pathname : '/' + pathname));
    if (filePath !== DIST_DIR && !filePath.startsWith(DIST_DIR + sep)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    let valid = false;
    try {
      const st = await stat(filePath);
      if (st.isFile()) valid = true;
    } catch {}

    if (!valid) {
      filePath = join(DIST_DIR, 'index.html');
      try {
        const stIdx = await stat(filePath);
        valid = stIdx.isFile();
      } catch {
        valid = false;
      }
    }

    if (valid) {
      const ext = extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const data = await readFile(filePath);
      res.writeHead(200, {
        'Content-Type': contentType,
        'Access-Control-Allow-Origin': '*',
      });
      res.end(data);
      return;
    }
  } catch (err) {
    console.warn('[PartyServer] Error serving static file', err);
  }
  res.writeHead(404);
  res.end('Not Found');
}

const PORT = 8765;

// ---- Helpers ----------------------------------------------------------------

export function getLocalIp() {
  const ifaces = networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(ifaces)) {
    const lower = name.toLowerCase();
    const isVirtual = /^(docker|br-|veth|virbr|vmnet|vboxnet|tun|tap|wg|tailscale|zt|podman|cni)/.test(lower);
    for (const iface of ifaces[name] ?? []) {
      if (iface.internal || iface.family !== 'IPv4') continue;
      let score = isVirtual ? 0 : 10;
      if (!isVirtual) {
        if (iface.address.startsWith('192.168.')) score += 30;
        else if (iface.address.startsWith('10.')) score += 20;
        else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(iface.address)) score += 10;
        if (/^(wl|wlan|wifi|en|eth)/.test(lower)) score += 5;
      }
      candidates.push({ address: iface.address, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.address || '127.0.0.1';
}

function generateCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

// ---- Room management --------------------------------------------------------

/**
 * @typedef {{
 *   code: string,
 *   host: WebSocket | null,
 *   hostName: string,
 *   djDemocracy: boolean,
 *   queue: Array<any>,
 *   currentTrackIndex: number,
 *   currentTrack: any,
 *   playback: { isPlaying: boolean, position: number, anchorServerTime: number },
 *   peers: Map<string, { ws: WebSocket, name: string, lagMs: number }>,
 *   lastActionTime: number
 * }} Room
 */

/** @type {Map<string, Room>} */
const rooms = new Map();

function getOrCreateRoom(code) {
  if (!rooms.has(code)) {
    rooms.set(code, {
      code,
      host: null,
      hostName: 'Host',
      djDemocracy: false,
      queue: [],
      currentTrackIndex: 0,
      currentTrack: null,
      playback: {
        isPlaying: false,
        position: 0,
        anchorServerTime: 0,
        generation: 1,
      },
      peers: new Map(),
      lastActionTime: 0,
      activeBarrier: null,
      activeBarrierTimer: null,
    });
  }
  return rooms.get(code);
}

function extrapolatedPlayback(room, now = Date.now()) {
  const pb = room.playback;
  if (!pb.isPlaying) {
    return {
      isPlaying: false,
      position: pb.position || 0,
      anchorServerTime: now,
      generation: pb.generation || 1,
    };
  }
  const elapsedSec = Math.max(0, (now - (pb.anchorServerTime || now)) / 1000);
  return {
    isPlaying: true,
    position: (pb.position || 0) + elapsedSec,
    anchorServerTime: now,
    generation: pb.generation || 1,
  };
}

function releaseBarrier(room, barrierId) {
  if (!room.activeBarrier || (barrierId && room.activeBarrier.id !== barrierId)) return;
  if (room.activeBarrierTimer) {
    clearTimeout(room.activeBarrierTimer);
    room.activeBarrierTimer = null;
  }
  const barrier = room.activeBarrier;
  room.activeBarrier = null;

  const now = Date.now();
  const leadMs = Math.min(750, Math.max(550, barrier.maxLeadMs || 550));
  const scheduledAt = now + leadMs;
  const nextGen = (room.playback?.generation || 1) + 1;

  room.playback = {
    isPlaying: true,
    position: barrier.position,
    anchorServerTime: scheduledAt,
    generation: nextGen,
  };
  room.lastActionTime = now;

  broadcast(room, {
    type: 'sync_play',
    barrierId: barrier.id,
    track: barrier.track,
    queueIndex: barrier.queueIndex,
    position: barrier.position,
    scheduledAt,
    serverTime: now,
    generation: nextGen,
  });
}

function maybeReleaseBarrier(room) {
  if (!room.activeBarrier) return;
  const barrier = room.activeBarrier;
  const hostOpen = room.host && room.host.readyState === WebSocket.OPEN;
  if (hostOpen && !barrier.readyPeers.has('__host__')) return;
  for (const [id, peer] of room.peers.entries()) {
    if (peer.ws.readyState === WebSocket.OPEN && !barrier.readyPeers.has(id)) {
      return;
    }
  }
  releaseBarrier(room, barrier.id);
}

function broadcast(room, payload, excludeWs = null) {
  const msg = JSON.stringify(payload);
  if (room.host && room.host !== excludeWs && room.host.readyState === WebSocket.OPEN) {
    room.host.send(msg);
  }
  for (const { ws } of room.peers.values()) {
    if (ws !== excludeWs && ws.readyState === WebSocket.OPEN) {
      ws.send(msg);
    }
  }
}

function roomPeerList(room) {
  return [...room.peers.entries()].map(([id, { name, lagMs }]) => ({
    id,
    name,
    lagMs,
    driftMs: 0,
    connected: true,
    isHost: false,
  }));
}

// ---- HTTP & WebSocket Server Factory ----------------------------------------

let activeServerInstance = null;

export function startEmbeddedPartyServer(port = PORT) {
  if (activeServerInstance) return activeServerInstance;

  const server = createServer(async (req, res) => {
    if (!req.url) {
      res.writeHead(400);
      res.end();
      return;
    }
    const reqPath = req.url.split('?')[0];
    if (reqPath === '/ping') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ status: 'ok', server: 'veena_party' }));
      return;
    }

    // Embedded Catalog, Autocomplete & InnerTube API
    if (await handleCatalogMiddleware(req, res)) {
      return;
    }

    // Pre-check room existence before joining
    if (reqPath === '/api/party/room') {
      const urlObj = new URL(req.url, 'http://localhost');
      const code = urlObj.searchParams.get('code') || '';
      const room = rooms.get(code);
      const found = !!(room && room.host && room.host.readyState === WebSocket.OPEN);

      res.writeHead(found ? 200 : 404, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(JSON.stringify({
        status: found ? 'ok' : 'error',
        found,
        code,
        hostName: room?.hostName || 'Host',
        djDemocracy: room?.djDemocracy ?? false,
      }));
      return;
    }

    // Return host local IP
    if (reqPath === '/host' || reqPath === '/api/party/ip') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ip: getLocalIp(), port }));
      return;
    }

    await serveStatic(req, res);
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws) => {
  let peerId = uid();
  let peerName = 'Guest';
  let peerRoom = null;
  let peerRole = 'guest';

  // Per-connection rate limiting (max 35 messages/sec)
  let msgCount = 0;
  let lastWindowReset = Date.now();
  const MAX_MSGS_PER_SEC = 35;

  ws.on('message', (raw) => {
    const now = Date.now();
    if (now - lastWindowReset > 1000) {
      msgCount = 0;
      lastWindowReset = now;
    }
    msgCount++;
    if (msgCount > MAX_MSGS_PER_SEC) {
      return;
    }

    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    switch (msg.type) {
      case 'join': {
        const code = msg.code ?? generateCode();
        peerRole = msg.role ?? 'guest';
        peerName = msg.name ?? 'Guest';

        if (peerRole !== 'host') {
          const existing = rooms.get(code);
          if (!existing || !existing.host || existing.host.readyState !== WebSocket.OPEN) {
            ws.send(JSON.stringify({
              type: 'error',
              code: 'ROOM_NOT_FOUND',
              message: `Session "${code}" does not exist or has expired. Make sure the Host is actively hosting this session.`,
            }));
            break;
          }
          peerRoom = existing;
        } else {
          peerRoom = getOrCreateRoom(code);
        }

        if (peerRole === 'host') {
          const prevHost = peerRoom.host;
          if (prevHost && prevHost !== ws && prevHost.readyState === WebSocket.OPEN) {
            try { prevHost.close(4001, 'Replaced by new host connection'); } catch {}
          }
          peerRoom.host = ws;
          peerRoom.hostName = peerName;
          if (Array.isArray(msg.queue) && msg.queue.length > 0) {
            peerRoom.queue = msg.queue;
            peerRoom.currentTrackIndex = msg.currentTrackIndex ?? 0;
            peerRoom.currentTrack = peerRoom.queue[peerRoom.currentTrackIndex] || null;
          }
          ws.send(JSON.stringify({
            type: 'room_state',
            room: {
              code,
              hostName: peerName,
              djDemocracy: peerRoom.djDemocracy,
              queue: peerRoom.queue,
              currentTrackIndex: peerRoom.currentTrackIndex,
              currentTrack: peerRoom.currentTrack,
              playback: peerRoom.playback,
              peers: roomPeerList(peerRoom),
            },
          }));
        } else {
          // Strict Guest Check: Room must already exist and have an active host
          if (!peerRoom.host || peerRoom.host.readyState !== WebSocket.OPEN) {
            ws.send(JSON.stringify({
              type: 'error',
              code: 'ROOM_NOT_FOUND',
              message: `No active party room #${code} found. Verify the room code or ensure host is online.`,
            }));
            break;
          }

          peerRoom.peers.set(peerId, { ws, name: peerName, lagMs: 0 });

          // Send complete authoritative room snapshot with live extrapolated playhead to late joiner
          const liveNow = Date.now();
          ws.send(JSON.stringify({
            type: 'room_state',
            room: {
              code,
              hostName: peerRoom.hostName,
              djDemocracy: peerRoom.djDemocracy,
              queue: peerRoom.queue,
              currentTrackIndex: peerRoom.currentTrackIndex,
              currentTrack: peerRoom.currentTrack,
              playback: extrapolatedPlayback(peerRoom, liveNow),
              peers: roomPeerList(peerRoom),
            },
          }));

          // Notify host of new peer
          if (peerRoom.host.readyState === WebSocket.OPEN) {
            peerRoom.host.send(JSON.stringify({
              type: 'peer_joined',
              peer: { id: peerId, name: peerName, lagMs: 0, driftMs: 0, connected: true },
            }));
          }

          // Late joiner already receives room.playback & room.currentTrack inside room_state above.
        }
        break;
      }

      // V-Clock NTP Ping-Pong
      case 'ntp_ping': {
        const t1 = Date.now();
        ws.send(JSON.stringify({ type: 'ntp_response', t0: msg.t0, t1, t2: Date.now() }));
        break;
      }

      // Host toggles DJ Democracy
      case 'set_dj_democracy': {
        if (!peerRoom || ws !== peerRoom.host) break;
        peerRoom.djDemocracy = !!msg.enabled;
        broadcast(peerRoom, { type: 'dj_democracy_changed', enabled: peerRoom.djDemocracy });
        break;
      }

      // Update peer name
      case 'update_name': {
        if (!peerRoom) break;
        const newName = (msg.name || '').trim();
        if (newName) {
          peerName = newName;
          if (ws === peerRoom.host) {
            peerRoom.hostName = newName;
          }
          const peer = peerRoom.peers.get(peerId);
          if (peer) peer.name = newName;
          broadcast(peerRoom, {
            type: 'peer_updated',
            peer: { id: peerId, name: newName, isHost: ws === peerRoom.host, connected: true },
          });
        }
        break;
      }

      // Two-Phase Pre-Buffered Barrier Sync (PREPARE -> READY_ACK -> GO_AT)
      case 'prepare_track': {
        if (!peerRoom) break;
        const isAuthorized = ws === peerRoom.host || peerRoom.djDemocracy;
        if (!isAuthorized) {
          ws.send(JSON.stringify({ type: 'error', code: 'DJ_DEMOCRACY_DISABLED', message: 'Only the host can change or prepare tracks.' }));
          break;
        }
        if (!msg.track) break;

        if (peerRoom.activeBarrierTimer) {
          clearTimeout(peerRoom.activeBarrierTimer);
          peerRoom.activeBarrierTimer = null;
        }

        const barrierId = msg.barrierId || uid();
        const pos = Number(msg.position) || 0;
        peerRoom.currentTrack = msg.track;
        if (typeof msg.queueIndex === 'number' && msg.queueIndex >= 0) {
          peerRoom.currentTrackIndex = msg.queueIndex;
        }
        peerRoom.playback = {
          isPlaying: false,
          position: pos,
          anchorServerTime: now,
          generation: (peerRoom.playback?.generation || 1) + 1,
        };
        peerRoom.activeBarrier = {
          id: barrierId,
          track: msg.track,
          queueIndex: peerRoom.currentTrackIndex,
          position: pos,
          readyPeers: new Set(),
          maxLeadMs: 550,
        };
        const targetRoom = peerRoom;
        peerRoom.activeBarrierTimer = setTimeout(() => {
          releaseBarrier(targetRoom, barrierId);
        }, 3500);

        broadcast(peerRoom, {
          type: 'prepare_track',
          barrierId,
          track: msg.track,
          queueIndex: peerRoom.currentTrackIndex,
          position: pos,
          timeoutMs: 3500,
          generation: peerRoom.playback.generation,
        });
        break;
      }

      case 'ready_ack': {
        if (!peerRoom || !peerRoom.activeBarrier) break;
        if (peerRoom.activeBarrier.id !== msg.barrierId) break;
        const senderKey = ws === peerRoom.host ? '__host__' : peerId;
        peerRoom.activeBarrier.readyPeers.add(senderKey);
        const lead = Math.min(750, Math.max(550, Number(msg.minLeadMs) || 550));
        if (lead > peerRoom.activeBarrier.maxLeadMs) {
          peerRoom.activeBarrier.maxLeadMs = lead;
        }
        maybeReleaseBarrier(peerRoom);
        break;
      }

      case 'host_sync_state': {
        if (!peerRoom || ws !== peerRoom.host) break;
        if (Array.isArray(msg.queue)) {
          peerRoom.queue = msg.queue;
        }
        if (typeof msg.currentTrackIndex === 'number') {
          peerRoom.currentTrackIndex = msg.currentTrackIndex;
        }
        if (msg.track !== undefined) {
          peerRoom.currentTrack = msg.track;
        }
        if (!msg.beacon) {
          peerRoom.playback = {
            isPlaying: !!msg.isPlaying,
            position: Number(msg.position) || 0,
            anchorServerTime: Number(msg.anchorServerTime) || now,
            generation: (peerRoom.playback?.generation || 1) + 1,
          };
        } else if (!peerRoom.activeBarrier && peerRoom.currentTrack) {
          const ex = extrapolatedPlayback(peerRoom, now);
          broadcast(peerRoom, {
            type: 'host_phase_beacon',
            track: peerRoom.currentTrack,
            currentTrackIndex: peerRoom.currentTrackIndex,
            isPlaying: ex.isPlaying,
            position: ex.position,
            anchorServerTime: ex.anchorServerTime,
            generation: peerRoom.playback?.generation || 1,
          }, ws);
        }
        break;
      }

      case 'request_sync_state': {
        if (!peerRoom) break;
        const liveNow = Date.now();
        ws.send(JSON.stringify({
          type: 'room_state',
          room: {
            code: peerRoom.code,
            hostName: peerRoom.hostName,
            djDemocracy: peerRoom.djDemocracy,
            queue: peerRoom.queue,
            currentTrackIndex: peerRoom.currentTrackIndex,
            currentTrack: peerRoom.currentTrack,
            playback: extrapolatedPlayback(peerRoom, liveNow),
            peers: roomPeerList(peerRoom),
          },
        }));
        break;
      }

      case 'request_add_queue': {
        if (!peerRoom || !msg.track) break;
        const requestedBy = msg.requestedBy || peerName || 'Guest';
        peerRoom.queue.push(msg.track);
        broadcast(peerRoom, {
          type: 'queue_update',
          track: msg.track,
          requestedBy,
        });
        break;
      }

      case 'request_acoustic_chirp':
      case 'acoustic_ping': {
        if (!peerRoom) break;
        broadcast(peerRoom, msg, ws);
        break;
      }

      // Synchronize entire party queue across all devices
      case 'sync_queue': {
        if (!peerRoom) break;
        const isAuthorized = ws === peerRoom.host || peerRoom.djDemocracy;
        if (!isAuthorized) {
          ws.send(JSON.stringify({ type: 'error', code: 'DJ_DEMOCRACY_DISABLED', message: 'Only the host can modify the party queue.' }));
          break;
        }
        if (Array.isArray(msg.queue)) {
          peerRoom.queue = msg.queue;
          peerRoom.currentTrackIndex = msg.currentTrackIndex ?? 0;
          peerRoom.currentTrack = peerRoom.queue[peerRoom.currentTrackIndex] || null;
          broadcast(peerRoom, {
            type: 'queue_synced',
            queue: peerRoom.queue,
            currentTrackIndex: peerRoom.currentTrackIndex,
            currentTrack: peerRoom.currentTrack,
          });
        }
        break;
      }

      // Request Next Track (Multi-peer arbitration with 400ms debounce)
      case 'request_next': {
        if (!peerRoom) break;
        const isAuthorized = ws === peerRoom.host || peerRoom.djDemocracy;
        if (!isAuthorized) {
          ws.send(JSON.stringify({ type: 'error', code: 'DJ_DEMOCRACY_DISABLED', message: 'Only the host can change tracks.' }));
          break;
        }
        if (now - peerRoom.lastActionTime < 400) break;
        peerRoom.lastActionTime = now;

        if (peerRoom.queue.length > 0) {
          peerRoom.currentTrackIndex = (peerRoom.currentTrackIndex + 1) % peerRoom.queue.length;
          peerRoom.currentTrack = peerRoom.queue[peerRoom.currentTrackIndex];
          peerRoom.playback.isPlaying = true;
          peerRoom.playback.position = 0;
          peerRoom.playback.anchorServerTime = now + 550;
          peerRoom.playback.generation = (peerRoom.playback.generation || 1) + 1;

          broadcast(peerRoom, {
            type: 'track_changed',
            track: peerRoom.currentTrack,
            queueIndex: peerRoom.currentTrackIndex,
            position: 0,
            scheduledAt: peerRoom.playback.anchorServerTime,
            generation: peerRoom.playback.generation,
          });
        }
        break;
      }

      // Request Previous Track
      case 'request_prev': {
        if (!peerRoom) break;
        const isAuthorized = ws === peerRoom.host || peerRoom.djDemocracy;
        if (!isAuthorized) {
          ws.send(JSON.stringify({ type: 'error', code: 'DJ_DEMOCRACY_DISABLED', message: 'Only the host can change tracks.' }));
          break;
        }
        if (now - peerRoom.lastActionTime < 400) break;
        peerRoom.lastActionTime = now;

        if (peerRoom.queue.length > 0) {
          peerRoom.currentTrackIndex = Math.max(0, peerRoom.currentTrackIndex - 1);
          peerRoom.currentTrack = peerRoom.queue[peerRoom.currentTrackIndex];
          peerRoom.playback.isPlaying = true;
          peerRoom.playback.position = 0;
          peerRoom.playback.anchorServerTime = now + 550;
          peerRoom.playback.generation = (peerRoom.playback.generation || 1) + 1;

          broadcast(peerRoom, {
            type: 'track_changed',
            track: peerRoom.currentTrack,
            queueIndex: peerRoom.currentTrackIndex,
            position: 0,
            scheduledAt: peerRoom.playback.anchorServerTime,
            generation: peerRoom.playback.generation,
          });
        }
        break;
      }

      // Playback Controls
      case 'broadcast_play': {
        if (!peerRoom) break;
        const isAuthorized = ws === peerRoom.host || peerRoom.djDemocracy;
        if (!isAuthorized) {
          ws.send(JSON.stringify({ type: 'error', code: 'DJ_DEMOCRACY_DISABLED', message: 'Only the host can control playback.' }));
          break;
        }

        peerRoom.currentTrack = msg.track || peerRoom.currentTrack;
        peerRoom.playback.isPlaying = true;
        peerRoom.playback.position = msg.position || 0;
        peerRoom.playback.anchorServerTime = msg.scheduledAt || (now + 550);
        peerRoom.playback.generation = (peerRoom.playback.generation || 1) + 1;

        broadcast(peerRoom, {
          type: 'play_scheduled',
          track: peerRoom.currentTrack,
          position: peerRoom.playback.position,
          scheduledAt: peerRoom.playback.anchorServerTime,
          generation: peerRoom.playback.generation,
        }, ws);
        break;
      }

      case 'broadcast_pause': {
        if (!peerRoom) break;
        const isAuthorized = ws === peerRoom.host || peerRoom.djDemocracy;
        if (!isAuthorized) {
          ws.send(JSON.stringify({ type: 'error', code: 'DJ_DEMOCRACY_DISABLED', message: 'Only the host can control playback.' }));
          break;
        }

        peerRoom.playback.isPlaying = false;
        peerRoom.playback.position = msg.position ?? peerRoom.playback.position;
        peerRoom.playback.anchorServerTime = msg.serverTime || now;
        peerRoom.playback.generation = (peerRoom.playback.generation || 1) + 1;

        broadcast(peerRoom, {
          type: 'pause',
          serverTime: peerRoom.playback.anchorServerTime,
          position: peerRoom.playback.position,
          generation: peerRoom.playback.generation,
        }, ws);
        break;
      }

      case 'broadcast_seek': {
        if (!peerRoom) break;
        const isAuthorized = ws === peerRoom.host || peerRoom.djDemocracy;
        if (!isAuthorized) {
          ws.send(JSON.stringify({ type: 'error', code: 'DJ_DEMOCRACY_DISABLED', message: 'Only the host can seek.' }));
          break;
        }

        peerRoom.playback.position = msg.position || 0;
        peerRoom.playback.anchorServerTime = msg.serverTime || now;
        peerRoom.playback.generation = (peerRoom.playback.generation || 1) + 1;

        broadcast(peerRoom, {
          type: 'seek',
          position: peerRoom.playback.position,
          scheduledAt: peerRoom.playback.anchorServerTime,
          generation: peerRoom.playback.generation,
        }, ws);
        break;
      }

      case 'broadcast_queue': {
        if (!peerRoom) break;
        const isAuthorized = ws === peerRoom.host || peerRoom.djDemocracy;
        if (!isAuthorized) break;
        if (msg.track) {
          peerRoom.queue.push(msg.track);
          broadcast(peerRoom, { type: 'queue_update', track: msg.track }, ws);
        }
        break;
      }

      case 'latency_report': {
        if (!peerRoom) break;
        const peer = peerRoom.peers.get(peerId);
        if (peer) {
          const nextLag = Math.max(0, Math.min(5000, Math.round(Number(msg.lagMs) || 0)));
          if (Math.abs(nextLag - (peer.lagMs || 0)) >= 2) {
            peer.lagMs = nextLag;
            broadcast(peerRoom, {
              type: 'peer_updated',
              peer: { id: peerId, name: peer.name, isHost: false, lagMs: peer.lagMs, connected: true },
            });
          }
        }
        break;
      }
    }
  });

  ws.on('close', () => {
    if (!peerRoom) return;
    if (peerRole === 'host') {
      if (peerRoom.host === ws) {
        peerRoom.host = null;
        broadcast(peerRoom, { type: 'error', code: 'HOST_DISCONNECTED', message: 'Host disconnected from room.' });
      }
    } else {
      peerRoom.peers.delete(peerId);
      if (peerRoom.host?.readyState === WebSocket.OPEN) {
        peerRoom.host.send(JSON.stringify({ type: 'peer_left', peerId }));
      }
    }
    if (!peerRoom.host && peerRoom.peers.size === 0) {
      if (peerRoom.activeBarrierTimer) {
        clearTimeout(peerRoom.activeBarrierTimer);
        peerRoom.activeBarrierTimer = null;
      }
      peerRoom.activeBarrier = null;
      rooms.delete(peerRoom.code);
    } else {
      maybeReleaseBarrier(peerRoom);
    }
  });
  });

  // Keep-alive WebSocket heartbeat to reap dead half-open mobile sockets
  const heartbeat = setInterval(() => {
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        try { client.ping(); } catch {}
      }
    });
  }, 25000);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();

  server.on('error', (err) => {
    clearInterval(heartbeat);
    activeServerInstance = null;
    if (err && err.code === 'EADDRINUSE') {
      console.warn(`[PartyServer] Port ${port} already in use; reusing existing listener.`);
    } else {
      console.warn('[PartyServer] Server error:', err?.message || err);
    }
  });

  server.on('close', () => {
    clearInterval(heartbeat);
    if (activeServerInstance?.server === server) {
      activeServerInstance = null;
    }
  });

  server.listen(port, '0.0.0.0', () => {
    const ip = getLocalIp();
    console.log('\n╔═══════════════════════════════════════╗');
    console.log('║   🎵  VEENA Party Mode Server  🎵     ║');
    console.log('╚═══════════════════════════════════════╝');
    console.log(`\n  Local:   ws://localhost:${port}`);
    console.log(`  LAN:     ws://${ip}:${port}`);
    console.log(`  HTTP:    http://${ip}:${port}/host\n`);
  });

  activeServerInstance = { server, wss };
  return activeServerInstance;
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  startEmbeddedPartyServer(PORT);
}
