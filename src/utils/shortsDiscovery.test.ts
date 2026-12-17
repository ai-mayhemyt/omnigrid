import test from 'node:test';
import assert from 'node:assert/strict';
import type { DiscoveredShortItem } from '../types/omnigrid';
import {
  filterDiscoveredShorts,
  isCreatorInSubscribedList,
  parseInstagramSourceQuery,
  parseTikTokSourceQuery,
  resolveRedditSubredditsForTopic,
} from './shortsDiscovery';

test('isCreatorInSubscribedList matches channelId, handle, and normalized title', () => {
  const ytChannels = [
    { channelId: 'UCabc123', handle: '@TVClipsDaily', title: 'TV Clips Daily', isFollowing: true },
    { channelId: 'UCunfollowed', handle: '@HiddenChannel', title: 'Hidden Channel', isFollowing: false },
  ];
  const feeds = [{ channelId: undefined, handle: '@scenevault', title: 'Scene Vault' }];

  assert.equal(isCreatorInSubscribedList({ channelId: 'UCabc123' }, ytChannels, feeds), true);
  assert.equal(isCreatorInSubscribedList({ handle: 'tvclipsdaily' }, ytChannels, feeds), true);
  assert.equal(isCreatorInSubscribedList({ name: 'Scene Vault' }, ytChannels, feeds), true);
  assert.equal(isCreatorInSubscribedList({ channelId: 'UCunfollowed' }, ytChannels, feeds), false);
  assert.equal(
    isCreatorInSubscribedList({ channelId: 'UCbrandNew', handle: '@sitcomcentral', name: 'Sitcom Central' }, ytChannels, feeds),
    false
  );
});

test('filterDiscoveredShorts excludes subscribed creators, blocked creators, dismissed items, and enforces platform filter', () => {
  const sample: DiscoveredShortItem[] = [
    {
      videoId: 'v1',
      title: 'Subscribed Channel Clip',
      thumbnailUrl: '',
      url: 'https://youtube.com/shorts/v1',
      platform: 'youtube',
      topic: 'TV Show Clips',
      creatorName: 'TV Clips Daily',
      creatorHandle: '@TVClipsDaily',
      creatorChannelId: 'UCabc123',
      isDiscovered: true,
    },
    {
      videoId: 'v2',
      title: 'Unlisted Sitcom Moment',
      thumbnailUrl: '',
      url: 'https://youtube.com/shorts/v2',
      platform: 'youtube',
      topic: 'TV Show Clips',
      creatorName: 'HundredsOfClips',
      creatorHandle: '@hundredsofclips',
      creatorChannelId: 'UCnew1',
      isDiscovered: true,
    },
    {
      videoId: 'v3',
      title: 'TikTok TV Scene',
      thumbnailUrl: '',
      url: 'https://www.tiktok.com/@moviecuts/video/7001',
      platform: 'tiktok',
      topic: 'TV Show Clips',
      creatorName: 'Movie Cuts',
      creatorHandle: '@moviecuts',
      isDiscovered: true,
    },
    {
      videoId: 'v4',
      title: 'Blocked Creator Clip',
      thumbnailUrl: '',
      url: 'https://www.tiktok.com/@spamclip/video/7002',
      platform: 'tiktok',
      topic: 'TV Show Clips',
      creatorName: 'Spam Clip',
      creatorHandle: '@spamclip',
      isDiscovered: true,
    },
    {
      videoId: 'v5',
      title: 'Dismissed Video',
      thumbnailUrl: '',
      url: 'https://www.reddit.com/r/television/comments/xyz',
      platform: 'reddit',
      topic: 'TV Show Clips',
      creatorName: 'u/tvfan',
      creatorHandle: 'r/television',
      isDiscovered: true,
    },
  ];

  const filtered = filterDiscoveredShorts(sample, {
    subscribedChannels: [
      { channelId: 'UCabc123', handle: '@TVClipsDaily', title: 'TV Clips Daily', isFollowing: true },
    ],
    creatorFeeds: [],
    dismissedIds: ['online_v5'],
    blockedCreatorKeys: ['spamclip'],
    allowedPlatforms: ['youtube', 'tiktok', 'reddit'],
    excludeSubscribed: true,
  });

  assert.deepEqual(
    filtered.map((i) => i.videoId),
    ['v2', 'v3']
  );

  const ttOnly = filterDiscoveredShorts(sample, {
    subscribedChannels: [],
    creatorFeeds: [],
    allowedPlatforms: ['tiktok'],
    blockedCreatorKeys: ['spamclip'],
  });
  assert.deepEqual(
    ttOnly.map((i) => i.videoId),
    ['v3']
  );
});

test('parseTikTokSourceQuery & parseInstagramSourceQuery classify profiles, hashtags, keywords, and video URLs', () => {
  assert.deepEqual(parseTikTokSourceQuery('#tvclips'), { kind: 'hashtag', cleanValue: 'tvclips' });
  assert.deepEqual(parseTikTokSourceQuery('https://www.tiktok.com/tag/tvshows'), {
    kind: 'hashtag',
    cleanValue: 'tvshows',
  });
  assert.deepEqual(parseTikTokSourceQuery('https://www.tiktok.com/@comedycentral'), {
    kind: 'profile',
    cleanValue: 'comedycentral',
  });
  assert.deepEqual(parseTikTokSourceQuery('tv show clips'), {
    kind: 'search',
    cleanValue: 'tv show clips',
  });
  assert.deepEqual(parseInstagramSourceQuery('https://www.instagram.com/reel/Cx123Abc/'), {
    kind: 'video',
    cleanValue: 'Cx123Abc',
  });
  assert.deepEqual(parseInstagramSourceQuery('#tvscenes'), {
    kind: 'hashtag',
    cleanValue: 'tvscenes',
  });
  assert.deepEqual(parseInstagramSourceQuery('@netflixisajoke'), {
    kind: 'profile',
    cleanValue: 'netflixisajoke',
  });
});

test('resolveRedditSubredditsForTopic maps TV show and movie topics cleanly', () => {
  assert.ok(resolveRedditSubredditsForTopic('TV Show Clips').includes('television'));
  assert.ok(resolveRedditSubredditsForTopic('The Office clips').includes('television'));
  assert.ok(resolveRedditSubredditsForTopic('Movie Scenes').includes('movies'));
});
