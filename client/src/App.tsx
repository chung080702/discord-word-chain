import { useEffect, useMemo, useRef, useState } from "react";
import { initDiscord, type DiscordInfo } from "./discord";
import { useGame, type TimedEvent } from "./useGame";
import type { MemberView, RoomSnapshot } from "./protocol";

export default function App() {
  const [info, setInfo] = useState<DiscordInfo | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);

  useEffect(() => {
    initDiscord()
      .then((i) => {
        if (i) setInfo(i);
        else setNeedsSetup(true);
      })
      .catch((e) => setInitError(String(e?.message || e)));
  }, []);

  if (initError) return <Centered>Init error: {initError}</Centered>;
  if (needsSetup && !info) return <StandaloneSetup onReady={setInfo} />;
  if (!info) return <Centered>Đang khởi tạo Discord SDK…</Centered>;

  return <Game info={info} />;
}

function StandaloneSetup({ onReady }: { onReady: (info: DiscordInfo) => void }) {
  const [name, setName] = useState(() => localStorage.getItem("wc.name") || "");
  const [mode, setMode] = useState<"create" | "join">("create");
  const [roomId, setRoomId] = useState("");

  const submit = () => {
    const finalName = name.trim() || `Guest-${Math.floor(Math.random() * 1000)}`;
    const finalInstance =
      mode === "create"
        ? "web-" + Math.random().toString(36).slice(2, 10)
        : roomId.trim();
    if (!finalInstance) return;
    localStorage.setItem("wc.name", finalName);
    const url = new URL(location.href);
    url.searchParams.set("instance", finalInstance);
    url.searchParams.set("name", finalName);
    history.replaceState(null, "", url.toString());
    onReady({
      instanceId: finalInstance,
      inDiscord: false,
      name: finalName,
      avatarUrl: null,
    });
  };

  const canSubmit = mode === "create" || roomId.trim().length > 0;

  return (
    <div style={{ ...styles.wrap, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ ...styles.panel, width: "100%", maxWidth: 420 }}>
        <h2 style={{ margin: "0 0 4px" }}>World Chain</h2>
        <p style={styles.hint}>Chế độ web — không cần Discord. Mở 2 tab (incognito) để test 2 người.</p>

        <label style={styles.label}>Tên hiển thị</label>
        <input
          style={styles.input}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Alice"
          maxLength={24}
          autoFocus
        />

        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          <button
            style={mode === "create" ? styles.tabActive : styles.tab}
            onClick={() => setMode("create")}
          >
            Tạo phòng mới
          </button>
          <button
            style={mode === "join" ? styles.tabActive : styles.tab}
            onClick={() => setMode("join")}
          >
            Vào phòng có sẵn
          </button>
        </div>

        {mode === "join" && (
          <>
            <label style={styles.label}>Room ID</label>
            <input
              style={styles.input}
              value={roomId}
              onChange={(e) => setRoomId(e.target.value)}
              placeholder="dán ID phòng từ link bạn nhận"
              onKeyDown={(e) => e.key === "Enter" && canSubmit && submit()}
            />
          </>
        )}

        <button
          style={{ ...styles.btnPrimary, width: "100%", marginTop: 16 }}
          disabled={!canSubmit}
          onClick={submit}
        >
          {mode === "create" ? "Tạo phòng" : "Vào phòng"}
        </button>
      </div>
    </div>
  );
}

