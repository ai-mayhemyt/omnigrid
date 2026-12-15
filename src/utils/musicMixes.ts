import { MediaItem, MusicReleaseType, MusicSmartRule } from '../types/omnigrid';

export interface AutoMixCollection {
  id: string;
  kind: 'decade' | 'genre' | 'mood';
  title: string;
  subtitle: string;
  tracks: MediaItem[];
  totalDurationSec: number;
  artworkUrl?: string;
  accentColor: string;
}

function parseNumericYear(raw?: string | number): number | null {
  if (raw === undefined || raw === null) return null;
  const match = String(raw).match(/\b(19\d{2}|20\d{2})\b/);
  if (!match) return null;
  const yr = Number(match[1]);
  return Number.isFinite(yr) && yr >= 1920 && yr <= 2039 ? yr : null;
}

function sumDurationSec(tracks: MediaItem[]): number {
  return tracks.reduce((sum, t) => sum + (Number(t.durationSec) || 0), 0);
}

function pickArtwork(tracks: MediaItem[]): string | undefined {
  return tracks.find((t) => Boolean(t.artworkUrl))?.artworkUrl;
}

export function evaluateMusicSmartRule(
  tracks: MediaItem[],
  rule: MusicSmartRule,
  favoriteIds: string[] = []
): MediaItem[] {
  const favSet = new Set(favoriteIds);
  const targetGenres = new Set((rule.genres || []).map((g) => g.trim().toLowerCase()).filter(Boolean));
  const targetDecades = new Set(rule.decades || []);
  const targetTypes = new Set(rule.releaseTypes || []);

  const filtered = tracks.filter((t) => {
    if (rule.favoritesOnly && !favSet.has(t.id)) return false;

    if (targetGenres.size > 0) {
      const trackGenres = (t.genres || []).map((g) => g.trim().toLowerCase());
      const matchesGenre = trackGenres.some((tg) => {
        if (targetGenres.has(tg)) return true;
        for (const want of targetGenres) {
          if (tg.includes(want) || want.includes(tg)) return true;
        }
        return false;
      });
      if (!matchesGenre) return false;
    }

    const yr = parseNumericYear(t.year);
    if (targetDecades.size > 0) {
      if (!yr) return false;
      const decade = Math.floor(yr / 10) * 10;
      if (!targetDecades.has(decade)) return false;
    }
    if (rule.yearFrom !== undefined && rule.yearFrom > 0) {
      if (!yr || yr < rule.yearFrom) return false;
    }
    if (rule.yearTo !== undefined && rule.yearTo > 0) {
      if (!yr || yr > rule.yearTo) return false;
    }

    if (targetTypes.size > 0) {
      const rt: MusicReleaseType = t.releaseType || 'album';
      if (!targetTypes.has(rt)) return false;
    }

    const dur = Number(t.durationSec) || 0;
    if (rule.minDurationSec !== undefined && rule.minDurationSec > 0 && dur > 0 && dur < rule.minDurationSec) {
      return false;
    }
    if (rule.maxDurationSec !== undefined && rule.maxDurationSec > 0 && dur > 0 && dur > rule.maxDurationSec) {
      return false;
    }

    return true;
  });

  const sorted = [...filtered];
  if (rule.sortBy === 'recent') {
    sorted.sort((a, b) => Date.parse(b.modifiedAt || '') - Date.parse(a.modifiedAt || ''));
  } else if (rule.sortBy === 'year') {
    sorted.sort((a, b) => (parseNumericYear(b.year) || 0) - (parseNumericYear(a.year) || 0));
  } else if (rule.sortBy === 'title') {
    sorted.sort((a, b) => (a.title || '').localeCompare(b.title || '', undefined, { numeric: true }));
  } else if (rule.sortBy === 'random') {
    // Stable pseudo-shuffle based on id hash
    sorted.sort((a, b) => {
      const ha = a.id.split('').reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) % 997, 7);
      const hb = b.id.split('').reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) % 997, 7);
      return ha - hb;
    });
  }

  const limit = rule.limit && rule.limit > 0 ? rule.limit : 150;
  return sorted.slice(0, limit);
}

const MOOD_PROFILES: Array<{
  id: string;
  title: string;
  subtitle: string;
  accentColor: string;
  keywords: RegExp;
}> = [
  {
    id: 'mix:mood:chill',
    title: 'Late Night & Chill',
    subtitle: 'Ambient, R&B, lo-fi, downtempo & mellow cuts',
    accentColor: '#6366F1',
    keywords: /\b(ambient|chill|lo-fi|lofi|jazz|soul|r&b|rnb|downtempo|sleep|night|dream|soft|slow|ballad|blues|smooth)\b/i,
  },
  {
    id: 'mix:mood:energy',
    title: 'High Energy & Drive',
    subtitle: 'Upbeat rock, hip-hop, electronic & dance hits',
    accentColor: '#F59E0B',
    keywords: /\b(rock|metal|punk|electronic|edm|dance|house|techno|hip[\s-]?hop|rap|trap|pop|funk|disco|power|run|drive|workout|party)\b/i,
  },
  {
    id: 'mix:mood:acoustic',
    title: 'Acoustic & Unplugged',
    subtitle: 'Folk, indie, acoustic sessions & instrumental tracks',
    accentColor: '#10B981',
    keywords: /\b(acoustic|folk|indie|unplugged|piano|classical|orchestra|country|singer|songwriter|live|instrumental|guitar)\b/i,
  },
];

