import { ChangeSet, Text } from "@codemirror/state";

// Ordered channel: + continues a message, . ends it. Each packet fits within
// 16 KiB even for three-byte UTF-8 code units. Never split a surrogate pair.
const chunkSize = 4096;
export class DraftStream {
  private queue: string[] = [];
  private offset = 0;
  private parts: string[] = [];
  private received = 0;
  private budget = 8 * 1024 * 1024;
  private dc: RTCDataChannel;
  constructor(dc: RTCDataChannel, onError: () => void) {
    this.dc = dc;
    dc.bufferedAmountLowThreshold = 64 * 1024;
    dc.onbufferedamountlow = () => {
      try {
        this.flush();
      } catch {
        onError();
      }
    };
  }
  send(message: string) {
    if (this.queue.length >= 256) throw Error();
    this.queue.push(message);
    this.flush();
  }
  private flush() {
    while (this.queue.length && this.dc.bufferedAmount < 256 * 1024) {
      const message = this.queue[0];
      let end = Math.min(this.offset + chunkSize, message.length);
      if (end < message.length && /[\uD800-\uDBFF]/.test(message[end - 1])) end--;
      const done = end === message.length;
      this.dc.send((done ? "." : "+") + message.slice(this.offset, end));
      if (done) {
        this.queue.shift();
        this.offset = 0;
      } else this.offset = end;
    }
  }
  receive(packet: unknown) {
    if (
      typeof packet !== "string" ||
      packet.length > chunkSize + 1 ||
      (packet[0] !== "." && packet[0] !== "+") ||
      (packet[0] === "+" && packet.length < chunkSize)
    )
      throw Error();
    this.received += packet.length - 1;
    if (this.received > this.budget) {
      if (!window.confirm("Your peer is sending a very large message. Continue receiving it?"))
        throw Error();
      this.budget *= 2;
    }
    this.parts.push(packet.slice(1));
    if (packet[0] === "+") return null;
    const message = this.parts.join("");
    this.parts = [];
    this.received = 0;
    return message;
  }
}

// Reliable, ordered two-party protocol: ack each splice before sending another
// edit. Only unacknowledged local edits can be concurrent with an inbound one.
export class SharedText {
  private pending: ChangeSet[] = [];
  private host: boolean;
  value: string | null;

  constructor(initial: string | null) {
    this.host = initial !== null;
    this.value = initial;
  }

  edit(next: string) {
    const previous = this.value;
    if (previous === null || this.pending.length >= 128) throw Error();
    let from = 0,
      suffix = 0;
    while (from < next.length && previous[from] === next[from]) from++;
    while (
      suffix < Math.min(previous.length, next.length) - from &&
      previous.at(-1 - suffix) === next.at(-1 - suffix)
    )
      suffix++;
    const to = previous.length - suffix;
    const insert = next.slice(from, next.length - suffix);
    this.pending.push(ChangeSet.of({ from, to, insert }, previous.length));
    this.value = next;
    return JSON.stringify({ from, to, insert });
  }

  receive(frame: unknown) {
    if (typeof frame !== "string") throw Error();
    if (this.value === null) {
      if (frame.includes("\r")) throw Error();
      this.value = frame;
      return;
    }
    if (frame === "ack") {
      if (!this.pending.shift()) throw Error();
      return;
    }
    const { from, to, insert } = JSON.parse(frame);
    const length = this.pending[0]?.length ?? this.value.length;
    if (
      !Number.isInteger(from) ||
      !Number.isInteger(to) ||
      from < 0 ||
      from > to ||
      to > length ||
      typeof insert !== "string" ||
      insert.includes("\r")
    )
      throw Error();
    let remote = ChangeSet.of({ from, to, insert }, length);
    // Transform both directions, ordering simultaneous insertions host first.
    this.pending = this.pending.map((local) => {
      const mapped = local.map(remote, this.host);
      remote = remote.map(local, !this.host);
      return mapped;
    });
    this.value = remote.apply(Text.of(this.value.split("\n"))).toString();
    return remote;
  }
}