function Game({ info }: { info: DiscordInfo }) {
  const game = useGame(info.instanceId, info.name, info.avatarUrl);
  const { connected, room, error, events } = game;

  if (!connected) {
    return (
      <Centered>{room ? "Mất kết nối — đang kết nối lại…" : "Đang kết nối server…"}</Centered>
    );
  }
  if (!room) return <Centered>Đang vào phòng…</Centered>;

  const players = room.members.filter((m) => m.role === "player");
  const spectators = room.members.filter((m) => m.role === "spectator");
  const you = room.members.find((m) => m.id === room.youId);
  const host = room.members.find((m) => m.id === room.hostId);
  const current = room.members.find((m) => m.id === room.currentPlayerId);
  const isHost = room.youId === room.hostId;
  const isYourTurn =
    room.status === "playing" &&
    room.currentPlayerId === room.youId &&
    !!you?.alive;

  return (
    <div style={styles.wrap}>
      <Header info={info} room={room} players={players} spectators={spectators} you={you} host={host} />

      <PlayersBar
        players={players}
        currentId={room.currentPlayerId}
        youId={room.youId}
        hostId={room.hostId}
      />

      {(room.status === "lobby" || room.status === "ended") && (
        <RoomActions
          room={room}
          you={you}
          isHost={isHost}
          winner={room.members.find((m) => m.id === room.winner) ?? null}
          onSit={game.sitDown}
          onStand={game.standUp}
          onStart={game.startGame}
        />
      )}

      {room.status === "playing" && (
        <Playing
          lastWord={room.lastWord}
          currentName={current?.name ?? "?"}
          turnRemaining={room.turnRemaining}
          turnEpoch={room.turnEpoch}
          turnMs={room.turnMs}
          isYourTurn={isYourTurn}
          youRole={room.youRole}
          onSubmit={game.submitWord}
          onStand={game.standUp}
          usedCount={room.usedCount}
          usedWords={room.usedWords}
        />
      )}

      <SpectatorBar spectators={spectators} youId={room.youId} hostId={room.hostId} />

      <Toasts events={events} />

      {error && (
        <div style={styles.error} onClick={game.dismissError}>
          ⚠ {error} <span style={styles.errorDismiss}>(bấm để ẩn)</span>
        </div>
      )}
    </div>
  );
}

function Header({
  info,
  room,
  players,
  spectators,
  you,
  host,
}: {
  info: DiscordInfo;
  room: RoomSnapshot;
  players: MemberView[];
  spectators: MemberView[];
  you: MemberView | undefined;
  host: MemberView | undefined;
}) {
  const youLabel =
    you?.role === "player"
      ? you.alive
        ? "🟢 Bạn đang chơi"
        : "💀 Bạn bị loại"
      : "👀 Bạn đang xem";
  return (
    <header style={styles.header}>
      <div style={styles.title}>World Chain</div>
      <div style={styles.headerMeta}>
        <span style={styles.badge}>{info.inDiscord ? "🎮 Discord" : "🧪 Dev"}</span>
        <span style={styles.metaText}>
          Room <code>{room.roomId.slice(0, 8)}</code>
        </span>
        {!info.inDiscord && <ShareLinkButton />}
        {host ? (
          <span style={styles.metaText}>
            👑 <b>{host.name}</b>
            {host.id === room.youId ? " (bạn)" : ""}
          </span>
        ) : (
          <span style={styles.metaText}>· Chưa có trưởng phòng</span>
        )}
        <span style={styles.metaText}>
          · 👥 {players.length}/{room.maxPlayers} chơi · {spectators.length} xem
        </span>
        <span style={styles.metaText}>· {youLabel}</span>
      </div>
    </header>
  );
}

function ShareLinkButton() {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const url = new URL(location.href);
    url.searchParams.delete("name"); // friend chooses their own name
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      prompt("Copy link này gửi bạn:", url.toString());
    }
  };
  return (
    <button style={styles.shareBtn} onClick={copy}>
      {copied ? "✓ Đã copy" : "🔗 Copy link mời"}
    </button>
  );
}

function PlayersBar({
  players,
  currentId,
  youId,
  hostId,
}: {
  players: MemberView[];
  currentId: string | null;
  youId: string;
  hostId: string | null;
}) {
  if (players.length === 0) {
    return (
      <div style={styles.emptySeats}>
        <em>Chưa có ai ngồi vào ghế chơi. Bấm <b>Chơi</b> để vào ghế.</em>
      </div>
    );
  }
  return (
    <ul style={styles.players}>
      {players.map((p) => {
        const isCurrent = p.id === currentId;
        return (
          <li
            key={p.id}
            style={{
              ...styles.player,
              opacity: p.alive ? 1 : 0.4,
              borderColor: isCurrent ? "#5865F2" : "#444",
              background: isCurrent ? "#2a2f55" : "#1f1f28",
            }}
          >
            <Avatar member={p} size={24} />
            <span>{p.name}</span>
            {p.id === hostId && <span title="Trưởng phòng">👑</span>}
            {p.id === youId && <span style={styles.tag}>bạn</span>}
            {!p.connected && <span style={styles.tag}>rời</span>}
            {!p.alive && <span style={styles.tag}>💀</span>}
          </li>
        );
      })}
    </ul>
  );
}

