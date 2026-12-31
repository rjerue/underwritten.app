import { Check, Link2, LogOut, Users } from "lucide-react";
import { createPortal, flushSync } from "react-dom";
import { LiveCursors, parseCursor, type PeerCursor } from "./live-cursors";
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Button } from "./ui/button";

import { DraftStream, SharedText } from "./cowrite-text";
type Props = {
  markdown: string;
  identity: string;
  folder: FileSystemDirectoryHandle | null;
  epoch: RefObject<number>;
  conflict: boolean;
  live: {
    editor: import("slate").Editor;
    start: (role: "host" | "guest", markdown: string) => void;
    hostLost: () => void;
    receive: (markdown: string) => void;
  };
};

export function Cowrite(props: Props) {
  const [room, setRoom] = useState<string | null>(() => invitation());
  const [started, setStarted] = useState(false);
  useLayoutEffect(() => {
    // Only idle guests follow the fragment; never interrupt a host or a joined writer.
    if (room === "" || started) return;
    const visit = () => setRoom(invitation());
    visit();
    window.addEventListener("hashchange", visit);
    return () => window.removeEventListener("hashchange", visit);
  }, [room, started]);
  if (room !== null)
    return (
      <Session
        {...props}
        room={room}
        started={started}
        setStarted={setStarted}
        close={() => {
          if (room && room === invitation())
            history.replaceState(history.state, "", location.pathname + location.search);
          setRoom(null);
        }}
      />
    );
  return (
    <Button
      type="button"
      size="icon"
      variant="outline"
      data-testid="workspace-collaborate"
      title="Co-write"
      aria-label="Co-write"
      onClick={() => setRoom("")}
    >
      <Users className="size-4" />
    </Button>
  );
}

const cloudflare = "stun:stun.cloudflare.com:3478";
const validRoom = /^[a-f0-9]{32}$/;
function invitation() {
  return location.hash.startsWith("#join=") ? location.hash.slice(6) || "invalid" : null;
}

class RelayError extends Error {}

function signal(type: "offer" | "answer", sdp: unknown): RTCSessionDescriptionInit {
  if (
    typeof sdp !== "string" ||
    new TextEncoder().encode(sdp).length > 64 * 1024 ||
    !/^m=application /m.test(sdp) ||
    /^m=(?!application )/m.test(sdp)
  )
    throw Error();
  if (/^\s*a=candidate:[^\r\n]*\btyp\s+relay\b/im.test(sdp)) throw new RelayError();
  return { type, sdp };
}

type Target = Pick<Props, "identity" | "folder" | "markdown"> & { epoch: number };

function matches(target: Target, props: Props) {
  return (
    !props.conflict &&
    target.epoch === props.epoch.current &&
    target.identity === props.identity &&
    target.folder === props.folder
  );
}

function displayName(value: string) {
  return Array.from(
    value
      .replace(/[\p{Cc}\p{Bidi_Control}]/gu, "")
      .trim()
      .replace(/\s+/g, " "),
  )
    .slice(0, 32)
    .join("");
}
function fallback(id: number) {
  return id === 0 ? "Host" : id === 1 ? "Guest" : `Guest ${id}`;
}

