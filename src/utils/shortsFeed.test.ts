import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectSocialPlatformFromQuery,
  orderShortsFeed,
  type OrderableShortEntry,
} from './shortsFeed';

const SAMPLE: OrderableShortEntry[] = [
  { uid: '1', creatorKey: 'alice', platform: 'tiktok', timestampMs: 100 },
  { uid: '2', creatorKey: 'alice', platform: 'tiktok', timestampMs: 200 },
  { uid: '3', creatorKey: 'bob', platform: 'youtube', timestampMs: 300 },
  { uid: '4', creatorKey: 'carol', platform: 'instagram', timestampMs: 400 },
  { uid: '5', creatorKey: 'dave', platform: 'tiktok', timestampMs: 500 },
];

test('orderShortsFeed random mode produces deterministic seeded permutations', () => {
  const r1 = orderShortsFeed(SAMPLE, {
    mode: 'random',
    feedSeed: 424242,
    likedIds: [],
    viewedSnapshot: {},
  });
  const r2 = orderShortsFeed(SAMPLE, {
    mode: 'random',
    feedSeed: 424242,
    likedIds: [],
    viewedSnapshot: {},
  });
  const r3 = orderShortsFeed(SAMPLE, {
    mode: 'random',
    feedSeed: 987654,
    likedIds: [],
    viewedSnapshot: {},
  });

  assert.deepEqual(
    r1.map((i) => i.uid),
    r2.map((i) => i.uid)
  );
  assert.notDeepEqual(
    r1.map((i) => i.uid),
    r3.map((i) => i.uid)
  );
  assert.equal(new Set(r1.map((i) => i.uid)).size, SAMPLE.length);
});

test('orderShortsFeed algorithm boosts unwatched and liked creators while interleaving creators', () => {
  const ordered = orderShortsFeed(SAMPLE, {
    mode: 'algorithm',
    feedSeed: 12345,
    likedIds: ['1', '2'], // alice is liked on tiktok
    viewedSnapshot: { '1': 1000, '3': 1000 }, // 1 & 3 already watched earlier
  });

  // Unwatched clips (2, 4, 5) should stay ahead of watched (1, 3) when comparing same/lower affinity
  const uids = ordered.map((i) => i.uid);
  assert.equal(uids.includes('2'), true);
  assert.ok(uids.indexOf('2') < uids.indexOf('3'));

  // Creator diversity: no consecutive identical creators when distinct creators exist
  assert.notEqual(ordered[0].creatorKey, ordered[1].creatorKey);
});

test('orderShortsFeed latest mode sorts newest first by timestampMs', () => {
  const ordered = orderShortsFeed(SAMPLE, {
    mode: 'latest',
    feedSeed: 1,
    likedIds: [],
    viewedSnapshot: {},
  });
  assert.deepEqual(
    ordered.map((i) => i.uid),
    ['5', '4', '3', '2', '1']
  );
});

test('detectSocialPlatformFromQuery detects TikTok, Instagram, Reddit, Vimeo, YouTube, and explicit hints', () => {
  assert.equal(detectSocialPlatformFromQuery('https://www.tiktok.com/@charlidamelio'), 'tiktok');
  assert.equal(detectSocialPlatformFromQuery('https://instagram.com/nasa/reels/'), 'instagram');
  assert.equal(detectSocialPlatformFromQuery('r/Unexpected'), 'reddit');
  assert.equal(detectSocialPlatformFromQuery('https://vimeo.com/staffpicks'), 'vimeo');
  assert.equal(detectSocialPlatformFromQuery('https://youtube.com/@mkbhd'), 'youtube');
  assert.equal(detectSocialPlatformFromQuery('@khaby.lame', 'tiktok'), 'tiktok');
  assert.equal(detectSocialPlatformFromQuery('@mkbhd', 'auto'), null);
});

test('orderShortsFeed random mode balances discovery clips and diverse creators over large channel libraries', () => {
  const largeChannel = Array.from({ length: 40 }, (_, i) => ({
    uid: `ch_${i}`,
    creatorKey: 'giantchannel',
    platform: 'youtube',
    isDiscovered: false,
    kind: 'online' as const,
  }));
  const discoveryClips = Array.from({ length: 12 }, (_, i) => ({
    uid: `disc_${i}`,
    creatorKey: `creator_${i}`,
    platform: i % 2 === 0 ? 'youtube' : 'reddit',
    isDiscovered: true,
    kind: 'online' as const,
  }));

  const mixed = orderShortsFeed([...largeChannel, ...discoveryClips], {
    mode: 'random',
    feedSeed: 777111,
    likedIds: [],
    viewedSnapshot: {},
  });

  const topTen = mixed.slice(0, 10);
  const discoveryInTopTen = topTen.filter((item) => item.isDiscovered).length;
  const giantChannelInTopTen = topTen.filter((item) => item.creatorKey === 'giantchannel').length;

  assert.ok(discoveryInTopTen >= 5, `expected >= 5 discovery items in top 10, got ${discoveryInTopTen}`);
  assert.ok(giantChannelInTopTen <= 4, `expected giant channel capped in top 10, got ${giantChannelInTopTen}`);
});

