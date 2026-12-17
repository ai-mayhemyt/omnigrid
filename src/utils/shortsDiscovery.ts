import type { DiscoveredShortItem, ShortsCreatorFeed, YouTubeChannel } from '../types/omnigrid';

export type DiscoverPlatformId = 'youtube' | 'tiktok' | 'instagram' | 'reddit';

export interface DiscoverTopicPreset {
  id: string;
  label: string;
  query: string;
  redditSubs: string[];
}

export const DISCOVER_TOPIC_PRESETS: DiscoverTopicPreset[] = [
  {
    id: 'tv-clips',
    label: 'TV Show Clips',
    query: 'tv show clips',
    redditSubs: ['television', 'TVDetails', 'sitcoms'],
  },
  {
    id: 'movie-scenes',
    label: 'Movie Scenes',
    query: 'movie scenes',
    redditSubs: ['MovieDetails', 'movies', 'cinema'],
  },
  {
    id: 'comedy-clips',
    label: 'Comedy Clips',
    query: 'comedy clips',
    redditSubs: ['ContagiousLaughter', 'FunnyVideos', 'Unexpected'],
  },
  {
    id: 'anime-clips',
    label: 'Anime Clips',
    query: 'anime clips',
    redditSubs: ['anime', 'animegifs'],
  },
  {
    id: 'podcast-moments',
    label: 'Podcast Moments',
    query: 'podcast clips',
    redditSubs: ['podcasts', 'videos'],
  },
  {
    id: 'sports-highlights',
    label: 'Sports Highlights',
    query: 'sports highlights',
    redditSubs: ['sports', 'highlightheaven'],
  },
];

export const DISCOVER_DEFAULT_TOPICS = ['TV Show Clips', 'Movie Scenes'];

export const DISCOVER_DEFAULT_PLATFORMS: DiscoverPlatformId[] = [
  'youtube',
  'tiktok',
  'instagram',
  'reddit',
];

export function normalizeCreatorIdentifier(val?: string | null): string {
  if (!val) return '';
  return String(val)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?[^/]+\//i, '')
    .replace(/^@/, '')
    .replace(/[^a-z0-9]/g, '');
}

export function isCreatorInSubscribedList(
  candidate: {
    channelId?: string | null;
    handle?: string | null;
    name?: string | null;
  },
  subscribedChannels: Pick<YouTubeChannel, 'channelId' | 'handle' | 'title' | 'isFollowing'>[],
  creatorFeeds: Pick<ShortsCreatorFeed, 'channelId' | 'handle' | 'title'>[]
): boolean {
  const candChannelId = String(candidate.channelId || '').trim();
  const candHandleKey = normalizeCreatorIdentifier(candidate.handle);
  const candNameKey = normalizeCreatorIdentifier(candidate.name);

  for (const ch of subscribedChannels) {
    if (ch.isFollowing === false) continue;
    if (candChannelId && ch.channelId && ch.channelId === candChannelId) return true;
    const chHandle = normalizeCreatorIdentifier(ch.handle);
    const chTitle = normalizeCreatorIdentifier(ch.title);
    if (candHandleKey && chHandle && candHandleKey === chHandle) return true;
    if (candNameKey && chTitle && candNameKey === chTitle) return true;
  }

  for (const feed of creatorFeeds) {
    if (candChannelId && feed.channelId && feed.channelId === candChannelId) return true;
    const fHandle = normalizeCreatorIdentifier(feed.handle);
    const fTitle = normalizeCreatorIdentifier(feed.title);
    if (candHandleKey && fHandle && candHandleKey === fHandle) return true;
    if (candNameKey && fTitle && candNameKey === fTitle) return true;
  }

  return false;
}

