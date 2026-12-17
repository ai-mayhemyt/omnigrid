import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractLegacyVaultToken,
  isMaskedSecret,
  mergeClientPreferences,
  resolveMergedBridgeToken,
} from './configPersistence';

test('resolveMergedBridgeToken preserves saved key on partial saves, empty strings, or masked values', () => {
  assert.equal(
    resolveMergedBridgeToken({
      currentToken: 'mg_live_secret_123',
      incomingTopToken: undefined,
      incomingNestedToken: undefined,
    }),
    'mg_live_secret_123'
  );

  assert.equal(
    resolveMergedBridgeToken({
      currentToken: 'mg_live_secret_123',
      incomingTopToken: '',
      incomingNestedToken: '',
    }),
    'mg_live_secret_123'
  );

  assert.equal(
    resolveMergedBridgeToken({
      currentToken: 'mg_live_secret_123',
      incomingTopToken: '••••••••',
      incomingNestedToken: '[REDACTED]',
    }),
    'mg_live_secret_123'
  );
});

test('resolveMergedBridgeToken updates key when a new valid token is provided and clears only on explicit clearBridgeToken', () => {
  assert.equal(
    resolveMergedBridgeToken({
      currentToken: 'mg_old',
      incomingTopToken: '  mg_new_456  ',
    }),
    'mg_new_456'
  );

  assert.equal(
    resolveMergedBridgeToken({
      currentToken: 'mg_old',
      incomingTopToken: '',
      clearBridgeToken: true,
    }),
    ''
  );
});

test('mergeClientPreferences deep-merges EQ, Shorts prefs, and theme settings without dropping siblings', () => {
  const merged = mergeClientPreferences(
    {
      themePreset: 'cyan',
      biasLighting: true,
      audioEqSettings: {
        enabled: true,
        preset: 'bass',
        gains: [7, 6, 4, 2, 0, 0, 0, 1, 2, 2],
        crossfadeSec: 4,
      },
      shortsPreferences: {
        orderMode: 'algorithm',
        autoAdvance: true,
        likedIds: ['short_1'],
        viewedAtMap: { short_1: 1000 },
      },
    },
    {
      uiDensity: 'compact',
      shortsPreferences: {
        orderMode: 'random',
        viewedAtMap: { short_2: 2000 },
      },
    }
  );

  assert.equal(merged.themePreset, 'cyan');
  assert.equal(merged.uiDensity, 'compact');
  assert.equal(merged.audioEqSettings?.preset, 'bass');
  assert.equal(merged.audioEqSettings?.crossfadeSec, 4);
  assert.equal(merged.shortsPreferences?.orderMode, 'random');
  assert.equal(merged.shortsPreferences?.autoAdvance, true);
  assert.deepEqual(merged.shortsPreferences?.likedIds, ['short_1']);
  assert.deepEqual(merged.shortsPreferences?.viewedAtMap, { short_1: 1000, short_2: 2000 });
});

test('isMaskedSecret and extractLegacyVaultToken reject redacted placeholders', () => {
  assert.equal(isMaskedSecret('••••••••'), true);
  assert.equal(isMaskedSecret('••••_999'), true);
  assert.equal(isMaskedSecret('[REDACTED]'), true);
  assert.equal(isMaskedSecret('mg_real_token'), false);
  assert.equal(extractLegacyVaultToken({ bridgeToken: '[REDACTED]' }), '');
  assert.equal(extractLegacyVaultToken({ bridgeToken: 'mg_restored_key' }), 'mg_restored_key');
});

test('mergeClientPreferences merges homeHiddenSections without overwriting sibling keys and allows explicit {} reset', () => {
  const merged = mergeClientPreferences(
    { homeHiddenSections: { music: true } },
    { homeHiddenSections: { comics: true } }
  );
  assert.deepEqual(merged.homeHiddenSections, { music: true, comics: true });
  const reset = mergeClientPreferences(merged, { homeHiddenSections: {} });
  assert.deepEqual(reset.homeHiddenSections, {});
});

test('mergeClientPreferences preserves Shorts discovery topics, platforms, and blocked creators across partial updates', () => {
  const merged = mergeClientPreferences(
    {
      shortsPreferences: {
        discoverEnabled: true,
        discoverTopics: ['TV Show Clips', 'Movie Scenes'],
        discoverPlatforms: ['youtube', 'tiktok', 'instagram', 'reddit'],
        blockedCreatorKeys: ['spam1'],
        orderMode: 'algorithm',
      },
    },
    {
      shortsPreferences: {
        discoverTopics: ['TV Show Clips', 'Sitcom Moments'],
        muted: false,
      },
    }
  );

  assert.equal(merged.shortsPreferences?.discoverEnabled, true);
  assert.equal(merged.shortsPreferences?.orderMode, 'algorithm');
  assert.equal(merged.shortsPreferences?.muted, false);
  assert.deepEqual(merged.shortsPreferences?.discoverTopics, ['TV Show Clips', 'Sitcom Moments']);
  assert.deepEqual(merged.shortsPreferences?.discoverPlatforms, [
    'youtube',
    'tiktok',
    'instagram',
    'reddit',
  ]);
  assert.deepEqual(merged.shortsPreferences?.blockedCreatorKeys, ['spam1']);
});
