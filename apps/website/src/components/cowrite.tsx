import { Users } from "lucide-react";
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
    receive: (markdown: string) => void;
  };
};

export function Cowrite(props: Props) {
  const [open, setOpen] = useState(false);
  if (open) return <Session {...props} close={() => setOpen(false)} />;
  return (
    <Button
      type="button"
      size="icon"
      variant="outline"
      data-testid="workspace-collaborate"
      title="Co-write"
      aria-label="Co-write"
      onClick={() => setOpen(true)}
    >
      <Users className="size-4" />
    </Button>
  );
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

function signal(code: string, type: "offer" | "answer") {
  if (code.length > 16384) throw Error();
  const data = JSON.parse(code);
  if (
    data.type !== type ||
    (data.live !== undefined && typeof data.live !== "boolean") ||
    typeof data.sdp !== "string" ||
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
};
function Session(props: Props & { close: () => void }) {
  const { markdown, identity, folder, epoch, onApply, close } = props;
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
  const [visual, setVisual] = useState(false);
  const [useStun, setUseStun] = useState(false);
  const [server, setServer] = useState("stun:stun.cloudflare.com:3478");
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
  function stop(reason = "Disconnected") {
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
    if (links.current.size === 1) return stop(reason);
    release(link);
    setCursors((old) => ({ ...old, [link.id]: null }));
    roster();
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
    if (!doc) return;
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
    const leave = () => stop();
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, []);

  async function negotiate(action: "host" | "guest" | "finish") {
    let link = pending.current;
    try {
      if (action === "finish" && link) {
        const answer = signal(incoming, "answer");
        if (answer.live !== visual) throw Error();
        setOutgoing("");
        setStatus("Connecting…");
        await link.pc.setRemoteDescription(answer);
        return;
      }
      if (action === "finish" || link || invalidServer) return;
      const offer = action === "guest" ? signal(incoming, "offer") : null;
      const isLive = offer?.live ?? visual;
      const extra = links.current.size > 0;
      if (extra && (action !== "host" || role !== "host")) return;
      if (isLive && !extra && changed) throw Error();
      const label = isLive ? "markdown-live-group-v1" : "markdown-group-v1";
      const connection = new RTCPeerConnection({
        iceServers: useStun ? [{ urls: server.trim() }] : [],
      });
      let id = offer ? 0 : 1;
      while (links.current.has(id)) id++;
      const endpoint: Link = { id, pc: connection, ready: false };
      link = pending.current = endpoint;
      links.current.set(id, endpoint);
      setRole(action);
      setStatus("Preparing connection…");
      setIncoming("");
      setNotice("");
      if (extra) {
        setAdding(true);
        inviteDialog.current?.showModal();
      }
      const active = () => links.current.get(id) === endpoint;
      const end = () => drop(endpoint);
      connection.onconnectionstatechange = () => {
        if (["failed", "disconnected", "closed"].includes(connection.connectionState)) end();
      };
      connection.onicegatheringstatechange = () => {
        if (
          active() &&
          connection.iceGatheringState === "complete" &&
          connection.localDescription
        ) {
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
          : "Could not connect. Check the code and try a new invite.";
      if (link) drop(link, reason);
      else if (!links.current.size) stop(reason);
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
        {members.length} connected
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
    return (
      <div
        data-testid="live-session"
        className="inline-flex items-center gap-2 rounded-md border px-2 text-xs font-medium"
      >
        <span
          className={
            role === "host"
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
        <Button variant="ghost" size="sm" onClick={() => stop()}>
          Disconnect
        </Button>
      </div>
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
      <p className="text-muted-foreground">
        Direct WebRTC only. The host distributes edits to the group and must stay connected.
        Exchange codes privately with someone you trust. They can reveal IP addresses. Firewalls may
        block a direct connection.
      </p>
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
          <p>
            Hosting shares the current document’s text when connected. By default, edits stay in a
            shared scratchpad until you apply them. No other files are shared.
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
              Live visual editing: the host’s document opens in a new tab. Your edits and cursor are
              shared immediately. The host’s autosave rules apply. Your current document stays
              private.
            </p>
          )}
          <Button
            variant="outline"
            disabled={invalidServer || !incoming || (liveInvite(incoming) && changed)}
            onClick={() => void negotiate("guest")}
          >
            Create answer
          </Button>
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
