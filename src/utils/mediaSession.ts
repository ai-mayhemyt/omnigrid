export interface MediaSessionMeta {
  title: string;
  artist: string;
  album: string;
  artworkUrl?: string;
}

export interface MediaSessionHandlers {
  onPlay?: () => void;
  onPause?: () => void;
  onNextTrack?: () => void;
  onPreviousTrack?: () => void;
  onSeekTo?: (time: number) => void;
  onSeekForward?: (offset?: number) => void;
  onSeekBackward?: (offset?: number) => void;
}

export function updateMediaSessionMetadata(meta: MediaSessionMeta) {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

  const artwork: MediaImage[] = [];
  if (meta.artworkUrl) {
    const resolved = meta.artworkUrl.startsWith('/')
      ? `${window.location.origin}${meta.artworkUrl}`
      : meta.artworkUrl;

    artwork.push(
      { src: resolved, sizes: '256x256', type: 'image/jpeg' },
      { src: resolved, sizes: '512x512', type: 'image/jpeg' },
      { src: resolved, sizes: '600x600', type: 'image/jpeg' }
    );
  }

  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: meta.title || 'OmniGrid',
      artist: meta.artist || 'OmniGrid Media',
      album: meta.album || 'OmniGrid 3.0',
      artwork,
    });
  } catch {
    // Some browsers reject invalid artwork URLs silently
  }
}

export function updateMediaSessionPlaybackState(state: 'playing' | 'paused' | 'none') {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.playbackState = state;
  } catch {
    // Ignore unsupported browsers
  }
}

export function updateMediaSessionPosition(duration: number, position: number, playbackRate = 1) {
  if (
    typeof navigator === 'undefined' ||
    !('mediaSession' in navigator) ||
    typeof navigator.mediaSession.setPositionState !== 'function'
  ) {
    return;
  }
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(position)) return;
  try {
    navigator.mediaSession.setPositionState({
      duration,
      position: Math.min(Math.max(0, position), duration),
      playbackRate,
    });
  } catch {
    // Ignore invalid position states during live streams
  }
}

export function bindMediaSessionHandlers(handlers: MediaSessionHandlers) {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

  const trySet = (action: MediaSessionAction, fn: MediaSessionActionHandler | null) => {
    try {
      navigator.mediaSession.setActionHandler(action, fn);
    } catch {
      // Action not supported
    }
  };

  trySet('play', handlers.onPlay ? () => handlers.onPlay?.() : null);
  trySet('pause', handlers.onPause ? () => handlers.onPause?.() : null);
  trySet('nexttrack', handlers.onNextTrack ? () => handlers.onNextTrack?.() : null);
  trySet('previoustrack', handlers.onPreviousTrack ? () => handlers.onPreviousTrack?.() : null);
  trySet(
    'seekto',
    handlers.onSeekTo
      ? (details) => {
          if (typeof details.seekTime === 'number') handlers.onSeekTo?.(details.seekTime);
        }
      : null
  );
  trySet(
    'seekforward',
    handlers.onSeekForward
      ? (details) => handlers.onSeekForward?.(details.seekOffset || 15)
      : null
  );
  trySet(
    'seekbackward',
    handlers.onSeekBackward
      ? (details) => handlers.onSeekBackward?.(details.seekOffset || 15)
      : null
  );
}