export function buildAutoMusicMixes(
  tracks: MediaItem[],
  favoriteIds: string[] = []
): AutoMixCollection[] {
  if (tracks.length === 0) return [];

  const mixes: AutoMixCollection[] = [];
  const minThreshold = tracks.length < 15 ? 1 : 3;

  // 1. Mood Mixes
  for (const profile of MOOD_PROFILES) {
    const matched = tracks.filter((t) => {
      const hay = `${(t.genres || []).join(' ')} ${t.title || ''} ${t.album || ''} ${t.artist || ''}`;
      return profile.keywords.test(hay);
    });
    if (matched.length >= Math.min(2, minThreshold)) {
      const slice = matched.slice(0, 50);
      mixes.push({
        id: profile.id,
        kind: 'mood',
        title: profile.title,
        subtitle: profile.subtitle,
        tracks: slice,
        totalDurationSec: sumDurationSec(slice),
        artworkUrl: pickArtwork(slice),
        accentColor: profile.accentColor,
      });
    }
  }

  // Favorites Mix if user has >= 2 favorites
  if (favoriteIds.length >= 2) {
    const favSet = new Set(favoriteIds);
    const favTracks = tracks.filter((t) => favSet.has(t.id));
    if (favTracks.length >= 2) {
      mixes.push({
        id: 'mix:mood:favorites',
        kind: 'mood',
        title: 'Favorites Radio Mix',
        subtitle: 'Your loved tracks ready for continuous play',
        tracks: favTracks.slice(0, 60),
        totalDurationSec: sumDurationSec(favTracks.slice(0, 60)),
        artworkUrl: pickArtwork(favTracks),
        accentColor: '#EC4899',
      });
    }
  }

  // 2. Decade Mixes
  const decadeBuckets = new Map<number, MediaItem[]>();
  for (const t of tracks) {
    const yr = parseNumericYear(t.year);
    if (!yr) continue;
    const dec = Math.floor(yr / 10) * 10;
    const arr = decadeBuckets.get(dec) || [];
    arr.push(t);
    decadeBuckets.set(dec, arr);
  }
  const sortedDecades = Array.from(decadeBuckets.entries())
    .filter(([, list]) => list.length >= minThreshold)
    .sort((a, b) => b[0] - a[0])
    .slice(0, 6);

  for (const [decade, list] of sortedDecades) {
    const slice = list.slice(0, 60);
    mixes.push({
      id: `mix:decade:${decade}`,
      kind: 'decade',
      title: `${decade}s Mix`,
      subtitle: `${list.length} tracks from ${decade}–${decade + 9}`,
      tracks: slice,
      totalDurationSec: sumDurationSec(slice),
      artworkUrl: pickArtwork(slice),
      accentColor: '#06B6D4',
    });
  }

  // 3. Genre Mixes
  const genreBuckets = new Map<string, { displayName: string; tracks: MediaItem[] }>();
  for (const t of tracks) {
    for (const rawGenre of t.genres || []) {
      const clean = rawGenre.trim();
      if (!clean || clean.toLowerCase() === 'music' || clean.toLowerCase() === 'unknown') continue;
      const key = clean.toLowerCase();
      const existing = genreBuckets.get(key) || { displayName: clean, tracks: [] };
      if (!existing.tracks.some((x) => x.id === t.id)) {
        existing.tracks.push(t);
      }
      genreBuckets.set(key, existing);
    }
  }

  const topGenres = Array.from(genreBuckets.values())
    .filter((g) => g.tracks.length >= minThreshold)
    .sort((a, b) => b.tracks.length - a.tracks.length)
    .slice(0, 6);

  for (const g of topGenres) {
    const slice = g.tracks.slice(0, 60);
    mixes.push({
      id: `mix:genre:${g.displayName.toLowerCase()}`,
      kind: 'genre',
      title: `${g.displayName} Mix`,
      subtitle: `${g.tracks.length} tracks in ${g.displayName}`,
      tracks: slice,
      totalDurationSec: sumDurationSec(slice),
      artworkUrl: pickArtwork(slice),
      accentColor: '#3B82F6',
    });
  }

  return mixes;
}
