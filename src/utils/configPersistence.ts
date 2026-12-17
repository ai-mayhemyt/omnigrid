import type { ServerDirectoryConfig } from '../types/omnigrid';

export function isMaskedSecret(val?: string | null): boolean {
  if (!val) return false;
  const trimmed = String(val).trim();
  return /^[•*]{4,}/.test(trimmed) || trimmed === '[REDACTED]';
}

export function resolveMergedBridgeToken(options: {
  currentToken?: string;
  incomingTopToken?: string;
  incomingNestedToken?: string;
  clearBridgeToken?: boolean;
}): string {
  if (options.clearBridgeToken) return '';
  const top =
    options.incomingTopToken !== undefined ? String(options.incomingTopToken).trim() : undefined;
  const nested =
    options.incomingNestedToken !== undefined
      ? String(options.incomingNestedToken).trim()
      : undefined;

  if (top && !isMaskedSecret(top)) return top;
  if (nested && !isMaskedSecret(nested)) return nested;
  return String(options.currentToken || '').trim();
}

export function mergeClientPreferences(
  current: ServerDirectoryConfig['clientPreferences'] | undefined,
  incoming: ServerDirectoryConfig['clientPreferences'] | undefined
): NonNullable<ServerDirectoryConfig['clientPreferences']> {
  const cur = current || {};
  const inc = incoming || {};
  const curShorts = cur.shortsPreferences || {};
  const incShorts = inc.shortsPreferences || {};
  const hasShortsPatch =
    cur.shortsPreferences !== undefined || inc.shortsPreferences !== undefined;

  const mergedViewed =
    curShorts.viewedAtMap || incShorts.viewedAtMap
      ? {
          ...(curShorts.viewedAtMap || {}),
          ...(incShorts.viewedAtMap || {}),
        }
      : undefined;

  return {
    ...cur,
    ...inc,
    ...(cur.audioEqSettings || inc.audioEqSettings
      ? {
          audioEqSettings: {
            ...(cur.audioEqSettings || {}),
            ...(inc.audioEqSettings || {}),
          } as NonNullable<ServerDirectoryConfig['clientPreferences']>['audioEqSettings'],
        }
      : {}),
    ...(cur.homeHiddenSections || inc.homeHiddenSections
      ? {
          homeHiddenSections:
            inc.homeHiddenSections && Object.keys(inc.homeHiddenSections).length === 0
              ? {}
              : {
                  ...(cur.homeHiddenSections || {}),
                  ...(inc.homeHiddenSections || {}),
                },
        }
      : {}),
    ...(cur.radioFavorites || inc.radioFavorites
      ? {
          radioFavorites:
            inc.radioFavorites && Object.keys(inc.radioFavorites).length === 0
              ? {}
              : {
                  ...(cur.radioFavorites || {}),
                  ...(inc.radioFavorites || {}),
                },
        }
      : {}),
    ...(hasShortsPatch
      ? {
          shortsPreferences: {
            ...curShorts,
            ...incShorts,
            ...(mergedViewed !== undefined ? { viewedAtMap: mergedViewed } : {}),
          },
        }
      : {}),
  };
}

export function extractLegacyVaultToken(rawVault: unknown): string {
  if (!rawVault || typeof rawVault !== 'object') return '';
  const v = rawVault as { bridgeToken?: unknown; token?: unknown };
  const candidate =
    typeof v.bridgeToken === 'string' && v.bridgeToken.trim()
      ? v.bridgeToken.trim()
      : typeof v.token === 'string' && v.token.trim()
        ? v.token.trim()
        : '';
  return isMaskedSecret(candidate) ? '' : candidate;
}