function RoomActions({
  room,
  you,
  isHost,
  winner,
  onSit,
  onStand,
  onStart,
}: {
  room: RoomSnapshot;
  you: MemberView | undefined;
  isHost: boolean;
  winner: MemberView | null;
  onSit: () => void;
  onStand: () => void;
  onStart: () => void;
}) {
  const playerCount = room.members.filter((m) => m.role === "player").length;
  const seatsLeft = room.maxPlayers - playerCount;
  const canStart = playerCount >= room.minPlayers && playerCount <= room.maxPlayers;
  const isPlayer = you?.role === "player";
  const isEnded = room.status === "ended";

  return (
    <div style={styles.panel}>
      {isEnded && (
        <h2 style={{ margin: "0 0 8px" }}>
          {winner ? `🏆 ${winner.name} thắng!` : "Ván đã kết thúc"}
        </h2>
      )}
      <div style={styles.panelHead}>
        <div>
          {playerCount}/{room.maxPlayers} đang ngồi.{" "}
          {playerCount < room.minPlayers
            ? `Cần ít nhất ${room.minPlayers} người chơi.`
            : isHost
              ? "Đủ người, bấm Bắt đầu."
              : "Đủ người, đợi trưởng phòng bắt đầu."}
        </div>
      </div>

      <div style={styles.row}>
        {isPlayer ? (
          <button style={styles.btnGhost} onClick={onStand}>
            Rời ghế
          </button>
        ) : (
          <button
            style={styles.btn}
            disabled={seatsLeft <= 0}
            onClick={onSit}
            title={seatsLeft <= 0 ? "Đã đủ người chơi" : ""}
          >
            🪑 Chơi {seatsLeft > 0 ? `(còn ${seatsLeft})` : "(hết chỗ)"}
          </button>
        )}
        {canStart && isHost && (
          <button style={styles.btnPrimary} onClick={onStart}>
            ▶ Bắt đầu
          </button>
        )}
        {canStart && !isHost && (
          <span style={styles.hint}>👑 Đợi trưởng phòng bấm Bắt đầu</span>
        )}
      </div>

      {!isEnded && (
        <p style={styles.hint}>
          Luật: Nhập một từ tiếng Anh. Từ sau phải bắt đầu bằng chữ cái cuối của từ
          trước và chưa được dùng. Mỗi lượt 10 giây — hết giờ hoặc sai là bị loại.
        </p>
      )}
    </div>
  );
}

function Playing({
  lastWord,
  currentName,
  turnRemaining,
  turnEpoch,
  turnMs,
  isYourTurn,
  youRole,
  onSubmit,
  onStand,
  usedCount,
  usedWords,
}: {
  lastWord: string | null;
  currentName: string;
  turnRemaining: number | null;
  turnEpoch: number;
  turnMs: number;
  isYourTurn: boolean;
  youRole: "player" | "spectator";
  onSubmit: (w: string) => void;
  onStand: () => void;
  usedCount: number;
  usedWords: string[];
}) {
  const [word, setWord] = useState("");
  const remaining = useCountdown(turnRemaining, turnEpoch);

  // Only clear when turn changes (server accepted). Keep word on rejection so
  // player can fix the typo and resubmit.
  useEffect(() => {
    setWord("");
  }, [turnEpoch]);

  const submit = () => {
    if (!word.trim()) return;
    onSubmit(word);
  };

  const handleStand = () => {
    if (confirm("Rời ghế giữa ván = bị loại. Bạn chắc chứ?")) onStand();
  };

  const pct = turnRemaining != null ? Math.max(0, Math.min(1, remaining / turnMs)) : 0;
  const requiredLetter = lastWord ? lastWord[lastWord.length - 1] : null;
  const isSpectator = youRole === "spectator";

  const panelStyle: React.CSSProperties = isYourTurn
    ? {
        ...styles.panel,
        borderColor: "#3ba55c",
        boxShadow: "0 0 0 2px rgba(59,165,92,0.35), 0 0 24px rgba(59,165,92,0.15)",
      }
    : styles.panel;

  return (
    <div style={panelStyle}>
      <div style={styles.row}>
        <div>
          Lượt: <b>{currentName}</b>{" "}
          {isYourTurn ? <span style={styles.youTurn}>(bạn!)</span> : null}
        </div>
        <div style={styles.timer}>{(remaining / 1000).toFixed(1)}s</div>
      </div>

      <div style={styles.barWrap}>
        <div
          style={{
            ...styles.bar,
            width: `${pct * 100}%`,
            background: pct < 0.3 ? "#e74c3c" : "#5865F2",
          }}
        />
      </div>

      <div style={{ margin: "12px 0" }}>
        {lastWord ? (
          <>
            Từ trước: <b style={styles.word}>{lastWord}</b> · Chữ bắt đầu:{" "}
            <b>{requiredLetter?.toUpperCase()}</b>
          </>
        ) : (
          <em>Người chơi đầu tiên nhập từ tiếng Anh bất kỳ.</em>
        )}
      </div>

      {requiredLetter && <UsedHint letter={requiredLetter} usedWords={usedWords} />}

      {isSpectator ? (
        <div style={styles.spectatorNote}>
          👀 Bạn đang xem — đợi ván kết thúc để vào ghế ván sau.
        </div>
      ) : (
        <div style={styles.row}>
          <TurnInput
            value={word}
            onChange={setWord}
            onSubmit={submit}
            isYourTurn={isYourTurn}
            turnEpoch={turnEpoch}
          />
          {isYourTurn && (
            <button
              style={styles.btnPrimary}
              disabled={!word.trim()}
              onClick={submit}
            >
              Gửi
            </button>
          )}
        </div>
      )}

      <div style={{ ...styles.row, marginTop: 12 }}>
        <span style={styles.hint}>Số từ đã dùng: {usedCount}</span>
        {!isSpectator && (
          <button style={styles.btnGhostSm} onClick={handleStand}>
            Rời ghế (bị loại)
          </button>
        )}
      </div>
    </div>
  );
}

