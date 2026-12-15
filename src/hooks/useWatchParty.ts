import { useCallback, useEffect, useRef, useState } from 'react';
import {
  WatchPartyChatMessage,
  WatchPartyReaction,
  WatchPartyRoom,
} from '../types/omnigrid';
import {
  createWatchPartyRoom,
  fetchWatchPartyRoom,
  syncWatchPartyState,
} from '../services/bridge';
import { sendWatchPartyChat, sendWatchPartyReaction } from '../services/bridge-mega';

export function useWatchParty(displayName: string) {
  const [room, setRoom] = useState<WatchPartyRoom | null>(null);
  const [partyError, setPartyError] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [transportMode, setTransportMode] = useState<'websocket' | 'sse'>('websocket');
  const [chatMessages, setChatMessages] = useState<WatchPartyChatMessage[]>([]);
  const [reactions, setReactions] = useState<WatchPartyReaction[]>([]);

  const clientIdRef = useRef<string>('');
  if (!clientIdRef.current) {
    clientIdRef.current = `wp_${Math.random().toString(36).slice(2, 10)}`;
  }

  const wsRef = useRef<WebSocket | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const activeRoomIdRef = useRef<string | null>(null);
  const intentionallyClosedRef = useRef(false);
  const pendingOutboundRef = useRef<Array<Record<string, unknown>>>([]);
  const isRemoteUpdateRef = useRef(false);
  const onRemoteSyncCallbackRef = useRef<((room: WatchPartyRoom) => void) | null>(null);

  const registerSyncHandler = useCallback((cb: (room: WatchPartyRoom) => void) => {
    onRemoteSyncCallbackRef.current = cb;
  }, []);

  const closeTransports = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
  }, []);

  const applyIncomingSync = useCallback(
    (next: WatchPartyRoom & { chatMessages?: WatchPartyChatMessage[] }) => {
      isRemoteUpdateRef.current = true;
      setRoom(next);
      if (Array.isArray(next.chatMessages)) {
        setChatMessages((prev) => {
          const map = new Map<string, WatchPartyChatMessage>();
          for (const m of prev) map.set(m.id, m);
          for (const m of next.chatMessages || []) map.set(m.id, m);
          return Array.from(map.values())
            .sort((a, b) => a.sentAt - b.sentAt)
            .slice(-80);
        });
      }
      onRemoteSyncCallbackRef.current?.(next);
      window.setTimeout(() => {
        isRemoteUpdateRef.current = false;
      }, 300);
    },
    []
  );

  const applyIncomingChat = useCallback((msg: WatchPartyChatMessage) => {
    if (!msg?.id) return;
    setChatMessages((prev) =>
      prev.some((m) => m.id === msg.id) ? prev : [...prev.slice(-79), msg]
    );
  }, []);

  const applyIncomingReaction = useCallback((rx: WatchPartyReaction) => {
    if (!rx?.id) return;
    setReactions((prev) =>
      prev.some((item) => item.id === rx.id) ? prev : [...prev.slice(-15), rx]
    );
    window.setTimeout(() => {
      setReactions((prev) => prev.filter((item) => item.id !== rx.id));
    }, 3200);
  }, []);

  const connectSseFallback = useCallback(
    (roomId: string) => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }
      setTransportMode('sse');
      const es = new EventSource(
        `/api/watch-party/${encodeURIComponent(roomId)}/events?clientId=${encodeURIComponent(
          clientIdRef.current
        )}&name=${encodeURIComponent(displayName || 'Guest')}`
      );
      es.addEventListener('sync', (evt) => {
        try {
          const next = JSON.parse((evt as MessageEvent).data) as WatchPartyRoom & {
            chatMessages?: WatchPartyChatMessage[];
          };
          applyIncomingSync(next);
        } catch {
          // Ignore malformed event
        }
      });
      es.addEventListener('chat', (evt) => {
        try {
          applyIncomingChat(JSON.parse((evt as MessageEvent).data) as WatchPartyChatMessage);
        } catch {
          // ignore
        }
      });
      es.addEventListener('reaction', (evt) => {
        try {
          applyIncomingReaction(JSON.parse((evt as MessageEvent).data) as WatchPartyReaction);
        } catch {
          // ignore
        }
      });
      es.onerror = () => {
        setPartyError('Reconnecting Watch Party...');
      };
      es.onopen = () => {
        setPartyError(null);
      };
      eventSourceRef.current = es;
    },
    [applyIncomingChat, applyIncomingReaction, applyIncomingSync, displayName]
  );

  const connectWebSocket = useCallback(
    (roomId: string) => {
      closeTransports();
      activeRoomIdRef.current = roomId;
      intentionallyClosedRef.current = false;

      if (typeof WebSocket === 'undefined') {
        connectSseFallback(roomId);
        return;
      }

      let openedOnce = false;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/api/watch-party/ws?roomId=${encodeURIComponent(
        roomId
      )}&clientId=${encodeURIComponent(clientIdRef.current)}&name=${encodeURIComponent(
        displayName || 'Guest'
      )}`;

      try {
        const ws = new WebSocket(url);
        wsRef.current = ws;

        ws.onopen = () => {
          openedOnce = true;
          reconnectAttemptRef.current = 0;
          setTransportMode('websocket');
          setPartyError(null);
          if (eventSourceRef.current) {
            eventSourceRef.current.close();
            eventSourceRef.current = null;
          }
          if (pendingOutboundRef.current.length > 0) {
            const queued = [...pendingOutboundRef.current];
            pendingOutboundRef.current = [];
            for (const item of queued) {
              try {
                ws.send(JSON.stringify(item));
              } catch {
                // ignore
              }
            }
          }
        };

        ws.onmessage = (evt) => {
          try {
            const data = JSON.parse(String(evt.data || '{}')) as {
              type?: string;
              room?: WatchPartyRoom & { chatMessages?: WatchPartyChatMessage[] };
              payload?: unknown;
            };
            if (data.type === 'sync') {
              const next = (data.room || data.payload) as
                | (WatchPartyRoom & { chatMessages?: WatchPartyChatMessage[] })
                | undefined;
              if (next) applyIncomingSync(next);
            } else if (data.type === 'chat' && data.payload) {
              applyIncomingChat(data.payload as WatchPartyChatMessage);
            } else if (data.type === 'reaction' && data.payload) {
              applyIncomingReaction(data.payload as WatchPartyReaction);
            }
          } catch {
            // ignore malformed WS frame
          }
        };

        ws.onerror = () => {
          if (!openedOnce && !eventSourceRef.current) {
            connectSseFallback(roomId);
          }
        };

        ws.onclose = (closeEvt) => {
          if (wsRef.current === ws) {
            wsRef.current = null;
          }
          if (intentionallyClosedRef.current || activeRoomIdRef.current !== roomId) {
            return;
          }
          if (closeEvt.code === 4004) {
            setPartyError('Watch Party room ended.');
            return;
          }
          if (!openedOnce && !eventSourceRef.current) {
            connectSseFallback(roomId);
            return;
          }
          setPartyError('Reconnecting live Watch Party...');
          const attempt = reconnectAttemptRef.current++;
          const delayMs = Math.min(10000, 1000 * Math.pow(2, attempt));
          reconnectTimerRef.current = window.setTimeout(() => {
            if (!intentionallyClosedRef.current && activeRoomIdRef.current === roomId) {
              connectWebSocket(roomId);
            }
          }, delayMs);
        };
      } catch {
        connectSseFallback(roomId);
      }
    },
    [
      applyIncomingChat,
      applyIncomingReaction,
      applyIncomingSync,
      closeTransports,
      connectSseFallback,
      displayName,
    ]
  );

  const leaveRoom = useCallback(() => {
    intentionallyClosedRef.current = true;
    activeRoomIdRef.current = null;
    pendingOutboundRef.current = [];
    closeTransports();
    setRoom(null);
    setChatMessages([]);
    setReactions([]);
    setPartyError(null);
  }, [closeTransports]);

  useEffect(() => {
    return () => {
      intentionallyClosedRef.current = true;
      closeTransports();
    };
  }, [closeTransports]);

  const startRoom = useCallback(
    async (mediaId: string, mediaTitle: string, positionSec = 0, paused = false) => {
      setIsConnecting(true);
      setPartyError(null);
      try {
        const created = (await createWatchPartyRoom({
          hostName: displayName || 'Host',
          mediaId,
          mediaTitle,
          positionSec,
          paused,
        })) as WatchPartyRoom & { chatMessages?: WatchPartyChatMessage[] };
        setRoom(created);
        setChatMessages(created.chatMessages || []);
        connectWebSocket(created.roomId);
        return created;
      } catch (err) {
        setPartyError(err instanceof Error ? err.message : 'Unable to start Watch Party');
        return null;
      } finally {
        setIsConnecting(false);
      }
    },
    [connectWebSocket, displayName]
  );

  const joinRoom = useCallback(
    async (roomId: string) => {
      const code = roomId.trim().toUpperCase();
      if (!code) return null;
      setIsConnecting(true);
      setPartyError(null);
      try {
        const found = (await fetchWatchPartyRoom(code)) as WatchPartyRoom & {
          chatMessages?: WatchPartyChatMessage[];
        };
        setRoom(found);
        setChatMessages(found.chatMessages || []);
        connectWebSocket(found.roomId);
        return found;
      } catch (err) {
        setPartyError(err instanceof Error ? err.message : 'Watch Party code not found.');
        return null;
      } finally {
        setIsConnecting(false);
      }
    },
    [connectWebSocket]
  );

  const publishSync = useCallback(
    async (patch: {
      positionSec?: number;
      paused?: boolean;
      playbackRate?: number;
      mediaId?: string;
      mediaTitle?: string;
    }) => {
      if (!room || isRemoteUpdateRef.current) return;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'sync', ...patch }));
        return;
      }
      try {
        await syncWatchPartyState(room.roomId, {
          clientId: clientIdRef.current,
          name: displayName || 'Guest',
          ...patch,
        });
      } catch {
        // Ignore transient sync error
      }
    },
    [room, displayName]
  );

  const sendChat = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!room || !clean) return;
      const id = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'chat', id, text: clean }));
        return;
      }
      if (transportMode === 'websocket' && ws && ws.readyState === WebSocket.CONNECTING) {
        pendingOutboundRef.current.push({ type: 'chat', id, text: clean });
        return;
      }
      await sendWatchPartyChat(room.roomId, displayName || 'Guest', clean, id);
    },
    [room, displayName, transportMode]
  );

  const sendReaction = useCallback(
    async (emoji: string) => {
      if (!room) return;
      const id = `rx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'react', id, emoji }));
        return;
      }
      if (transportMode === 'websocket' && ws && ws.readyState === WebSocket.CONNECTING) {
        pendingOutboundRef.current.push({ type: 'react', id, emoji });
        return;
      }
      await sendWatchPartyReaction(room.roomId, displayName || 'Guest', emoji, id);
    },
    [room, displayName, transportMode]
  );

  const resyncToRoom = useCallback(async () => {
    if (!room) return;
    try {
      const latest = (await fetchWatchPartyRoom(room.roomId)) as WatchPartyRoom & {
        chatMessages?: WatchPartyChatMessage[];
      };
      applyIncomingSync(latest);
    } catch {
      // ignore
    }
  }, [room, applyIncomingSync]);

  return {
    room,
    transportMode,
    chatMessages,
    reactions,
    partyError,
    isConnecting,
    isRemoteUpdateRef,
    startRoom,
    joinRoom,
    leaveRoom,
    publishSync,
    sendChat,
    sendReaction,
    resyncToRoom,
    registerSyncHandler,
  };
}
