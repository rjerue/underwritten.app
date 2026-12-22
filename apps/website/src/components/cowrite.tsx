import { Check, Link2, LogOut, Users } from "lucide-react";
import { createPortal, flushSync } from "react-dom";
import { LiveCursors, parseCursor, type PeerCursor } from "./live-cursors";
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Button } from "./ui/button";

import { DraftStream, SharedText } from "./cowrite-text";
const field = "w-full rounded-md border bg-background p-2 font-mono text-sm";
type Props = {
  markdown: string;
  identity: string;
  folder: FileSystemDirectoryHandle | null;
  epoch: RefObject<number>;
  conflict: boolean;
  onApply: (text: string) => void;
  live: {
    editor: import("slate").Editor;
    start: (role: "host" | "guest", markdown: string) => void;
    hostLost: () => void;
    receive: (markdown: string) => void;
  };
};

export function Cowrite(props: Props) {
  const [room, setRoom] = useState<string | null>(() => invitation());
  const [automatic, setAutomatic] = useState(false);
  useLayoutEffect(() => {
    // Only idle guests follow the fragment; never interrupt a host or a joined writer.
    if (room === "" || automatic) return;
    const visit = () => setRoom(invitation());
    visit();
    window.addEventListener("hashchange", visit);
    return () => window.removeEventListener("hashchange", visit);
  }, [room, automatic]);
  if (room !== null)
    return (
      <Session
        {...props}
        room={room}
        automatic={automatic}
        setAutomatic={setAutomatic}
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

function validStun(url: string) {
  const match = /^stun:([a-z0-9.-]{1,253})(?::([0-9]{1,5}))?$/i.exec(url);
  if (!match) return false;
  const port = Number(match[2] ?? 3478);
  return (
    port > 0 &&
    port <= 65535 &&
    match[1].split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  );
}

class RelayError extends Error {}

function signal(code: string | { type: string; sdp?: string }, type: "offer" | "answer") {
  if (typeof code === "string" && code.length > 16384) throw Error();
  const data = typeof code === "string" ? JSON.parse(code) : code;
  if (
    data.type !== type ||
    (data.live !== undefined && typeof data.live !== "boolean") ||
    typeof data.sdp !== "string" ||
    new TextEncoder().encode(data.sdp).length > 64 * 1024 ||
    !/^m=application /m.test(data.sdp) ||
    /^m=(?!application )/m.test(data.sdp)
  )
    throw Error();
  if (/^\s*a=candidate:[^\r\n]*\btyp\s+relay\b/im.test(data.sdp)) throw new RelayError();
  return { type, sdp: data.sdp as string, live: data.live === true };
}

function liveInvite(code: string) {
  try {
    return signal(code, "offer").live;
  } catch {
    return false;
  }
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
    automatic: boolean;
    setAutomatic: (value: boolean) => void;
    close: () => void;
  },
) {
  const { markdown, identity, folder, epoch, onApply, close } = props;
  const { room } = props;
  const socket = useRef<WebSocket | null>(null);
  const waiting = useRef<number | undefined>(undefined);
  const [url, setUrl] = useState("");
  const { automatic, setAutomatic } = props;
  const latest = useRef(props);
  const target = useRef<Target | null>(null);
  const applying = useRef(false);
  const [connected, setConnected] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const inviteDialog = useRef<HTMLDialogElement>(null);
  // The host maintains an independent ordered edit/ack history per connection.
  // Guests have a single link (id 0) and never receive another guest's SDP.
  const links = useRef(new Map<number, Link>());
  const pending = useRef<Link | null>(null);
  const shared = useRef<string | null>(null);
  const [members, setMembers] = useState<number[]>([]);
  const [name, setName] = useState("");
  const [names, setNames] = useState<Record<number, string>>({});
  const participants = useRef<HTMLDialogElement>(null);
  const known = useRef(new Set<number>());
  const [me, setMe] = useState(0);
  const [cursors, setCursors] = useState<Record<number, PeerCursor | null>>({});
  const [adding, setAdding] = useState(false);
  const pad = useRef<HTMLTextAreaElement>(null);
  const [original] = useState(() => ({ markdown, identity, folder, epoch: epoch.current }));
  const [draft, setDraft] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [manual, setManual] = useState(false);
  const [visual, setVisual] = useState(false);
  const [useStun, setUseStun] = useState(false);
  const [server, setServer] = useState(cloudflare);
  const invalidServer = useStun && !validStun(server.trim());
  const [incoming, setIncoming] = useState("");
  const [outgoing, setOutgoing] = useState("");
  const [role, setRole] = useState<"host" | "guest" | null>(null);
  function originalChanged(current: Props) {
    return !matches(original, current) || original.markdown !== current.markdown;
  }
  const changed = originalChanged(props);
  const [notice, setNotice] = useState("");
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice("Copied.");
    } catch {
      setNotice("Clipboard unavailable. Select the text and copy manually.");
    }
  }
  function download(value: string) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([value], { type: "text/markdown;charset=utf-8" }));
    link.download = "scratchpad.md";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  function requestClose() {
    if (
      draft !== null &&
      draft !== markdown &&
      !window.confirm("Discard the shared draft? Copy, download or apply it first to keep it.")
    )
      return;
    close();
  }

  function release(link: Link) {
    clearTimeout(link.gathering);
    clearTimeout(link.timer);
    links.current.delete(link.id);
    if (pending.current === link) {
      pending.current = null;
      setAdding(false);
      setIncoming("");
      setOutgoing("");
      inviteDialog.current?.close();
    }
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
    setAutomatic(false);
    for (const link of links.current.values()) release(link);
    shared.current = null;
    setMembers([]);
    setCursors({});
    if (target.current) {
      target.current = null;
      close();
      return;
    }
    setRole(null);
    setIncoming("");
    setOutgoing("");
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
    if (target.current || link.signalId === undefined) roster();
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
    setAutomatic(true);
    setRole(room ? "guest" : "host");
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
          await negotiate("guest", { ws, sdp });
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
          // Each request has its own ICE gathering and answer lifecycle, independent of manual invites.
          await negotiate("host", { ws, id });
        } else if (peer && !peer.ready && !peer.answered) {
          if (type === "leave") release(peer);
          if (type === "answer") {
            try {
              const answer = signal({ type, sdp }, "answer");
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
    action: "host" | "guest" | "finish",
    auto?: { ws: WebSocket; id?: string; sdp?: string },
  ) {
    let link = auto ? null : pending.current;
    try {
      if (action === "finish" && link) {
        const answer = signal(incoming, "answer");
        if (answer.live !== visual) throw Error();
        setOutgoing("");
        setStatus("Connecting…");
        await link.pc.setRemoteDescription(answer);
        return;
      }
      if (action === "finish" || link || (!auto && invalidServer)) return;
      const offer =
        action === "guest"
          ? signal(auto ? { type: "offer", sdp: auto.sdp } : incoming, "offer")
          : null;
      const isLive = !!auto || (offer?.live ?? visual);
      const extra = links.current.size > 0;
      if (!auto && extra && (action !== "host" || role !== "host")) return;
      if (isLive && !extra && changed) throw Error();
      const label = isLive ? "markdown-live-group-v1" : "markdown-group-v1";
      const connection = new RTCPeerConnection({
        iceServers: auto ? [{ urls: cloudflare }] : useStun ? [{ urls: server.trim() }] : [],
      });
      let id = offer ? 0 : 1;
      while (links.current.has(id)) id++;
      const endpoint: Link = { id, pc: connection, ready: false };
      link = endpoint;
      if (auto) {
        endpoint.signalId = auto.id;
        endpoint.timer = window.setTimeout(
          () => drop(endpoint, "Direct connection timed out. Try another network."),
          45000,
        );
      } else pending.current = endpoint;
      links.current.set(id, endpoint);
      if (!auto) {
        setRole(action);
        setStatus("Preparing connection…");
        setIncoming("");
        setNotice("");
        if (extra) {
          setAdding(true);
          inviteDialog.current?.showModal();
        }
      }
      const active = () => links.current.get(id) === endpoint;
      const end = () => {
        if (
          active() &&
          action === "guest" &&
          endpoint.ready &&
          target.current &&
          matches(target.current, latest.current)
        )
          latest.current.live.hostLost();
        drop(
          endpoint,
          auto && !endpoint.ready
            ? "Direct connection failed. Try another network."
            : "Disconnected",
        );
      };
      connection.onconnectionstatechange = () => {
        if (["failed", "disconnected", "closed"].includes(connection.connectionState)) end();
      };
      function sendDescription() {
        if (active() && connection.localDescription) {
          clearTimeout(endpoint.gathering);
          connection.onicegatheringstatechange = null;
          if (auto) {
            const { ws, id } = auto;
            if (socket.current !== ws || ws.readyState !== WebSocket.OPEN) return end();
            const { type, sdp } = connection.localDescription;
            ws.send(JSON.stringify({ type, id, sdp }));
            // After the answer, only WebRTC determines whether the connection succeeds.
            if (action === "guest") closeSocket();
            return;
          }
          setOutgoing(
            JSON.stringify({
              ...connection.localDescription.toJSON(),
              ...(isLive && { live: true }),
            }),
          );
          setStatus(
            action === "host"
              ? "Send your invite, then paste their answer."
              : "Send your answer back to the host.",
          );
        }
      }
      connection.onicegatheringstatechange = () => {
        if (connection.iceGatheringState === "complete") sendDescription();
        else if (auto && connection.iceGatheringState === "gathering") {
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
          if (action === "host") {
            try {
              if (isLive && target.current && !matches(target.current, latest.current))
                throw Error();
              const value = shared.current ?? original.markdown.replace(/\r\n?/g, "\n");
              if (shared.current === null) {
                if (isLive) startLive("host", value);
                else {
                  if (originalChanged(latest.current)) throw Error();
                  setDraft(value);
                }
              }
              shared.current = value;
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
          pending.current = null;
          setAdding(false);
          inviteDialog.current?.close();
          setOutgoing("");
          setIncoming("");
          setStatus("Connected");
        }
        dc.onmessage = ({ data }) => {
          if (!active()) return;
          try {
            const message = transport.receive(data);
            if (message === null) return;
            const state = endpoint.text!;
            if (!endpoint.ready) {
              if (action !== "guest") throw Error();
              text.receive(message);
              shared.current = message;
              if (isLive) startLive("guest", message);
              else setDraft(message);
              ready();
              const label = displayName(name);
              if (label) transport.send("name:" + label);
              return;
            }
            // Accept a single display name from this connection, never a claimed peer ID.
            if (message.startsWith("name:")) {
              if (action !== "host" || endpoint.name !== undefined || message.length > 69)
                throw Error();
              endpoint.name = displayName(message.slice(5));
              roster();
              return;
            }
            if (message.startsWith("roster:")) {
              if (action !== "guest") throw Error();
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
            if (isLive && message.startsWith("cursor:")) {
              if (message.length > 256) throw Error();
              const packet = JSON.parse(message.slice(7));
              const source = action === "host" ? id : packet.id;
              const cursor = parseCursor(packet.cursor);
              if (
                !Number.isInteger(source) ||
                source < 0 ||
                (action === "guest" && !known.current.has(source)) ||
                (packet.cursor !== null && !cursor)
              )
                throw Error();
              setCursors((old) => ({ ...old, [source]: cursor }));
              if (action === "host") broadcastCursor(source, cursor, endpoint);
              return;
            }
            const change = state.receive(message);
            if (!change || state.value === null) return;
            const value = state.value;
            if (isLive) {
              const doc = target.current;
              if (!doc || !matches(doc, latest.current)) throw Error();
              applying.current = true;
              try {
                flushSync(() => latest.current.live.receive(value));
              } finally {
                applying.current = false;
              }
            } else {
              const node = pad.current;
              if (node) {
                const start = change.mapPos(node.selectionStart, 1),
                  finish = change.mapPos(node.selectionEnd, 1);
                node.value = value;
                node.setSelectionRange(start, finish);
              }
              setDraft(value);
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
          ? "This code uses a relay. Ask for a direct WebRTC connection."
          : auto
            ? "Direct connection failed. Try another network."
            : "Could not connect. Check the code and try a new invite.";
      if (link) drop(link, reason);
      else if (auto?.id !== undefined) {
        if (auto.ws.readyState === WebSocket.OPEN)
          auto.ws.send(JSON.stringify({ type: "reject", id: auto.id }));
        setNotice(reason);
      } else if (!links.current.size) stop(reason);
      else setNotice(reason);
    }
  }
  const exchange = (
    <>
      {" "}
      {outgoing && (
        <>
          <label className="block">
            Your {role === "host" ? "invite" : "answer"}
            <textarea
              readOnly
              className={field}
              onFocus={(e) => e.target.select()}
              value={outgoing}
            />
          </label>
          <Button variant="outline" onClick={() => void copy(outgoing)}>
            Copy {role === "host" ? "invite" : "answer"}
          </Button>
          {role === "host" && (
            <>
              <label className="block">
                Paste answer
                <textarea
                  className={field}
                  maxLength={16384}
                  value={incoming}
                  onChange={(e) => setIncoming(e.target.value)}
                />
              </label>
              <Button disabled={!incoming} onClick={() => void negotiate("finish")}>
                Connect
              </Button>
            </>
          )}
        </>
      )}
    </>
  );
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
        {automatic && (
          <Users
            aria-hidden="true"
            className="mr-1 inline size-4 text-cyan-600 dark:text-cyan-400"
          />
        )}
        {members.length}
        <span className={automatic ? "sr-only" : ""}> connected</span>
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
      {automatic && role === "host" && (
        <>
          {shareLink}
          {notice && <span role="status">{notice}</span>}
        </>
      )}
      {!automatic && role === "host" && (
        <>
          <Button
            size="sm"
            variant="outline"
            disabled={adding}
            onClick={() => void negotiate("host")}
          >
            Invite guest
          </Button>
          {createPortal(
            <dialog
              ref={inviteDialog}
              aria-label="Invite guest"
              className="m-auto w-[min(94vw,30rem)] space-y-3 rounded-xl border bg-background p-5 text-foreground backdrop:bg-black/50"
              onCancel={(e) => {
                e.preventDefault();
                if (pending.current) drop(pending.current);
              }}
            >
              <h2 className="font-semibold">Invite one more writer</h2>
              <p>{status}</p>
              {exchange}
              <Button
                variant="ghost"
                onClick={() => {
                  if (pending.current) drop(pending.current);
                }}
              >
                Cancel invite
              </Button>
            </dialog>,
            document.body,
          )}
          {notice && connected && <span role="status">{notice}</span>}
        </>
      )}
    </div>
  );
  if (connected && role) {
    return createPortal(
      <div
        data-testid="live-session"
        role="group"
        aria-label="Co-writing controls"
        className="fixed bottom-[max(5.5rem,env(safe-area-inset-bottom))] lg:bottom-4 left-1/2 z-30 inline-flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-2xl border bg-background/95 p-1.5 text-xs font-medium text-foreground shadow-lg backdrop-blur"
      >
        <span
          className={
            automatic
              ? "sr-only"
              : role === "host"
                ? "text-cyan-700 dark:text-cyan-400"
                : "text-violet-600 dark:text-violet-400"
          }
        >
          ● {role === "host" ? "Host" : `Guest ${me}`} · Live
        </span>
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
          size={automatic ? "icon-sm" : "sm"}
          onClick={() => stop()}
        >
          {automatic ? <LogOut aria-hidden="true" className="size-4" /> : "Disconnect"}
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
        requestClose();
      }}
    >
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold" id="cowrite-heading">
          Co-write
        </h2>
        <Button variant="ghost" size="sm" onClick={requestClose}>
          Close
        </Button>
      </div>
      {status && <p role="status">{status}</p>}
      {!role && draft === null && (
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
          {!manual && (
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
          )}
          {!room && (
            <details
              className="space-y-3"
              open={manual}
              onToggle={(event) => setManual(event.currentTarget.open)}
            >
              <summary className="cursor-pointer text-muted-foreground">Manual connection</summary>
              <p>
                Direct WebRTC only. The host must stay connected. Exchange codes privately; they can
                reveal IP addresses.
              </p>
              <p>
                Hosting shares the current document’s text when connected. By default, edits stay in
                a shared scratchpad until you apply them. No other files are shared.
              </p>
              <div className="space-y-2 rounded-md border p-3">
                <label className="flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={useStun}
                    onChange={(event) => setUseStun(event.target.checked)}
                  />
                  Use STUN for different networks
                </label>
                {useStun ? (
                  <>
                    <p className="text-xs text-muted-foreground">
                      When you create a code, this server sees your IP address and port, not your
                      writing. Each person opts in separately.
                    </p>
                    <label className="block">
                      STUN server
                      <input
                        className={field}
                        value={server}
                        onChange={(event) => setServer(event.target.value)}
                        spellCheck={false}
                        autoCapitalize="none"
                        aria-invalid={invalidServer}
                      />
                    </label>
                    {invalidServer && (
                      <p role="alert">
                        Use one stun:hostname:port address. TURN relays aren’t supported.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    No discovery server. Best on the same local network.
                  </p>
                )}
              </div>
              <label className="flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={visual}
                  onChange={(event) => setVisual(event.target.checked)}
                />
                Live visual editing
              </label>
              {visual && (
                <p>
                  All participants edit your current document in place and share cursors. Normal
                  autosave rules apply. Switching documents disconnects you.
                </p>
              )}
              <Button disabled={invalidServer || changed} onClick={() => void negotiate("host")}>
                Create invite
              </Button>
              <label className="block">
                Paste invite
                <textarea
                  maxLength={16384}
                  className={field}
                  value={incoming}
                  onChange={(e) => setIncoming(e.target.value)}
                />
              </label>
              {liveInvite(incoming) && (
                <p role="status">
                  Live visual editing: the host’s document opens in a new tab. Your edits and cursor
                  are shared immediately. The host’s autosave rules apply. Your current document
                  stays private.
                </p>
              )}
              <Button
                variant="outline"
                disabled={invalidServer || !incoming || (liveInvite(incoming) && changed)}
                onClick={() => void negotiate("guest")}
              >
                Create answer
              </Button>
            </details>
          )}
        </>
      )}
      {!adding && exchange}
      {!connected && draft !== null && controls}
      {draft !== null && (
        <>
          <label className="block">
            Shared Markdown
            <textarea
              ref={pad}
              rows={10}
              className={field}
              value={draft}
              readOnly={!role}
              onChange={(e) => {
                setDraft(e.target.value);
                try {
                  publish(e.target.value);
                } catch {
                  stop("Disconnected. Your last edits may not have arrived.");
                }
              }}
            />
          </label>
          <p>
            Disconnect and review before applying. Apply replaces this editor’s text and normal
            autosave rules apply. Closing discards the scratchpad.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={!!role || changed}
              onClick={() => {
                if (!changed && original.epoch === epoch.current && !links.current.size) {
                  onApply(draft);
                  close();
                }
              }}
            >
              Apply to editor
            </Button>
            <Button variant="outline" onClick={() => void copy(draft)}>
              Copy Markdown
            </Button>
            <Button variant="outline" onClick={() => download(draft)}>
              Download Markdown
            </Button>
          </div>
        </>
      )}
      {changed && <p role="alert">The original document changed. Copy or download instead.</p>}
      {notice && <p role="status">{notice}</p>}
      {role && (
        <Button className="ml-2" variant="outline" onClick={() => stop()}>
          Disconnect
        </Button>
      )}
    </dialog>,
    document.body,
  );
}
