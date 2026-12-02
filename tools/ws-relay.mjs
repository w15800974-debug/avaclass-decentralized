// Minimal optional signaling relay for AvaClass ("custom WebSocket server" option in settings).
// Usage:  npm install ws  &&  node tools/ws-relay.mjs 8787
// Then enter  ws://YOUR-HOST:8787  in AvaClass -> Settings -> Signaling.
// The server only forwards JSON frames to the other sockets joined to the same channel.
import { WebSocketServer } from 'ws';

const port = Number(process.argv[2] || 8787);
const wss = new WebSocketServer({ port });
const channels = new Map();

wss.on('connection', (ws) => {
  let channel = null;
  ws.on('message', (raw) => {
    let data;
    try {
      data = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (data.t === 'join' && typeof data.ch === 'string') {
      channel = data.ch;
      if (!channels.has(channel)) channels.set(channel, new Set());
      channels.get(channel).add(ws);
      return;
    }
    if (data.t === 'msg' && channel && channels.has(channel)) {
      for (const peer of channels.get(channel)) {
        if (peer !== ws && peer.readyState === 1) peer.send(String(raw));
      }
    }
  });
  ws.on('close', () => {
    if (channel && channels.has(channel)) {
      channels.get(channel).delete(ws);
      if (channels.get(channel).size === 0) channels.delete(channel);
    }
  });
});

console.log(`AvaClass relay listening on ws://0.0.0.0:${port}`);
