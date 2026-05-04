import { WebSocket } from "ws";
import type {
  MemberRole,
  MemberView,
  RoomEvent,
  RoomSnapshot,
  ServerMessage,
} from "./protocol.js";

const TURN_MS = 10_000;
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 5;

interface Member {
  id: string;
  name: string;
  ws: WebSocket;
  role: MemberRole;
  alive: boolean;
  avatarUrl: string | null;
}

export class GameRoom {
  private members = new Map<string, Member>();
  private order: string[] = [];
  private status: "lobby" | "playing" | "ended" = "lobby";
  private currentIdx = 0;
  private lastWord: string | null = null;
  private usedWords = new Set<string>();
  private turnTimer: NodeJS.Timeout | null = null;
  private turnDeadline = 0;
  private turnEpoch = 0;
  private winner: string | null = null;
  private seatedOrder: string[] = [];

  constructor(
    private readonly roomId: string,
    private readonly dict: Set<string>,
    private readonly onEmpty: () => void,
  ) {}

  addMember(id: string, name: string, ws: WebSocket, avatarUrl: string | null): boolean {
    this.members.set(id, {
      id,
      name: name.slice(0, 24) || "Player",
      ws,
      role: "spectator",
      alive: false,
      avatarUrl,
    });
    this.broadcast();
    return true;
  }

  removeMember(id: string) {
    const m = this.members.get(id);
    if (!m) return;
    const wasPlayer = m.role === "player";
    const wasCurrent = this.status === "playing" && this.order[this.currentIdx] === id;

    this.members.delete(id);
    this.seatedOrder = this.seatedOrder.filter((x) => x !== id);

    if (this.members.size === 0) {
      this.clearTimer();
      this.onEmpty();
      return;
    }

    if (wasPlayer && this.status === "playing" && this.order.includes(id)) {
      this.emit({ kind: "eliminated", memberId: id, name: m.name, reason: "left" });
      this.markDeadAndMaybeEnd(id, wasCurrent);
      return;
    }

    // If we ended a game and the last player just left, room is stuck with a "ghost"
    // winner — recycle to a fresh lobby so remaining spectators can play.
    if (this.status === "ended" && this.playerCount() === 0) {
      this.resetToLobby();
    }
    this.broadcast();
  }

  private hostId(): string | null {
    return this.seatedOrder[0] ?? null;
  }

  sitDown(memberId: string) {
    const m = this.members.get(memberId);
    if (!m) return;
    if (m.role === "player") return;
    if (this.status === "playing") {
      this.send(m.ws, { type: "error", message: "Đang trong ván — chờ ván sau để vào ghế" });
      return;
    }
    if (this.playerCount() >= MAX_PLAYERS) {
      this.send(m.ws, { type: "error", message: `Đã đủ ${MAX_PLAYERS} người chơi` });
      return;
    }
    m.role = "player";
    m.alive = true;
    if (!this.seatedOrder.includes(m.id)) this.seatedOrder.push(m.id);
    this.emit({ kind: "sit", memberId: m.id, name: m.name });
    this.broadcast();
  }

  standUp(memberId: string) {
    const m = this.members.get(memberId);
    if (!m) return;
    if (m.role !== "player") return;

    if (this.status === "lobby") {
      m.role = "spectator";
      m.alive = false;
      this.seatedOrder = this.seatedOrder.filter((x) => x !== m.id);
      this.emit({ kind: "stand", memberId: m.id, name: m.name });
      this.broadcast();
      return;
    }

    if (this.status === "playing") {
      const wasCurrent = this.order[this.currentIdx] === memberId;
      m.role = "spectator";
      this.seatedOrder = this.seatedOrder.filter((x) => x !== m.id);
      this.emit({ kind: "eliminated", memberId: m.id, name: m.name, reason: "left" });
      this.markDeadAndMaybeEnd(memberId, wasCurrent);
      return;
    }

    // ended → free swap
    m.role = "spectator";
    m.alive = false;
    this.seatedOrder = this.seatedOrder.filter((x) => x !== m.id);
    this.emit({ kind: "stand", memberId: m.id, name: m.name });
    this.broadcast();
  }

