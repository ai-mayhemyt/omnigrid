import { useCallback, useEffect, useState } from 'react';
import { MediaItem, OfflineCachedItem } from '../types/omnigrid';

const CACHE_NAME = 'omnigrid-offline-media-v1';
const INDEX_STORAGE_KEY = 'omnigrid_offline_media_index_v1';

export function useOfflineMedia() {
  const [cachedItems, setCachedItems] = useState<Record<string, OfflineCachedItem>>(() => {
    try {
      const raw = localStorage.getItem(INDEX_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Record<string, OfflineCachedItem>) : {};
    } catch {
      return {};
    }
  });
  const [downloadingIds, setDownloadingIds] = useState<Record<string, boolean>>({});
  const [offlineError, setOfflineError] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(INDEX_STORAGE_KEY, JSON.stringify(cachedItems));
    } catch {
      // Ignore storage errors
    }
  }, [cachedItems]);

  const pinMediaOffline = useCallback(async (item: MediaItem) => {
    if (typeof caches === 'undefined' || item.isLocal) return;
    setOfflineError(null);
    setDownloadingIds((prev) => ({ ...prev, [item.id]: true }));
    try {
      const cache = await caches.open(CACHE_NAME);
      const res = await fetch(item.streamUrl);
      if (!res.ok) {
        throw new Error(`Unable to download media for offline playback (${res.status})`);
      }
      const blob = await res.clone().blob();
      await cache.put(item.streamUrl, res);
      if (item.artworkUrl) {
        fetch(item.artworkUrl)
          .then((artRes) => {
            if (artRes.ok) cache.put(item.artworkUrl!, artRes).catch(() => {});
          })
          .catch(() => {});
      }
      setCachedItems((prev) => ({
        ...prev,
        [item.id]: {
          id: item.id,
          title: item.title,
          kind: item.kind,
          streamUrl: item.streamUrl,
          artworkUrl: item.artworkUrl,
          sizeBytes: blob.size || item.sizeBytes,
          cachedAt: Date.now(),
        },
      }));
    } catch (err) {
      setOfflineError(err instanceof Error ? err.message : 'Offline cache failed.');
    } finally {
      setDownloadingIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  }, []);

  const unpinMediaOffline = useCallback(async (itemId: string) => {
    const entry = cachedItems[itemId];
    if (typeof caches !== 'undefined' && entry) {
      try {
        const cache = await caches.open(CACHE_NAME);
        await cache.delete(entry.streamUrl);
        if (entry.artworkUrl) await cache.delete(entry.artworkUrl);
      } catch {
        // Ignore
      }
    }
    setCachedItems((prev) => {
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  }, [cachedItems]);

  const clearAllOfflineMedia = useCallback(async () => {
    if (typeof caches !== 'undefined') {
      await caches.delete(CACHE_NAME).catch(() => {});
    }
    setCachedItems({});
  }, []);

  const totalCachedBytes = Object.values(cachedItems).reduce(
    (sum, entry) => sum + (entry.sizeBytes || 0),
    0
  );

  return {
    cachedItems,
    downloadingIds,
    offlineError,
    totalCachedBytes,
    isOfflinePinned: (id: string) => Boolean(cachedItems[id]),
    pinMediaOffline,
    unpinMediaOffline,
    clearAllOfflineMedia,
  };
}
