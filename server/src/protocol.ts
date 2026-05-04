export type MemberRole = "player" | "spectator";

export type ClientMessage =
  | { type: "join"; instanceId: string; name: string; avatarUrl?: string | null }
  | { type: "sitDown" }
  | { type: "standUp" }
  | { type: "start" }
  | { type: "submit"; word: string };

export type ServerMessage =
  | { type: "state"; room: RoomSnapshot }
  | { type: "error"; message: string }
  | { type: "event"; event: RoomEvent };

export type RoomEvent =
  | { kind: "sit"; memberId: string; name: string }
  | { kind: "stand"; memberId: string; name: string }
  | { kind: "eliminated"; memberId: string; name: string; reason: "timeout" | "wrong" | "left" };

export interface MemberView {
  id: string;
  name: string;
  role: MemberRole;
  alive: boolean;
  connected: boolean;
  avatarUrl: string | null;
}

export interface RoomSnapshot {
  roomId: string;
  status: "lobby" | "playing" | "ended";
  members: MemberView[];
  hostId: string | null;
  currentPlayerId: string | null;
  lastWord: string | null;
  usedCount: number;
  usedWords: string[];
  turnRemaining: number | null;
  turnMs: number;
  turnEpoch: number;
  winner: string | null;
  youId: string;
  youRole: MemberRole;
  maxPlayers: number;
  minPlayers: number;
}
