import { expect, test, type Page } from "@playwright/test";

// Exercise the local Worker's wire protocol without loading the editor or WebRTC.
async function connect(page: Page, room: string) {
  return page.evaluateHandle((name) => {
    const socket = new WebSocket(`/api/cowrite/${name}`);
    const messages: unknown[] = [];
    socket.onmessage = ({ data }) => messages.push(JSON.parse(data));
    return { socket, messages };
  }, room);
}

type Peer = Awaited<ReturnType<typeof connect>>;

async function next(peer: Peer) {
  await expect
    .poll(() =>
      peer.evaluate(
        ({ socket, messages }) => messages.length > 0 || socket.readyState === WebSocket.CLOSED,
      ),
    )
    .toBe(true);
  return peer.evaluate(
    ({ messages }) => messages.shift() as { type: string; room?: string; id?: string },
  );
}

test.beforeEach(async ({ page }) => {
  await page.goto("/underwritten-icon.svg");
});

test("only the server creates fresh invite links", async ({ page }) => {
  const a = await next(await connect(page, "new"));
  const b = await next(await connect(page, "new"));
  expect(a).toEqual({ type: "created", room: expect.stringMatching(/^[a-f0-9]{32}$/) });
  expect(b.room).not.toBe(a.room);
});

async function closed(peer: Peer) {
  // The local Vite WebSocket proxy can delay forwarding server closes until DO eviction.
  await expect
    .poll(() => peer.evaluate(({ socket }) => socket.readyState), { timeout: 15_000 })
    .toBe(3);
}

async function create(page: Page) {
  const host = await connect(page, "new");
  const { room } = await next(host);
  if (!room) throw new Error("No invite returned");
  return { host, room };
}

async function join(page: Page, { host, room }: Awaited<ReturnType<typeof create>>) {
  const guest = await connect(page, room);
  const message = await next(host);
  expect(message).toEqual({ type: "join", id: expect.any(String) });
  return { guest, id: message.id };
}

function send(peer: Peer, message: unknown) {
  return peer.evaluate(({ socket }, data) => socket.send(data), JSON.stringify(message));
}

test("guest departure and rejection free the invite; host departure expires it", async ({
  page,
}) => {
  const invite = await create(page);
  const { host, room } = invite;
  const a = await join(page, invite);
  const b = await join(page, invite);
  expect(a.id).not.toBe(b.id);
  await a.guest.evaluate(({ socket }) => socket.close());
  expect(await next(host)).toEqual({ type: "leave", id: a.id });
  await send(host, { type: "reject", id: b.id });
  expect(await next(host)).toEqual({ type: "leave", id: b.id });
  const c = await join(page, invite);
  await host.evaluate(({ socket }) => socket.close());
  await Promise.all([closed(b.guest), closed(c.guest)]);
  await closed(await connect(page, room));
  await closed(await connect(page, "0".repeat(32)));
});

const sdp = "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=sctp-port:5000\r\n";

test("forwarding an answer releases the pending socket", async ({ page }) => {
  const invite = await create(page);
  const { host } = invite;
  const { guest, id } = await join(page, invite);
  await send(host, { type: "offer", id, sdp });
  expect(await next(guest)).toEqual({ type: "offer", sdp });
  await send(guest, { type: "answer", sdp });
  expect(await next(host)).toEqual({ type: "answer", id, sdp });
  expect(await next(host)).toEqual({ type: "leave", id });
  await closed(guest);
  await join(page, invite);
});

test("invalid, premature and spoofed messages cannot reach the host", async ({ page }) => {
  const invite = await create(page);
  for (const bad of [
    { type: "answer", sdp },
    { type: "offer", id: "host", sdp },
    { type: "reject", id: "host" },
  ]) {
    const { guest, id } = await join(page, invite);
    await send(guest, bad);
    expect(await next(invite.host)).toEqual({ type: "leave", id });
  }
});
test("a guest cannot send other media, oversized SDP or extra fields", async ({ page }) => {
  const invite = await create(page);
  for (const bad of [
    { sdp: sdp + "m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n" },
    { sdp: sdp + "a=" + "x".repeat(65536) },
    { sdp, id: "spoof" },
  ]) {
    const { guest, id } = await join(page, invite);
    await send(invite.host, { type: "offer", id, sdp });
    await next(guest);
    await send(guest, { type: "answer", ...bad });
    expect(await next(invite.host)).toEqual({ type: "leave", id });
  }
});
test("a second offer cannot replace the first or affect another guest", async ({ page }) => {
  const invite = await create(page);
  const a = await join(page, invite);
  const b = await join(page, invite);
  const offer = { type: "offer", id: a.id, sdp };
  await send(invite.host, offer);
  expect(await next(a.guest)).toEqual({ type: "offer", sdp });
  await send(invite.host, offer);
  expect(await next(invite.host)).toEqual({ type: "leave", id: a.id });
  const otherSdp = sdp.replace("5000", "5001");
  await send(invite.host, { type: "offer", id: b.id, sdp: otherSdp });
  expect(await next(b.guest)).toEqual({ type: "offer", sdp: otherSdp });
});
