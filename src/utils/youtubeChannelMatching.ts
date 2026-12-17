import type { MediaItem, YouTubeChannel } from '../types/omnigrid';

export function normalizeChannelToken(val: string): string {
  return String(val || '')
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/[^a-z0-9]/g, '');
}

export function extractYouTubeChannelIdFromText(val: string): string | null {
  const m = String(val || '').match(/\b(UC[A-Za-z0-9_-]{20,24})\b/);
  return m?.[1] || null;
}

/**
 * Matches a local subfolder name to a saved YouTube channel STRICTLY so channels with
 * similar names (e.g. "Gaming" vs "Gaming Central", "Linus" vs "Linus Tech Tips")
 * are never accidentally merged by loose substring inclusion.
 */
export function matchFolderToChannel(
  folderName: string,
  channels: YouTubeChannel[]
): YouTubeChannel | undefined {
  const raw = String(folderName || '').trim();
  if (!raw) return undefined;

  const embeddedId = extractYouTubeChannelIdFromText(raw);
  if (embeddedId) {
    const byId = channels.find((ch) => ch.channelId === embeddedId);
    if (byId) return byId;
  }

  // Strip optional trailing "[UC...]" tag before comparing title/handle
  const stripped = raw.replace(/\[UC[A-Za-z0-9_-]{18,26}\]/g, '').trim();
  const cleanFolder = normalizeChannelToken(stripped);
  if (!cleanFolder) return undefined;

  return channels.find((ch) => {
    const cleanTitle = normalizeChannelToken(ch.title);
    const cleanHandle = normalizeChannelToken(ch.handle);
    return cleanTitle === cleanFolder || cleanHandle === cleanFolder;
  });
}

export interface ChannelDisambiguationMatch {
  channel: YouTubeChannel;
  score: number;
  matchReason: 'exact-id' | 'exact-handle' | 'exact-title' | 'similar-name';
}

export function rankChannelsForQuery(
  query: string,
  channels: YouTubeChannel[]
): ChannelDisambiguationMatch[] {
  const trimmed = String(query || '').trim();
  const qLower = trimmed.toLowerCase();
  const qNorm = normalizeChannelToken(trimmed);
  const qId = extractYouTubeChannelIdFromText(trimmed);

  const scored: ChannelDisambiguationMatch[] = [];
  for (const ch of channels) {
    const cTitle = normalizeChannelToken(ch.title);
    const cHandle = normalizeChannelToken(ch.handle);

    if (qId && ch.channelId === qId) {
      scored.push({ channel: ch, score: 100, matchReason: 'exact-id' });
      continue;
    }
    if (trimmed.startsWith('@') && qNorm && cHandle === qNorm) {
      scored.push({ channel: ch, score: 96, matchReason: 'exact-handle' });
      continue;
    }
    if (qNorm && cTitle === qNorm) {
      scored.push({ channel: ch, score: 92, matchReason: 'exact-title' });
      continue;
    }
    if (qNorm && cHandle === qNorm) {
      scored.push({ channel: ch, score: 90, matchReason: 'exact-handle' });
      continue;
    }
    if (!qLower) {
      scored.push({ channel: ch, score: 10, matchReason: 'similar-name' });
      continue;
    }
    if (
      ch.title.toLowerCase().includes(qLower) ||
      ch.handle.toLowerCase().includes(qLower) ||
      ch.channelId.toLowerCase().includes(qLower) ||
      (qNorm.length >= 2 && (cTitle.includes(qNorm) || qNorm.includes(cTitle)))
    ) {
      scored.push({ channel: ch, score: 60, matchReason: 'similar-name' });
    }
  }

  return scored.sort((a, b) => b.score - a.score || a.channel.title.localeCompare(b.channel.title));
}

export function findSimilarChannelNameGroups(channels: YouTubeChannel[]): Set<string> {
  const duplicateNames = new Set<string>();
  const normCounts = new Map<string, number>();

  for (const ch of channels) {
    const tokens = ch.title
      .toLowerCase()
      .split(/\s+/)
      .map((t) => t.replace(/[^a-z0-9]/g, ''))
      .filter((t) => t.length >= 3);
    const primary = normalizeChannelToken(ch.title);
    normCounts.set(primary, (normCounts.get(primary) || 0) + 1);
    for (const other of channels) {
      if (other.channelId === ch.channelId) continue;
      const otherPrimary = normalizeChannelToken(other.title);
      if (
        otherPrimary === primary ||
        (primary.length >= 4 &&
          otherPrimary.length >= 4 &&
          (otherPrimary.includes(primary) || primary.includes(otherPrimary))) ||
        tokens.some((tok) => other.title.toLowerCase().includes(tok) && tok.length >= 4)
      ) {
        duplicateNames.add(ch.channelId);
        duplicateNames.add(other.channelId);
      }
    }
  }
  return duplicateNames;
}

export function resolveVideoChannel(
  item: Pick<MediaItem, 'id'>,
  options: {
    channelById: Map<string, YouTubeChannel>;
    folderChannelByVideoId: Map<string, YouTubeChannel>;
    videoChannelOverrides: Record<string, string>;
  }
): YouTubeChannel | null {
  const overrideId = options.videoChannelOverrides[item.id];
  if (overrideId === '__unlinked__') return null;
  if (overrideId) {
    return options.channelById.get(overrideId) || null;
  }
  return options.folderChannelByVideoId.get(item.id) || null;
}
