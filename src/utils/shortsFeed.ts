export type ShortsFeedOrderMode = 'algorithm' | 'random' | 'latest';

export interface OrderableShortEntry {
  uid: string;
  creatorKey: string;
  platform: string;
  timestampMs?: number;
  isDiscovered?: boolean;
  kind?: 'local' | 'online';
}

export function hashStr32(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function nextSeededInt(seedRef: { s: number }, maxExclusive: number): number {
  seedRef.s = (Math.imul(seedRef.s, 1664525) + 1013904223) >>> 0;
  return maxExclusive > 0 ? seedRef.s % maxExclusive : 0;
}

function shuffleSeeded<T>(arr: T[], seedRef: { s: number }): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = nextSeededInt(seedRef, i + 1);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

/**
 * Randomly shuffles a pool while preventing any single subscribed channel with dozens of videos
 * from stacking multiple clips in a row or drowning out smaller creators.
 */
function creatorInterleavedRandom<T extends OrderableShortEntry>(
  list: T[],
  seedRef: { s: number }
): T[] {
  if (list.length <= 1) return [...list];
  const byCreator = new Map<string, T[]>();
  for (const item of list) {
    const k = item.creatorKey || item.uid;
    const bucket = byCreator.get(k);
    if (bucket) bucket.push(item);
    else byCreator.set(k, [item]);
  }
  const queues = shuffleSeeded(
    Array.from(byCreator.values()).map((q) => shuffleSeeded(q, seedRef)),
    seedRef
  );

  const out: T[] = [];
  let remaining = queues.filter((q) => q.length > 0);
  while (remaining.length > 0) {
    const passOrder = shuffleSeeded(remaining, seedRef);
    const nextRemaining: T[][] = [];
    for (const q of passOrder) {
      const next = q.shift();
      if (next) out.push(next);
      if (q.length > 0) nextRemaining.push(q);
    }
    remaining = nextRemaining;
  }
  return out;
}

/**
 * Pure Shorts feed ordering function:
 * - Uses `viewedSnapshot` (captured on session start / reshuffle) rather than live mutations so clips
 *   NEVER jump out from under the user while playing.
 * - `'algorithm'` ("For You"): scores unwatched freshness, creator & platform like affinity, recency, and seeded jitter,
 *   then interleaves creators so the same channel doesn't repeat consecutively.
 * - `'random'`: creator-diverse, source-balanced Fisher-Yates shuffle seeded by `feedSeed` so unlisted
 *   discovery clips and local videos aren't drowned out by large added channel playlists.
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
    const seedRef = { s: (options.feedSeed >>> 0) || 1 };
    const hasSourceInfo = entries.some(
      (e) => typeof e.isDiscovered === 'boolean' || e.kind !== undefined
    );
    if (!hasSourceInfo) {
      return creatorInterleavedRandom(entries, seedRef);
    }

    const discoverBucket: T[] = [];
    const localBucket: T[] = [];
    const channelBucket: T[] = [];
    for (const entry of entries) {
      if (entry.isDiscovered) discoverBucket.push(entry);
      else if (entry.kind === 'local') localBucket.push(entry);
      else channelBucket.push(entry);
    }

    const discoverShuffled = creatorInterleavedRandom(discoverBucket, seedRef);
    const localShuffled = creatorInterleavedRandom(localBucket, seedRef);
    const channelShuffled = creatorInterleavedRandom(channelBucket, seedRef);

    // Weighted randomized pool cadence: keep Unlisted Discovery & Local mixed prominently (~65% of slots)
    // alongside subscribed channels so large added channels never monopolize the Shorts feed.
    const out: T[] = [];
    while (
      discoverShuffled.length > 0 ||
      localShuffled.length > 0 ||
      channelShuffled.length > 0
    ) {
      const slotOrder: Array<'discover' | 'local' | 'channel'> = shuffleSeeded(
        ['discover', 'discover', 'discover', 'local', 'channel', 'channel'],
        seedRef
      );
      for (const slot of slotOrder) {
        if (slot === 'discover' && discoverShuffled.length > 0) {
          out.push(discoverShuffled.shift()!);
        } else if (slot === 'local' && localShuffled.length > 0) {
          out.push(localShuffled.shift()!);
        } else if (slot === 'channel' && channelShuffled.length > 0) {
          out.push(channelShuffled.shift()!);
        }
      }
      // Drain remaining items smoothly if only one bucket still has entries
      if (
        discoverShuffled.length === 0 &&
        localShuffled.length === 0 &&
        channelShuffled.length > 0
      ) {
        out.push(...channelShuffled.splice(0, channelShuffled.length));
      } else if (
        channelShuffled.length === 0 &&
        localShuffled.length === 0 &&
        discoverShuffled.length > 0
      ) {
        out.push(...discoverShuffled.splice(0, discoverShuffled.length));
      } else if (
        discoverShuffled.length === 0 &&
        channelShuffled.length === 0 &&
        localShuffled.length > 0
      ) {
        out.push(...localShuffled.splice(0, localShuffled.length));
      }
    }
    return out;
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
