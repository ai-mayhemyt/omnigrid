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
  const [chatMessages, setChatMessages] = useState<WatchPartyChatMessage[]>([]);
  const [reactions, setReactions] = useState<WatchPartyReaction[]>([]);

  const clientIdRef = useRef<string>('');
  if (!clientIdRef.current) {
    clientIdRef.current = `wp_${Math.random().toString(36).slice(2, 10)}`;
  }

  const eventSourceRef = useRef<EventSource | null>(null);
  const isRemoteUpdateRef = useRef(false);
  const onRemoteSyncCallbackRef = useRef<((room: WatchPartyRoom) => void) | null>(null);

  const registerSyncHandler = useCallback((cb: (room: WatchPartyRoom) => void) => {
    onRemoteSyncCallbackRef.current = cb;
  }, []);

  const leaveRoom = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    setRoom(null);
    setChatMessages([]);
    setReactions([]);
    setPartyError(null);
  }, []);

  const connectEvents = useCallback(
    (roomId: string) => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }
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
          isRemoteUpdateRef.current = true;
          setRoom(next);
          if (Array.isArray(next.chatMessages)) {
            setChatMessages(next.chatMessages);
          }
          onRemoteSyncCallbackRef.current?.(next);
          window.setTimeout(() => {
            isRemoteUpdateRef.current = false;
          }, 300);
        } catch {
          // Ignore malformed event
        }
      });
      es.addEventListener('chat', (evt) => {
        try {
          const msg = JSON.parse((evt as MessageEvent).data) as WatchPartyChatMessage;
          setChatMessages((prev) =>
            prev.some((m) => m.id === msg.id) ? prev : [...prev.slice(-79), msg]
          );
        } catch {
          // ignore
        }
      });
      es.addEventListener('reaction', (evt) => {
        try {
          const rx = JSON.parse((evt as MessageEvent).data) as WatchPartyReaction;
          setReactions((prev) => [...prev.slice(-15), rx]);
          window.setTimeout(() => {
            setReactions((prev) => prev.filter((item) => item.id !== rx.id));
          }, 3200);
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
    [displayName]
  );

  useEffect(() => {
    return () => {
      eventSourceRef.current?.close();
    };
  }, []);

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
        connectEvents(created.roomId);
        return created;
      } catch (err) {
        setPartyError(err instanceof Error ? err.message : 'Unable to start Watch Party');
        return null;
      } finally {
        setIsConnecting(false);
      }
    },
    [connectEvents, displayName]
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
        connectEvents(found.roomId);
        return found;
      } catch (err) {
        setPartyError(err instanceof Error ? err.message : 'Watch Party code not found.');
        return null;
      } finally {
        setIsConnecting(false);
      }
    },
    [connectEvents]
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
      if (!room || !text.trim()) return;
      await sendWatchPartyChat(room.roomId, displayName || 'Guest', text.trim());
    },
    [room, displayName]
  );

  const sendReaction = useCallback(
    async (emoji: string) => {
      if (!room) return;
      await sendWatchPartyReaction(room.roomId, displayName || 'Guest', emoji);
    },
    [room, displayName]
  );

  return {
    room,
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
    registerSyncHandler,
  };
}