function SpectatorBar({
  spectators,
  youId,
  hostId,
}: {
  spectators: MemberView[];
  youId: string;
  hostId: string | null;
}) {
  const [expanded, setExpanded] = useState(false);
  if (spectators.length === 0) return null;
  const limit = 5;
  const overflow = spectators.length > limit;
  const shown = expanded || !overflow ? spectators : spectators.slice(0, limit);

  return (
    <div style={styles.specBar}>
      <span style={styles.specTitle}>👀 Đang xem ({spectators.length})</span>
      <div style={styles.specList}>
        {shown.map((s) => (
          <span
            key={s.id}
            style={{
              ...styles.specChip,
              opacity: s.connected ? 1 : 0.4,
              outline: s.id === youId ? "2px solid #5865F2" : "none",
            }}
          >
            <Avatar member={s} size={18} />
            <span style={styles.specName}>
              {s.id === hostId && "👑 "}
              {s.name}
            </span>
          </span>
        ))}
        {overflow && (
          <button style={styles.specMore} onClick={() => setExpanded((v) => !v)}>
            {expanded ? "Thu gọn" : `+${spectators.length - limit} nữa`}
          </button>
        )}
      </div>
    </div>
  );
}

function Avatar({ member, size }: { member: MemberView; size: number }) {
  if (member.avatarUrl) {
    return (
      <img
        src={member.avatarUrl}
        alt=""
        width={size}
        height={size}
        style={{ borderRadius: "50%", display: "block" }}
        referrerPolicy="no-referrer"
      />
    );
  }
  const letter = member.name[0]?.toUpperCase() ?? "?";
  return (
    <span
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        background: "#3a3a48",
        color: "#eaeaf0",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: Math.round(size * 0.55),
        fontWeight: 600,
      }}
    >
      {letter}
    </span>
  );
}

function Toasts({ events }: { events: TimedEvent[] }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(h);
  }, []);
  const visible = useMemo(
    () => events.filter((e) => now - e.at < 5000).slice(-4),
    [events, now],
  );
  if (visible.length === 0) return null;
  return (
    <div style={styles.toastWrap}>
      {visible.map((e) => (
        <div key={e.id} style={styles.toast}>
          {formatEvent(e)}
        </div>
      ))}
    </div>
  );
}

function formatEvent(e: TimedEvent): string {
  const ev = e.event;
  switch (ev.kind) {
    case "sit":
      return `🪑 ${ev.name} đã vào ghế`;
    case "stand":
      return `🚶 ${ev.name} rời ghế`;
    case "eliminated": {
      const why =
        ev.reason === "timeout" ? "hết giờ" : ev.reason === "wrong" ? "từ sai" : "rời ghế";
      return `💀 ${ev.name} bị loại (${why})`;
    }
  }
}

