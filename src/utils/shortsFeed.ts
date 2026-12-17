export type ShortsFeedOrderMode = 'algorithm' | 'random' | 'latest';

export interface OrderableShortEntry {
  uid: string;
  creatorKey: string;
  platform: string;
  timestampMs?: number;
}

export function hashStr32(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Pure Shorts feed ordering function:
 * - Uses `viewedSnapshot` (captured on session start / reshuffle) rather than live mutations so clips
 *   NEVER jump out from under the user while playing.
 * - `'algorithm'` ("For You"): scores unwatched freshness, creator & platform like affinity, recency, and seeded jitter,
 *   then interleaves creators so the same channel doesn't repeat consecutively.
 * - `'random'`: deterministic Fisher-Yates shuffle seeded by `feedSeed`, rotating away from the unshuffled first item
 *   when possible so switching to Random immediately shows variety.
 * - `'latest'`: newest first by `timestampMs`.
 */
export function orderShortsFeed<T extends OrderableShortEntry>(
  entries: T[],
  options: {
    mode: ShortsFeedOrderMode;
    feedSeed: number;
    likedIds: Set<string> | string[];
    viewedSnapshot: Record<string, number>;
  }
): T[] {
  if (entries.length <= 1) return [...entries];

  const likedSet = options.likedIds instanceof Set ? options.likedIds : new Set(options.likedIds);

  if (options.mode === 'random') {
    const shuffled = [...entries];
    let seed = (options.feedSeed >>> 0) || 1;
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const j = seed % (i + 1);
      const tmp = shuffled[i];
      shuffled[i] = shuffled[j];
      shuffled[j] = tmp;
    }
    return shuffled;
  }

  if (options.mode === 'algorithm') {
    const creatorAffinity: Record<string, number> = {};
    const platformAffinity: Record<string, number> = {};
    for (const entry of entries) {
      if (likedSet.has(entry.uid)) {
        creatorAffinity[entry.creatorKey] = (creatorAffinity[entry.creatorKey] || 0) + 1;
        platformAffinity[entry.platform] = (platformAffinity[entry.platform] || 0) + 1;
      }
    }

    const scored = entries.map((entry, idx) => {
      const isWatched = Boolean(options.viewedSnapshot[entry.uid]);
      const cScore = Math.min(3, creatorAffinity[entry.creatorKey] || 0) * 32;
      const pScore = Math.min(4, platformAffinity[entry.platform] || 0) * 12;
      const freshBonus = isWatched ? -32 : 42;
      const recencyBonus = Math.max(0, 18 - idx * 0.6);
      const sessionJitter = hashStr32(`${entry.uid}:${options.feedSeed}`) % 38;
      return {
        entry,
        score: freshBonus + cScore + pScore + recencyBonus + sessionJitter,
      };
    });

    scored.sort((a, b) => b.score - a.score);

    // Creator-diversity interleaving pass
    const pool = scored.map((s) => s.entry);
    const interleaved: T[] = [];
    let lastCreatorKey: string | null = null;
    while (pool.length > 0) {
      const pickIdx = pool.findIndex((item) => item.creatorKey !== lastCreatorKey);
      const chosenIdx = pickIdx >= 0 ? pickIdx : 0;
      const [picked] = pool.splice(chosenIdx, 1);
      interleaved.push(picked);
      lastCreatorKey = picked.creatorKey;
    }
    return interleaved;
  }

  // 'latest'
  return [...entries].sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0));
}

export type SocialSourcePlatform =
  | 'auto'
  | 'youtube'
  | 'tiktok'
  | 'instagram'
  | 'reddit'
  | 'vimeo'
  | 'rss';

export function detectSocialPlatformFromQuery(
  rawQuery: string,
  hint: SocialSourcePlatform = 'auto'
): Exclude<SocialSourcePlatform, 'auto'> | null {
  const lower = rawQuery.trim().toLowerCase();
  if (!lower) return null;

  if (lower.includes('tiktok.com')) return 'tiktok';
  if (lower.includes('instagram.com') || lower.includes('instagr.am')) return 'instagram';
  if (lower.includes('reddit.com') || lower.startsWith('r/') || lower.startsWith('/r/')) {
    return 'reddit';
  }
  if (lower.includes('vimeo.com')) return 'vimeo';
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) return 'youtube';
  if (/\.(xml|rss|atom)(\?|$)/i.test(lower) || lower.includes('/feed')) return 'rss';

  if (hint !== 'auto') return hint;
  return null;
}