export function filterDiscoveredShorts(
  items: DiscoveredShortItem[],
  options: {
    subscribedChannels: Pick<YouTubeChannel, 'channelId' | 'handle' | 'title' | 'isFollowing'>[];
    creatorFeeds: Pick<ShortsCreatorFeed, 'channelId' | 'handle' | 'title'>[];
    dismissedIds?: string[];
    blockedCreatorKeys?: string[];
    allowedPlatforms?: string[];
    excludeSubscribed?: boolean;
  }
): DiscoveredShortItem[] {
  const dismissedSet = new Set(options.dismissedIds || []);
  const blockedSet = new Set((options.blockedCreatorKeys || []).map((k) => normalizeCreatorIdentifier(k)));
  const platformSet =
    options.allowedPlatforms && options.allowedPlatforms.length > 0
      ? new Set(options.allowedPlatforms.map((p) => p.toLowerCase()))
      : null;
  const excludeSubscribed = options.excludeSubscribed !== false;
  const seenKeys = new Set<string>();

  const out: DiscoveredShortItem[] = [];
  for (const item of items) {
    const uid = `online_${item.videoId || item.url}`;
    if (dismissedSet.has(item.videoId) || dismissedSet.has(uid)) continue;
    const plat = String(item.platform || '').toLowerCase();
    if (platformSet && !platformSet.has(plat)) continue;

    const creatorHandleKey = normalizeCreatorIdentifier(item.creatorHandle || item.creatorName);
    const creatorNameKey = normalizeCreatorIdentifier(item.creatorName || item.creatorHandle);
    if (
      (creatorHandleKey && blockedSet.has(creatorHandleKey)) ||
      (creatorNameKey && blockedSet.has(creatorNameKey))
    ) {
      continue;
    }

    if (
      excludeSubscribed &&
      isCreatorInSubscribedList(
        {
          channelId: item.creatorChannelId,
          handle: item.creatorHandle,
          name: item.creatorName,
        },
        options.subscribedChannels,
        options.creatorFeeds
      )
    ) {
      continue;
    }

    const dedupeKey = `${plat}:${item.videoId || item.url}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);
    out.push(item);
  }
  return out;
}

export function resolveRedditSubredditsForTopic(topic: string): string[] {
  const lower = topic.trim().toLowerCase();
  const preset = DISCOVER_TOPIC_PRESETS.find(
    (p) => p.label.toLowerCase() === lower || p.query.toLowerCase() === lower || p.id === lower
  );
  if (preset) return preset.redditSubs;

  if (/\b(tv|show|series|sitcom|episode|netflix|hbo|breaking bad|office|seinfeld)\b/.test(lower)) {
    return ['television', 'TVDetails', 'sitcoms'];
  }
  if (/\b(movie|film|cinema|scene|trailer|marvel|dc)\b/.test(lower)) {
    return ['MovieDetails', 'movies'];
  }
  if (/\b(comedy|funny|laugh|standup|sketch|prank)\b/.test(lower)) {
    return ['ContagiousLaughter', 'Unexpected'];
  }
  if (/\b(anime|manga|otaku)\b/.test(lower)) {
    return ['anime'];
  }
  return [];
}

export interface ParsedSocialQuery {
  kind: 'profile' | 'hashtag' | 'search' | 'video';
  cleanValue: string;
}

export function parseTikTokSourceQuery(rawQuery: string): ParsedSocialQuery {
  const raw = rawQuery.trim();
  const lower = raw.toLowerCase();

  const videoMatch = raw.match(/\/video\/(\d{8,24})/);
  if (videoMatch) {
    return { kind: 'video', cleanValue: raw };
  }

  const tagUrlMatch = raw.match(/tiktok\.com\/tag\/([^/?#]+)/i);
  if (tagUrlMatch?.[1]) {
    return { kind: 'hashtag', cleanValue: decodeURIComponent(tagUrlMatch[1]).replace(/^#/, '') };
  }

  const userUrlMatch = raw.match(/tiktok\.com\/@([A-Za-z0-9_.-]+)/i);
  if (userUrlMatch?.[1]) {
    return { kind: 'profile', cleanValue: userUrlMatch[1] };
  }

  if (raw.startsWith('#')) {
    return { kind: 'hashtag', cleanValue: raw.slice(1).trim() };
  }

  if (raw.startsWith('@') || (!raw.includes(' ') && !lower.includes('http'))) {
    return { kind: 'profile', cleanValue: raw.replace(/^@/, '') };
  }

  return { kind: 'search', cleanValue: raw };
}

export function parseInstagramSourceQuery(rawQuery: string): ParsedSocialQuery {
  const raw = rawQuery.trim();
  const lower = raw.toLowerCase();

  const reelMatch = raw.match(/instagram\.com\/(?:reel|reels|p)\/([A-Za-z0-9_-]+)/i);
  if (reelMatch?.[1]) {
    return { kind: 'video', cleanValue: reelMatch[1] };
  }

  const tagUrlMatch = raw.match(/instagram\.com\/explore\/tags\/([^/?#]+)/i);
  if (tagUrlMatch?.[1]) {
    return { kind: 'hashtag', cleanValue: decodeURIComponent(tagUrlMatch[1]).replace(/^#/, '') };
  }

  if (raw.startsWith('#')) {
    return { kind: 'hashtag', cleanValue: raw.slice(1).trim().replace(/\s+/g, '') };
  }

  const userUrlMatch = raw.match(/instagram\.com\/([A-Za-z0-9_.-]+)/i);
  if (
    userUrlMatch?.[1] &&
    !['reel', 'reels', 'p', 'explore', 'stories'].includes(userUrlMatch[1].toLowerCase())
  ) {
    return { kind: 'profile', cleanValue: userUrlMatch[1] };
  }

  if (raw.startsWith('@') || (!raw.includes(' ') && !lower.includes('http'))) {
    return { kind: 'profile', cleanValue: raw.replace(/^@/, '') };
  }

  return { kind: 'hashtag', cleanValue: raw.replace(/\s+/g, '').toLowerCase() };
}