function UsedHint({ letter, usedWords }: { letter: string; usedWords: string[] }) {
  const matches = useMemo(
    () => usedWords.filter((w) => w[0] === letter).sort(),
    [usedWords, letter],
  );
  if (matches.length === 0) return null;
  return (
    <div style={styles.usedHint}>
      <span style={styles.usedHintLabel}>
        Đã dùng với <b>{letter.toUpperCase()}</b> ({matches.length}):
      </span>
      <div style={styles.usedHintChips}>
        {matches.map((w) => (
          <span key={w} style={styles.usedHintChip}>
            {w}
          </span>
        ))}
      </div>
    </div>
  );
}

function TurnInput({
  value,
  onChange,
  onSubmit,
  isYourTurn,
  turnEpoch,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  isYourTurn: boolean;
  turnEpoch: number;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (isYourTurn) ref.current?.focus();
  }, [isYourTurn, turnEpoch]);

  return (
    <input
      ref={ref}
      style={styles.input}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => e.key === "Enter" && isYourTurn && onSubmit()}
      placeholder={isYourTurn ? "Lượt của bạn — gõ từ rồi Enter…" : "Đang chờ người khác…"}
      disabled={!isYourTurn}
    />
  );
}

function useCountdown(initialRemaining: number | null, epoch: number): number {
  const [remaining, setRemaining] = useState<number>(initialRemaining ?? 0);
  useEffect(() => {
    if (initialRemaining == null) {
      setRemaining(0);
      return;
    }
    const startedAt = Date.now();
    const baseline = initialRemaining;
    setRemaining(baseline);
    const h = setInterval(() => {
      const left = baseline - (Date.now() - startedAt);
      setRemaining(left > 0 ? left : 0);
    }, 100);
    return () => clearInterval(h);
    // baseline is taken from initialRemaining at mount/epoch-change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch]);
  return remaining;
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ ...styles.wrap, justifyContent: "center", alignItems: "center", display: "flex" }}>
      {children}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  wrap: {
    maxWidth: 720,
    margin: "0 auto",
    padding: 20,
    color: "#eaeaf0",
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
    minHeight: "100vh",
    boxSizing: "border-box",
    position: "relative",
  },
  header: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    marginBottom: 16,
    paddingBottom: 12,
    borderBottom: "1px solid #232330",
  },
  title: { fontSize: 22, fontWeight: 700 },
  headerMeta: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
    fontSize: 12,
    color: "#a0a0b0",
  },
  badge: {
    fontSize: 11,
    padding: "2px 8px",
    borderRadius: 999,
    background: "#2a2a34",
    border: "1px solid #444",
  },
  metaText: { fontSize: 12, color: "#a0a0b0" },
  emptySeats: {
    padding: 16,
    background: "#15151c",
    borderRadius: 8,
    border: "1px dashed #333",
    color: "#a0a0b0",
    fontSize: 13,
    marginBottom: 16,
  },
  players: {
    listStyle: "none",
    padding: 0,
    display: "flex",
    flexWrap: "wrap",
    gap: 8,
    margin: "0 0 16px",
  },
  player: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "6px 12px",
    border: "2px solid",
    borderRadius: 999,
    fontSize: 14,
  },
  tag: {
    fontSize: 10,
    padding: "1px 6px",
    borderRadius: 4,
    background: "#333",
  },
  panel: {
    background: "#1a1a22",
    borderRadius: 12,
    padding: 20,
    border: "1px solid #333",
  },
  panelHead: { marginBottom: 12 },
  btn: {
    padding: "10px 18px",
    background: "#2a2a34",
    color: "#fff",
    border: "1px solid #444",
    borderRadius: 8,
    cursor: "pointer",
    fontSize: 14,
    fontWeight: 600,
  },
  btnPrimary: {
    padding: "10px 18px",
    background: "#5865F2",
    color: "#fff",
    border: 0,
    borderRadius: 8,
    cursor: "pointer",
    fontSize: 14,
    fontWeight: 600,
  },
  btnGhost: {
    padding: "10px 18px",
    background: "transparent",
    color: "#a0a0b0",
    border: "1px solid #444",
    borderRadius: 8,
    cursor: "pointer",
    fontSize: 14,
  },
  btnGhostSm: {
    padding: "6px 12px",
    background: "transparent",
    color: "#a0a0b0",
    border: "1px solid #444",
    borderRadius: 6,
    cursor: "pointer",
    fontSize: 12,
  },
  input: {
    flex: 1,
    padding: "10px 12px",
    fontSize: 16,
    borderRadius: 8,
    border: "1px solid #444",
    background: "#0f0f14",
    color: "#fff",
    outline: "none",
  },
  row: { display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between" },
  timer: { fontVariantNumeric: "tabular-nums", fontWeight: 600 },
  youTurn: { color: "#5865F2", fontWeight: 700 },
  barWrap: {
    height: 6,
    background: "#2a2a34",
    borderRadius: 3,
    overflow: "hidden",
    marginTop: 8,
  },
  bar: { height: "100%", transition: "width 100ms linear" },
  word: { color: "#7289da", fontSize: 20 },
  hint: { fontSize: 12, color: "#a0a0b0", marginTop: 12 },
  spectatorNote: {
    padding: 12,
    background: "#15151c",
    border: "1px dashed #333",
    borderRadius: 8,
    fontSize: 13,
    color: "#a0a0b0",
  },
  specBar: {
    marginTop: 16,
    padding: 12,
    background: "#15151c",
    borderRadius: 8,
    border: "1px solid #232330",
  },
  specTitle: { fontSize: 12, color: "#a0a0b0", marginRight: 8 },
  specList: {
    display: "flex",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 6,
  },
  specChip: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    padding: "3px 8px 3px 4px",
    background: "#1f1f28",
    border: "1px solid #2a2a34",
    borderRadius: 999,
    fontSize: 12,
  },
  specName: { color: "#cfcfd8" },
  specMore: {
    background: "transparent",
    color: "#a0a0b0",
    border: "1px solid #2a2a34",
    borderRadius: 999,
    padding: "3px 10px",
    fontSize: 12,
    cursor: "pointer",
  },
  toastWrap: {
    position: "fixed",
    bottom: 16,
    right: 16,
    display: "flex",
    flexDirection: "column",
    gap: 6,
    zIndex: 100,
    pointerEvents: "none",
  },
  toast: {
    padding: "8px 12px",
    background: "#1a1a22",
    border: "1px solid #333",
    borderRadius: 8,
    fontSize: 13,
    color: "#eaeaf0",
    boxShadow: "0 4px 12px rgba(0,0,0,0.4)",
  },
  error: {
    marginTop: 12,
    padding: 10,
    background: "#3a1f1f",
    border: "1px solid #e74c3c",
    borderRadius: 8,
    fontSize: 13,
    cursor: "pointer",
  },
  errorDismiss: { fontSize: 11, color: "#a0a0b0", marginLeft: 8 },
  label: {
    display: "block",
    fontSize: 12,
    color: "#a0a0b0",
    marginTop: 12,
    marginBottom: 4,
  },
  tab: {
    flex: 1,
    padding: "8px 12px",
    background: "#15151c",
    color: "#a0a0b0",
    border: "1px solid #2a2a34",
    borderRadius: 8,
    cursor: "pointer",
    fontSize: 13,
  },
  tabActive: {
    flex: 1,
    padding: "8px 12px",
    background: "#2a2f55",
    color: "#fff",
    border: "1px solid #5865F2",
    borderRadius: 8,
    cursor: "pointer",
    fontSize: 13,
    fontWeight: 600,
  },
  shareBtn: {
    fontSize: 11,
    padding: "3px 10px",
    borderRadius: 999,
    background: "#2a2a34",
    border: "1px solid #444",
    color: "#eaeaf0",
    cursor: "pointer",
  },
  usedHint: {
    margin: "0 0 12px",
    padding: 10,
    background: "#15151c",
    border: "1px solid #232330",
    borderRadius: 8,
  },
  usedHintLabel: { fontSize: 12, color: "#a0a0b0" },
  usedHintChips: {
    display: "flex",
    flexWrap: "wrap",
    gap: 4,
    marginTop: 6,
  },
  usedHintChip: {
    fontSize: 12,
    padding: "2px 8px",
    background: "#2a2a34",
    border: "1px solid #3a3a48",
    borderRadius: 4,
    color: "#cfcfd8",
    fontFamily: "ui-monospace, SFMono-Regular, monospace",
  },
};
