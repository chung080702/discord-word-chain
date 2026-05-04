import { useCallback, useEffect, useRef, useState } from "react";
import type { ClientMessage, RoomEvent, RoomSnapshot, ServerMessage } from "./protocol";
import { wsUrl } from "./discord";

export interface GameState {
  connected: boolean;
  room: RoomSnapshot | null;
  error: string | null;
  events: TimedEvent[];
}

export interface TimedEvent {
  id: number;
  at: number;
  event: RoomEvent;
}

let eventSeq = 0;

export function useGame(
  instanceId: string | null,
  name: string,
  avatarUrl: string | null,
) {
  const [state, setState] = useState<GameState>({
    connected: false,
    room: null,
    error: null,
    events: [],
  });
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!instanceId) return;
    let cancelled = false;
    let retryDelay = 1000;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (cancelled) return;
      const ws = new WebSocket(wsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        retryDelay = 1000;
        setState((s) => ({ ...s, connected: true }));
        const msg: ClientMessage = { type: "join", instanceId, name, avatarUrl };
        ws.send(JSON.stringify(msg));
      };

      ws.onmessage = (e) => {
        let data: ServerMessage;
        try {
          data = JSON.parse(e.data);
        } catch {
          return;
        }
        if (data.type === "state") {
          setState((s) => ({ ...s, room: data.room, error: null }));
        } else if (data.type === "error") {
          setState((s) => ({ ...s, error: data.message }));
        } else if (data.type === "event") {
          const ev: TimedEvent = { id: ++eventSeq, at: Date.now(), event: data.event };
          setState((s) => ({ ...s, events: [...s.events, ev].slice(-10) }));
        }
      };

      ws.onclose = () => {
        setState((s) => ({ ...s, connected: false }));
        if (cancelled) return;
        const delay = retryDelay;
        retryDelay = Math.min(retryDelay * 2, 10_000);
        retryTimer = setTimeout(connect, delay);
      };

      ws.onerror = () => {
        // onclose will fire afterwards and trigger reconnect
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      wsRef.current?.close();
    };
  }, [instanceId, name, avatarUrl]);

  const send = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }, []);

  const startGame = useCallback(() => send({ type: "start" }), [send]);
  const submitWord = useCallback(
    (word: string) => send({ type: "submit", word }),
    [send],
  );
  const sitDown = useCallback(() => send({ type: "sitDown" }), [send]);
  const standUp = useCallback(() => send({ type: "standUp" }), [send]);
  const dismissError = useCallback(
    () => setState((s) => ({ ...s, error: null })),
    [],
  );

  return {
    ...state,
    startGame,
    submitWord,
    sitDown,
    standUp,
    dismissError,
  };
}
