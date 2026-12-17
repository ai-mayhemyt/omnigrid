import { useCallback, useEffect, useState } from 'react';
import { LiveTvChannel, LiveTvProgram, NotificationItem, PillarId, ProgramReminder } from '../types/omnigrid';

const KEYS = {
  ITEMS: 'omnigrid_notifications_v1',
  REMINDERS: 'omnigrid_reminders_v1',
  ENABLED: 'omnigrid_notifications_enabled_v1',
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function useNotifications() {
  const [notifications, setNotifications] = useState<NotificationItem[]>(() =>
    loadJson(KEYS.ITEMS, [])
  );
  const [reminders, setReminders] = useState<ProgramReminder[]>(() =>
    loadJson(KEYS.REMINDERS, [])
  );
  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(() =>
    loadJson(KEYS.ENABLED, false)
  );
  const [permissionState, setPermissionState] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? window.Notification.permission
      : 'unsupported'
  );

  useEffect(() => {
    try {
      localStorage.setItem(KEYS.ITEMS, JSON.stringify(notifications.slice(0, 40)));
    } catch {
      // Ignore quota issues
    }
  }, [notifications]);

  useEffect(() => {
    try {
      localStorage.setItem(KEYS.REMINDERS, JSON.stringify(reminders));
    } catch {
      // Ignore quota issues
    }
  }, [reminders]);

  useEffect(() => {
    try {
      localStorage.setItem(KEYS.ENABLED, JSON.stringify(notificationsEnabled));
    } catch {
      // Ignore quota issues
    }
  }, [notificationsEnabled]);

  const dispatchWebNotification = useCallback(
    (title: string, body: string) => {
      if (!notificationsEnabled) return;
      if (typeof window === 'undefined' || !('Notification' in window)) return;
      if (window.Notification.permission !== 'granted') return;
      try {
        new window.Notification(title, {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
        });
      } catch {
        // Fallback silently on browsers requiring ServiceWorkerRegistration.showNotification
        if ('serviceWorker' in navigator) {
          navigator.serviceWorker.ready
            .then((reg) => {
              reg.showNotification(title, {
                body,
                icon: '/pwa-192x192.png',
                badge: '/pwa-192x192.png',
              });
            })
            .catch(() => {});
        }
      }
    },
    [notificationsEnabled]
  );

  const addNotification = useCallback(
    (input: {
      title: string;
      body: string;
      kind: NotificationItem['kind'];
      targetPillar?: PillarId;
      suppressPush?: boolean;
    }) => {
      const next: NotificationItem = {
        id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title: input.title,
        body: input.body,
        kind: input.kind,
        createdAt: Date.now(),
        read: false,
        targetPillar: input.targetPillar,
      };
      setNotifications((prev) => [next, ...prev].slice(0, 40));
      if (!input.suppressPush) {
        dispatchWebNotification(input.title, input.body);
      }
    },
    [dispatchWebNotification]
  );

  const requestPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPermissionState('unsupported');
      setNotificationsEnabled(true);
      return 'unsupported' as const;
    }
    try {
      const result = await window.Notification.requestPermission();
      setPermissionState(result);
      setNotificationsEnabled(true);
      if (result === 'granted') {
        try {
          new window.Notification('OmniGrid Notifications Enabled', {
            body: 'You will receive alerts for newly indexed media, grabs, and Live TV reminders.',
            icon: '/pwa-192x192.png',
          });
        } catch {
          // Ignore constructor fallback
        }
      }
      return result;
    } catch {
      return permissionState;
    }
  }, [permissionState]);

  const toggleNotifications = useCallback(
    async (enable: boolean) => {
      if (!enable) {
        setNotificationsEnabled(false);
        return;
      }
      if (typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'default') {
        await requestPermission();
      } else {
        setNotificationsEnabled(true);
      }
    },
    [requestPermission]
  );

  const hydrateNotificationsEnabled = useCallback((enabled: boolean) => {
    setNotificationsEnabled(Boolean(enabled));
  }, []);

  const markAllRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const clearNotifications = useCallback(() => {
    setNotifications([]);
  }, []);

  const toggleReminder = useCallback(
    (channel: LiveTvChannel, program: LiveTvProgram) => {
      const id = `${channel.id}_${program.startMs}`;
      setReminders((prev) => {
        const exists = prev.some((r) => r.id === id);
        if (exists) {
          return prev.filter((r) => r.id !== id);
        }
        return [
          ...prev,
          {
            id,
            channelId: channel.id,
            channelName: channel.name,
            programTitle: program.title,
            startMs: program.startMs,
            notified: false,
          },
        ];
      });
    },
    []
  );

  // Check Live TV program reminders every 15 seconds
  useEffect(() => {
    if (reminders.length === 0) return;
    const checkReminders = () => {
      const now = Date.now();
      const due = reminders.filter(
        (r) => !r.notified && r.startMs - now <= 60_000 && r.startMs - now > -600_000
      );
      if (due.length === 0) return;

      for (const r of due) {
        addNotification({
          title: `Live TV Starting: ${r.programTitle}`,
          body: `Tune to ${r.channelName} in Live TV`,
          kind: 'livetv',
          targetPillar: 'livetv',
        });
      }

      const dueIds = new Set(due.map((r) => r.id));
      setReminders((prev) =>
        prev
          .filter((r) => now - r.startMs < 3600_000)
          .map((r) => (dueIds.has(r.id) ? { ...r, notified: true } : r))
      );
    };

    checkReminders();
    const timer = window.setInterval(checkReminders, 15_000);
    return () => window.clearInterval(timer);
  }, [reminders, addNotification]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  return {
    notifications,
    unreadCount,
    reminders,
    notificationsEnabled,
    permissionState,
    requestPermission,
    toggleNotifications,
    hydrateNotificationsEnabled,
    addNotification,
    markAllRead,
    clearNotifications,
    toggleReminder,
  };
}