  start(requesterId: string) {
    const requester = this.members.get(requesterId);
    if (!requester) return;
    if (this.hostId() !== requesterId) {
      this.send(requester.ws, {
        type: "error",
        message: "Chỉ trưởng phòng (người ngồi đầu tiên) mới được bấm Bắt đầu",
      });
      return;
    }
    if (this.status === "playing") return;
    if (this.status === "ended") this.resetToLobby();
    const players = this.playerList();
    if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) {
      this.send(requester.ws, {
        type: "error",
        message: `Cần ${MIN_PLAYERS}-${MAX_PLAYERS} người chơi để bắt đầu`,
      });
      return;
    }
    this.order = players.map((p) => p.id);
    for (const id of this.order) this.members.get(id)!.alive = true;
    this.status = "playing";
    this.currentIdx = 0;
    this.lastWord = null;
    this.usedWords.clear();
    this.winner = null;
    this.startTurnTimer();
    this.broadcast();
  }

  submit(playerId: string, rawWord: string) {
    if (this.status !== "playing") return;
    const currentId = this.order[this.currentIdx];
    if (currentId !== playerId) return;
    const m = this.members.get(playerId);
    if (!m) return;
    const word = rawWord.trim().toLowerCase();
    const reason = this.validateWord(word);
    if (reason) {
      this.send(m.ws, { type: "error", message: reason });
      return;
    }
    this.usedWords.add(word);
    this.lastWord = word;
    this.advanceToNextAlive();
  }

  private resetToLobby() {
    this.status = "lobby";
    this.order = [];
    this.currentIdx = 0;
    this.lastWord = null;
    this.usedWords.clear();
    this.winner = null;
    this.clearTimer();
  }

  /** Returns null if valid, else a human-readable reason. */
  private validateWord(word: string): string | null {
    if (!/^[a-z]{2,}$/.test(word)) return "Chỉ chữ a-z, ít nhất 2 ký tự";
    if (this.usedWords.has(word)) return "Từ đã được dùng";
    if (!this.dict.has(word)) return "Không có trong từ điển";
    if (this.lastWord) {
      const expected = this.lastWord[this.lastWord.length - 1];
      if (word[0] !== expected) return `Phải bắt đầu bằng "${expected.toUpperCase()}"`;
    }
    return null;
  }

  private markDeadAndMaybeEnd(playerId: string, wasCurrent: boolean) {
    const m = this.members.get(playerId);
    if (m) m.alive = false;
    const aliveIds = this.order.filter((id) => {
      const x = this.members.get(id);
      return x && x.alive && x.role === "player";
    });
    if (aliveIds.length <= 1) {
      this.endGame(aliveIds[0] ?? null);
      return;
    }
    if (wasCurrent) {
      this.advanceToNextAlive();
    } else {
      this.broadcast();
    }
  }

  private endGame(winnerId: string | null) {
    this.status = "ended";
    this.winner = winnerId;
    this.clearTimer();
    // Auto-stand: move every player back to spectator. Players click "Chơi" to re-seat.
    for (const m of this.members.values()) {
      if (m.role === "player") {
        m.role = "spectator";
        m.alive = false;
      }
    }
    this.seatedOrder = [];
    this.broadcast();
  }

  private advanceToNextAlive() {
    this.clearTimer();
    if (this.status !== "playing") return;
    let next = this.currentIdx;
    for (let i = 0; i < this.order.length; i++) {
      next = (next + 1) % this.order.length;
      const m = this.members.get(this.order[next]);
      if (m?.alive && m.role === "player") break;
    }
    this.currentIdx = next;
    this.startTurnTimer();
    this.broadcast();
  }

  private startTurnTimer() {
    this.clearTimer();
    this.turnDeadline = Date.now() + TURN_MS;
    this.turnEpoch++;
    this.turnTimer = setTimeout(() => {
      const currentId = this.order[this.currentIdx];
      if (currentId) {
        const m = this.members.get(currentId);
        if (m) {
          this.emit({ kind: "eliminated", memberId: currentId, name: m.name, reason: "timeout" });
        }
        this.markDeadAndMaybeEnd(currentId, true);
      }
    }, TURN_MS);
  }

  private clearTimer() {
    if (this.turnTimer) {
      clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
  }

  private playerCount(): number {
    let n = 0;
    for (const m of this.members.values()) if (m.role === "player") n++;
    return n;
  }

  private playerList(): Member[] {
    return [...this.members.values()].filter((m) => m.role === "player");
  }

  private snapshotFor(youId: string): RoomSnapshot {
    const list = [...this.members.values()];
    // Stable order: players first (in turn order if available), then spectators.
    const playersInOrder =
      this.order.length > 0
        ? this.order.map((id) => this.members.get(id)).filter((m): m is Member => !!m && m.role === "player")
        : list.filter((m) => m.role === "player");
    const spectators = list.filter((m) => m.role === "spectator");
    const ordered = [...playersInOrder, ...spectators];

    const members: MemberView[] = ordered.map((m) => ({
      id: m.id,
      name: m.name,
      role: m.role,
      alive: m.alive,
      connected: m.ws.readyState === WebSocket.OPEN,
      avatarUrl: m.avatarUrl,
    }));

    const you = this.members.get(youId);

    return {
      roomId: this.roomId,
      status: this.status,
      members,
      hostId: this.hostId(),
      currentPlayerId: this.status === "playing" ? this.order[this.currentIdx] : null,
      lastWord: this.lastWord,
      usedCount: this.usedWords.size,
      usedWords: [...this.usedWords],
      turnRemaining:
        this.status === "playing" ? Math.max(0, this.turnDeadline - Date.now()) : null,
      turnMs: TURN_MS,
      turnEpoch: this.turnEpoch,
      winner: this.winner,
      youId,
      youRole: you?.role ?? "spectator",
      maxPlayers: MAX_PLAYERS,
      minPlayers: MIN_PLAYERS,
    };
  }

  private broadcast() {
    for (const m of this.members.values()) {
      const msg: ServerMessage = { type: "state", room: this.snapshotFor(m.id) };
      this.send(m.ws, msg);
    }
  }

  private emit(event: RoomEvent) {
    const msg: ServerMessage = { type: "event", event };
    for (const m of this.members.values()) this.send(m.ws, msg);
  }

  private send(ws: WebSocket, msg: ServerMessage) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }
}