type Link = {
  id: number;
  name?: string;
  pc: RTCPeerConnection;
  dc?: RTCDataChannel;
  stream?: DraftStream;
  text?: SharedText;
  ready: boolean;
  signalId?: string;
  timer?: number;
  gathering?: number;
  answered?: boolean;
};
function Session(
  props: Props & {
    room: string;
    started: boolean;
    setStarted: (value: boolean) => void;
    close: () => void;
  },
) {
  const { markdown, identity, folder, epoch, close, room } = props;
  const role = room ? "guest" : "host";
  const socket = useRef<WebSocket | null>(null);
  const waiting = useRef<number | undefined>(undefined);
  const [url, setUrl] = useState("");
  const { started, setStarted } = props;
  const latest = useRef(props);
  const target = useRef<Target | null>(null);
  const applying = useRef(false);
  const [connected, setConnected] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  // The host maintains an independent ordered edit/ack history per connection.
  // Guests have a single link (id 0) and never receive another guest's SDP.
  const links = useRef(new Map<number, Link>());
  const shared = useRef<string | null>(null);
  const [members, setMembers] = useState<number[]>([]);
  const [name, setName] = useState("");
  const [names, setNames] = useState<Record<number, string>>({});
  const participants = useRef<HTMLDialogElement>(null);
  const known = useRef(new Set<number>());
  const [me, setMe] = useState(0);
  const [cursors, setCursors] = useState<Record<number, PeerCursor | null>>({});
  const [original] = useState(() => ({ markdown, identity, folder, epoch: epoch.current }));
  const [status, setStatus] = useState("");
  function originalChanged(current: Props) {
    return !matches(original, current) || original.markdown !== current.markdown;
  }
  const changed = originalChanged(props);
  const [notice, setNotice] = useState("");
  function release(link: Link) {
    clearTimeout(link.gathering);
    clearTimeout(link.timer);
    links.current.delete(link.id);
    link.dc?.close();
    link.pc.close();
  }
  function closeSocket() {
    clearTimeout(waiting.current);
    const ws = socket.current;
    socket.current = null;
    ws?.close();
    setUrl("");
  }
  function stop(reason = "Disconnected") {
    closeSocket();
    setStarted(false);
    for (const link of links.current.values()) release(link);
    shared.current = null;
    setMembers([]);
    setCursors({});
    if (target.current) {
      target.current = null;
      close();
      return;
    }
    setStatus(reason);
  }
  function roster() {
    const ids = [
      0,
      ...Array.from(links.current.values())
        .filter((l) => l.ready)
        .map((l) => l.id),
    ];
    const labels = ids.map((id) =>
      id === 0 ? displayName(name) : (links.current.get(id)?.name ?? ""),
    );
    setNames(Object.fromEntries(ids.map((id, i) => [id, labels[i]])));
    setMembers(ids);
    for (const link of links.current.values())
      if (link.ready) {
        try {
          link.stream!.send("roster:" + JSON.stringify({ ids, labels, you: link.id }));
        } catch {
          link.dc?.close();
        }
      }
  }
  function drop(link: Link, reason = "Disconnected") {
    if (links.current.get(link.id) !== link) return;
    const hosting = link.signalId !== undefined && socket.current;
    if (hosting && !link.ready && !link.answered && hosting.readyState === WebSocket.OPEN)
      hosting.send(JSON.stringify({ type: "reject", id: link.signalId }));
    if (!hosting && links.current.size === 1) return stop(reason);
    release(link);
    setCursors((old) => ({ ...old, [link.id]: null }));
    if (target.current) roster();
    if (reason !== "Disconnected") setNotice(reason);
  }
  function publish(next: string, except?: Link) {
    shared.current = next;
    for (const link of links.current.values()) {
      if (!link.ready || link === except || !link.text || link.text.value === next) continue;
      try {
        link.stream!.send(link.text.edit(next));
      } catch {
        link.dc?.close();
      }
    }
  }
  const broadcastCursor = useCallback((id: number, cursor: PeerCursor | null, except?: Link) => {
    const doc = target.current;
    if (!doc || !matches(doc, latest.current) || applying.current) return;
    for (const link of links.current.values())
      if (link.ready && link !== except) {
        try {
          link.stream!.send("cursor:" + JSON.stringify({ id, cursor }));
        } catch {
          link.dc?.close();
        }
      }
  }, []);
  const sendCursor = useCallback(
    (cursor: PeerCursor | null) => broadcastCursor(0, cursor),
    [broadcastCursor],
  );
  // Bind the live channel to one editor activation, not just a path (two
  // untitled tabs can have identical names). Check before *every* local send.
  useLayoutEffect(() => {
    latest.current = props;
    const doc = target.current;
    if (!doc) {
      if (socket.current && !room && changed) stop("Share link revoked.");
      return;
    }
    if (!matches(doc, props)) return stop();
    if (markdown === doc.markdown) return;
    doc.markdown = markdown;
    if (applying.current) return;
    publish(markdown.replace(/\r\n?/g, "\n"));
  });

  function startLive(side: "host" | "guest", value: string) {
    const before = latest.current;
    if (target.current || originalChanged(before)) throw Error();
    flushSync(() => before.live.start(side, value));
    const current = latest.current;
    if (current.conflict || (side === "guest" && current.epoch.current === original.epoch))
      throw Error();
    target.current = {
      identity: current.identity,
      folder: current.folder,
      epoch: current.epoch.current,
      markdown: current.markdown,
    };
    dialog.current?.close();
    setConnected(true);
  }

  useLayoutEffect(() => {
    dialog.current?.showModal();
    const leave = () => {
      if (socket.current || links.current.size || target.current) stop();
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, []);

  function connectLink() {
    if (socket.current || originalChanged(latest.current)) return;
    if (room && !validRoom.test(room)) return setStatus("Invalid or expired share link.");
    const path = new URL(`/api/cowrite/${room || "new"}`, location.origin);
    path.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    let ws: WebSocket;
    try {
      ws = new WebSocket(path);
    } catch {
      return stop("Could not connect to the share service.");
    }
    socket.current = ws;
    setStarted(true);
    setNotice("");
    setStatus(room ? "Connecting…" : "Creating link…");
    function unavailable() {
      if (socket.current !== ws) return;
      if (!target.current)
        return stop(
          room
            ? "Share link expired or unavailable. Ask the host for a new link."
            : "Could not keep the share link open. Try again.",
        );
      closeSocket();
      for (const peer of links.current.values()) if (!peer.ready && !peer.answered) release(peer);
      setNotice("Share link expired. Existing writers can keep editing.");
    }
    waiting.current = window.setTimeout(unavailable, 30000);
    ws.onclose = ws.onerror = unavailable;
    ws.onmessage = async ({ data }) => {
      if (socket.current !== ws) return;
      try {
        const message = JSON.parse(data);
        const { type, id, sdp } = message;
        if (room) {
          if (type !== "offer" || links.current.size) return unavailable();
          clearTimeout(waiting.current);
          await negotiate(ws, { role: "guest", sdp });
          return;
        }
        if (
          type === "created" &&
          typeof message.room === "string" &&
          validRoom.test(message.room)
        ) {
          clearTimeout(waiting.current);
          setUrl(`${location.origin}/#join=${message.room}`);
          startLive("host", latest.current.markdown);
          shared.current = latest.current.markdown.replace(/\r\n?/g, "\n");
          roster();
          focusWriting();
          return;
        }
        if (typeof id !== "string") return unavailable();
        const peer = Array.from(links.current.values()).find((link) => link.signalId === id);
        if (type === "join" && !peer) {
          await negotiate(ws, { role: "host", id });
        } else if (peer && !peer.ready && !peer.answered) {
          if (type === "leave") release(peer);
          if (type === "answer") {
            try {
              const answer = signal("answer", sdp);
              peer.answered = true;
              await peer.pc.setRemoteDescription(answer);
            } catch {
              drop(peer, "Could not connect a writer.");
            }
          }
        }
      } catch {
        unavailable();
      }
    };
  }

  async function negotiate(
    ws: WebSocket,
    peer: { role: "host"; id: string } | { role: "guest"; sdp: unknown },
  ) {
    let link: Link | undefined;
    try {
      const offer = peer.role === "guest" ? signal("offer", peer.sdp) : null;
      const label = "markdown-live-group-v1";
      const connection = new RTCPeerConnection({
        iceServers: [{ urls: cloudflare }],
      });
      let id = offer ? 0 : 1;
      while (links.current.has(id)) id++;
      const endpoint: Link = { id, pc: connection, ready: false };
      link = endpoint;
      if (peer.role === "host") endpoint.signalId = peer.id;
      endpoint.timer = window.setTimeout(
        () => drop(endpoint, "Direct connection timed out. Try another network."),
        45000,
      );
      links.current.set(id, endpoint);
      const active = () => links.current.get(id) === endpoint;
      const end = () => {
        if (
          active() &&
          peer.role === "guest" &&
          endpoint.ready &&
          target.current &&
          matches(target.current, latest.current)
        )
          latest.current.live.hostLost();
        drop(
          endpoint,
          !endpoint.ready ? "Direct connection failed. Try another network." : "Disconnected",
        );
      };
      connection.onconnectionstatechange = () => {
        if (["failed", "disconnected", "closed"].includes(connection.connectionState)) end();
      };
      function sendDescription() {
        if (active() && connection.localDescription) {
          clearTimeout(endpoint.gathering);
          connection.onicegatheringstatechange = null;
          if (socket.current !== ws || ws.readyState !== WebSocket.OPEN) return end();
          const { type, sdp } = connection.localDescription;
          ws.send(JSON.stringify({ type, id: endpoint.signalId, sdp }));
          // After the answer, only WebRTC determines whether the connection succeeds.
          if (peer.role === "guest") closeSocket();
        }
      }
      connection.onicegatheringstatechange = () => {
        if (connection.iceGatheringState === "complete") sendDescription();
        else if (connection.iceGatheringState === "gathering") {
          // Blocked STUN can stall gathering on a LAN. Use the direct candidates
          // already collected rather than waiting for every STUN retry.
          endpoint.gathering = window.setTimeout(() => {
            if (/^a=candidate:/m.test(connection.localDescription?.sdp ?? "")) sendDescription();
          }, 4000);
        }
      };
      function attach(dc: RTCDataChannel) {
        if (
          !active() ||
          endpoint.dc ||
          dc.label !== label ||
          !dc.ordered ||
          dc.maxRetransmits !== null ||
          dc.maxPacketLifeTime !== null
        ) {
          dc.close();
          return;
        }
        endpoint.dc = dc;
        const transport = (endpoint.stream = new DraftStream(dc, end));
        dc.onclose = end;
        dc.onerror = end;
        const text = (endpoint.text = new SharedText(null));
        dc.onopen = () => {
          if (!active()) return;
          if (peer.role === "host") {
            try {
              if (
                !target.current ||
                !matches(target.current, latest.current) ||
                shared.current === null
              )
                throw Error();
              const value = shared.current;
              endpoint.text = new SharedText(value);
              transport.send(value);
              ready();
              roster();
            } catch {
              end();
            }
          }
        };
        function ready() {
          endpoint.ready = true;
          clearTimeout(endpoint.timer);
        }
        dc.onmessage = ({ data }) => {
          if (!active()) return;
          try {
            const message = transport.receive(data);
            if (message === null) return;
            const state = endpoint.text!;
            if (!endpoint.ready) {
              if (peer.role !== "guest") throw Error();
              text.receive(message);
              shared.current = message;
              startLive("guest", message);
              ready();
              const label = displayName(name);
              if (label) transport.send("name:" + label);
              return;
            }
            // Accept a single display name from this connection, never a claimed peer ID.
            if (message.startsWith("name:")) {
              if (peer.role !== "host" || endpoint.name !== undefined || message.length > 69)
                throw Error();
              endpoint.name = displayName(message.slice(5));
              roster();
              return;
            }
            if (message.startsWith("roster:")) {
              if (peer.role !== "guest") throw Error();
              const { ids, you, labels } = JSON.parse(message.slice(7));
              if (
                !Array.isArray(ids) ||
                !Array.isArray(labels) ||
                labels.length !== ids.length ||
                !labels.every((n) => typeof n === "string" && n.length <= 64) ||
                ids[0] !== 0 ||
                !ids.includes(you) ||
                you === 0 ||
                new Set(ids).size !== ids.length ||
                !ids.every((n) => Number.isSafeInteger(n) && n >= 0)
              )
                throw Error();
              known.current = new Set(ids);
              setNames(Object.fromEntries(ids.map((id, i) => [id, displayName(labels[i])])));
              setMembers(ids);
              setMe(you);
              setCursors((old) => Object.fromEntries(ids.map((n) => [n, old[n] ?? null])));
              return;
            }
            if (message.startsWith("cursor:")) {
              if (message.length > 256) throw Error();
              const packet = JSON.parse(message.slice(7));
              const source = peer.role === "host" ? id : packet.id;
              const cursor = parseCursor(packet.cursor);
              if (
                !Number.isInteger(source) ||
                source < 0 ||
                (peer.role === "guest" && !known.current.has(source)) ||
                (packet.cursor !== null && !cursor)
              )
                throw Error();
              setCursors((old) => ({ ...old, [source]: cursor }));
              if (peer.role === "host") broadcastCursor(source, cursor, endpoint);
              return;
            }
            const change = state.receive(message);
            if (!change || state.value === null) return;
            const value = state.value;
            const doc = target.current;
            if (!doc || !matches(doc, latest.current)) throw Error();
            applying.current = true;
            try {
              flushSync(() => latest.current.live.receive(value));
            } finally {
              applying.current = false;
            }
            if (active()) {
              transport.send("ack");
              publish(value, endpoint);
            }
          } catch {
            drop(endpoint, "Disconnected: invalid or oversized edit. Kept the last valid text.");
          }
        };
      }
      if (offer) {
        connection.ondatachannel = (event) => attach(event.channel);
        await connection.setRemoteDescription(offer);
      } else attach(connection.createDataChannel(label));
      if (active()) await connection.setLocalDescription();
    } catch (error) {
      const reason =
        error instanceof RelayError
          ? "Relay connections are not supported. Use a direct WebRTC connection."
          : "Direct connection failed. Try another network.";
      if (link) drop(link, reason);
      else if (peer.role === "host") {
        if (ws.readyState === WebSocket.OPEN)
          ws.send(JSON.stringify({ type: "reject", id: peer.id }));
        setNotice(reason);
      } else stop(reason);
    }
  }
  const [copied, setCopied] = useState(false);
  useLayoutEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  function focusWriting() {
    document
      .querySelector<HTMLElement>('[data-slate-editor="true"], [data-testid="raw-mode-content"]')
      ?.focus({ preventScroll: true });
  }
  async function copyInvite() {
    const active = socket.current;
    try {
      await navigator.clipboard.writeText(url);
      if (socket.current === active) setCopied(true);
    } catch {
      if (socket.current === active) window.prompt("Copy this private link:", url);
    }
  }
  const shareLink = url && (
    <Button
      aria-label="Copy link"
      title={copied ? "Link copied" : "Copy link"}
      size="icon-sm"
      variant="ghost"
      onClick={() => {
        void copyInvite();
        focusWriting();
      }}
    >
      {copied ? <Check aria-hidden="true" /> : <Link2 aria-hidden="true" />}
      <span className="sr-only" role="status">
        {copied ? "Link copied" : ""}
      </span>
    </Button>
  );
  const controls = members.length > 0 && (
    <div className="inline-flex flex-wrap items-center gap-1 text-xs">
      <button
        type="button"
        className="whitespace-nowrap rounded px-2 py-1.5 hover:bg-muted"
        data-testid="participant-count"
        aria-live="polite"
        title="Show participants (including you)"
        onClick={() => participants.current?.showModal()}
      >
        <Users aria-hidden="true" className="mr-1 inline size-4 text-cyan-600 dark:text-cyan-400" />
        {members.length}
        <span className="sr-only"> connected</span>
      </button>
      <dialog
        ref={participants}
        aria-label="Participants"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.close();
          }
        }}
        className="m-auto w-[min(92vw,22rem)] rounded-xl border bg-background p-4 text-foreground shadow-lg backdrop:bg-black/40"
      >
        <div className="flex items-center justify-between">
          <strong>Participants · {members.length}</strong>
          <Button size="sm" variant="ghost" onClick={() => participants.current?.close()}>
            Close
          </Button>
        </div>
        <ul className="max-h-[60vh] divide-y overflow-auto">
          {members.map((id) => (
            <li className="flex items-center gap-2 py-2" key={id}>
              <bdi className="truncate">{names[id] || fallback(id)}</bdi>
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                {id === 0 ? "Host" : `Guest ${id}`}
                {id === me ? " · You" : ""}
              </span>
            </li>
          ))}
        </ul>
      </dialog>
      {role === "host" && (
        <>
          {shareLink}
          {notice && <span role="status">{notice}</span>}
        </>
      )}
    </div>
  );
  if (connected) {
    return createPortal(
      <div
        data-testid="live-session"
        role="group"
        aria-label="Co-writing controls"
        className="fixed bottom-[max(5.5rem,env(safe-area-inset-bottom))] lg:bottom-4 left-1/2 z-30 inline-flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-2xl border bg-background/95 p-1.5 text-xs font-medium text-foreground shadow-lg backdrop-blur"
      >
        <span className="sr-only">● {role === "host" ? "Host" : `Guest ${me}`} · Live</span>
        {controls}
        <LiveCursors
          editor={props.live.editor}
          remotes={members
            .filter((id) => id !== me)
            .map((id) => ({ id, name: names[id] || fallback(id), cursor: cursors[id] ?? null }))}
          send={sendCursor}
        />
        <Button
          aria-label="Disconnect"
          title={role === "host" ? "End session" : "Leave session"}
          variant="ghost"
          size="icon-sm"
          onClick={() => stop()}
        >
          <LogOut aria-hidden="true" className="size-4" />
        </Button>
      </div>,
      document.body,
    );
  }
  return createPortal(
    <dialog
      ref={dialog}
      aria-labelledby="cowrite-heading"
      className="m-auto w-[min(94vw,36rem)] space-y-4 rounded-xl border bg-background p-5 text-sm text-foreground shadow-lg backdrop:bg-black/50"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold" id="cowrite-heading">
          Co-write
        </h2>
        <Button variant="ghost" size="sm" onClick={close}>
          Close
        </Button>
      </div>
      {status && <p role="status">{status}</p>}
      {!started && (
        <>
          <label className="block">
            Display name
            <input
              className="mt-1 w-full rounded-md border bg-background p-2"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={32}
              placeholder="Optional · shown to everyone in this session"
              autoComplete="off"
            />
          </label>
          <div className="space-y-3">
            <p className="text-muted-foreground">
              {room
                ? "The host’s document opens in a new tab. Your edits and cursor are shared live. The host’s autosave rules apply."
                : "Anyone with the link can edit this document live. Normal autosave rules apply. Stay connected and share privately."}{" "}
              Direct WebRTC and Cloudflare STUN can reveal your IP address. Switching documents
              disconnects you.
            </p>
            <Button disabled={changed} onClick={connectLink}>
              {room ? "Join" : "Create share link"}
            </Button>
          </div>
        </>
      )}
      {changed && (
        <p role="alert">The original document changed. Close this dialog and try again.</p>
      )}
      {started && (
        <Button className="ml-2" variant="outline" onClick={() => stop()}>
          Disconnect
        </Button>
      )}
    </dialog>,
    document.body,
  );
}
