import { DurableObject } from "cloudflare:workers";

// Bounds simultaneous handshakes only. Connected WebRTC peers leave this queue.
const MAX_PENDING = 128;
const MAX_SIGNAL_BYTES = 64 * 1024;

function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function parseSignal(message) {
  if (
    typeof message !== "string" ||
    message.length > MAX_SIGNAL_BYTES ||
    new TextEncoder().encode(message).length > MAX_SIGNAL_BYTES
  )
    return null;
  let data;
  try {
    data = JSON.parse(message);
  } catch {
    return null;
  }
  const { type, id, sdp } = data ?? {};
  if (type !== "answer" && (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id))) return null;
  const keys = Object.keys(data).length;
  if (type === "reject" && keys === 2) return data;
  if (type !== "offer" && type !== "answer") return null;
  if (keys !== (type === "offer" ? 3 : 2)) return null;
  if (typeof sdp !== "string" || !/^v=0\r?\n/.test(sdp)) return null;
  const media = sdp.split(/[\r\n]+/).filter((line) => line.trimStart().startsWith("m="));
  if (
    media.length !== 1 ||
    !/^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel$/.test(media[0])
  )
    return null;
  return data;
}

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    const match = /^\/api\/cowrite\/(new|[0-9a-f]{32})$/.exec(url.pathname);
    if (!match) return new Response(null, { status: 404 });
    if (request.method !== "GET" || request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response(null, { status: 426 });
    }
    if (request.headers.get("Origin") !== url.origin) return new Response(null, { status: 403 });

    // A client-supplied room is always a guest request, even if no host exists.
    const room = match[1] === "new" ? randomId() : match[1];
    url.pathname = match[1] === "new" ? `/host/${room}` : "/guest";
    return env.ROOMS.getByName(room).fetch(url, { headers: { Upgrade: "websocket" } });
  },
};

export class InviteRoom extends DurableObject {
  host() {
    return this.ctx.getWebSockets("host").find((socket) => socket.readyState === WebSocket.OPEN);
  }

  fetch(request) {
    const room = new URL(request.url).pathname.match(/^\/host\/([a-f0-9]{32})$/)?.[1];
    const host = this.host();
    if (room && host) return new Response(null, { status: 409 });
    if (!room && !host) return new Response(null, { status: 404 });

    if (!room && this.ctx.getWebSockets("pending").length >= MAX_PENDING) {
      return new Response(null, { status: 429 });
    }

    const [client, server] = Object.values(new WebSocketPair());
    if (room) {
      this.ctx.acceptWebSocket(server, ["host"]);
      server.send(JSON.stringify({ type: "created", room }));
    } else {
      const id = randomId();
      // Tags and the phase survive hibernation without retaining the SDP.
      this.ctx.acceptWebSocket(server, ["pending", id]);
      server.serializeAttachment({ id, phase: "waiting" });
      host.send(JSON.stringify({ type: "join", id }));
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket, message) {
    const signal = parseSignal(message);
    const host = this.host();
    const state = socket.deserializeAttachment();
    if (!signal || !host) return socket.close(1008);
    const { type, id, sdp } = signal;
    if (state) {
      if (type !== "answer" || state.phase !== "offered") return socket.close(1008);
      socket.serializeAttachment({ id: state.id, phase: "answered" });
      host.send(JSON.stringify({ type, id: state.id, sdp }));
      return socket.close(1000);
    }
    if (type === "answer") return socket.close(1008);
    const [guest] = this.ctx.getWebSockets(id);
    // A pending guest can disappear while the host gathers ICE candidates.
    if (!guest || guest.readyState !== WebSocket.OPEN) return;
    if (type === "reject") return guest.close(1000);
    if (guest.deserializeAttachment().phase !== "waiting") return guest.close(1008);
    guest.serializeAttachment({ id, phase: "offered" });
    guest.send(JSON.stringify({ type, sdp }));
  }

  webSocketClose(socket) {
    socket.close(1000);
    const guest = socket.deserializeAttachment();
    if (guest) {
      this.host()?.send(JSON.stringify({ type: "leave", id: guest.id }));
    } else {
      for (const peer of this.ctx.getWebSockets()) peer.close(1000);
    }
  }

  webSocketError(socket) {
    this.webSocketClose(socket);
  }
}
