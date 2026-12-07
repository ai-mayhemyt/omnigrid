import JSZip from 'jszip';
import { parseBlob } from 'music-metadata';
import {
  CbzPageEntry,
  EpubBlock,
  EpubChapter,
  MediaItem,
  MediaKind,
} from '../types/omnigrid';
import { stripExtension } from './format';

const CINEMA_EXTS = new Set(['mp4', 'mkv', 'webm', 'mov', 'm4v']);
const MUSIC_EXTS = new Set(['mp3', 'flac', 'm4a', 'opus', 'ogg', 'wav', 'aac']);
const AUDIOBOOK_EXTS = new Set(['m4b']);
const BOOK_EXTS = new Set(['epub', 'pdf', 'cbz', 'cbr', 'mobi', 'azw3']);

export function classifyExtension(ext: string): MediaKind | null {
  const clean = ext.toLowerCase().replace(/^\./, '');
  if (CINEMA_EXTS.has(clean)) return 'cinema';
  if (MUSIC_EXTS.has(clean)) return 'music';
  if (AUDIOBOOK_EXTS.has(clean)) return 'audiobook';
  if (BOOK_EXTS.has(clean)) return 'book';
  return null;
}

export async function ingestLocalFiles(fileList: FileList | File[]): Promise<MediaItem[]> {
  const files = Array.from(fileList);
  const lrcMap = new Map<string, string>();
  const subtitleMap = new Map<string, string>();
  const subtitleTextMap = new Map<string, string>();

  for (const file of files) {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const base = stripExtension(file.name).toLowerCase();
    if (ext === 'lrc') {
      lrcMap.set(base, await file.text());
    } else if (ext === 'vtt' || ext === 'srt') {
      const text = await file.text();
      subtitleTextMap.set(base, text);
      subtitleMap.set(base, URL.createObjectURL(file));
    }
  }

  const items: MediaItem[] = [];
  for (const file of files) {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const kind = classifyExtension(ext);
    if (!kind) continue;

    const base = stripExtension(file.name);
    const rawRelativePath =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const relativePath = rawRelativePath.replace(/\\/g, '/');
    const parts = relativePath.split('/').filter(Boolean);
    const folderTitle = parts.length > 1 ? parts[parts.length - 2] : undefined;

    let title = base;
    let artist = kind === 'music' || kind === 'audiobook' ? folderTitle || 'Local Library' : undefined;
    let albumArtist: string | undefined;
    let album = kind === 'music' ? folderTitle || 'Local Files' : undefined;
    let albumSort: string | undefined;
    let trackNumber: number | undefined;
    let discNumber: number | undefined;
    let durationSec: number | undefined;
    let runtimeMin: number | undefined;
    let year: string | number | undefined;
    let genres: string[] | undefined;
    let artworkUrl: string | undefined;

    if (kind === 'music' || kind === 'audiobook') {
      try {
        const meta = await parseBlob(file, { skipCovers: false });
        if (meta.common.title) title = meta.common.title.trim();
        if (meta.common.artist) artist = meta.common.artist.trim();
        else if (meta.common.albumArtist) artist = meta.common.albumArtist.trim();
        if (meta.common.albumArtist) albumArtist = meta.common.albumArtist.trim();
        if (meta.common.album) album = meta.common.album.trim();
        if (meta.common.albumSort) albumSort = meta.common.albumSort.trim();
        if (typeof meta.common.trackNumber === 'number' && meta.common.trackNumber > 0) {
          trackNumber = meta.common.trackNumber;
        }
        if (typeof meta.common.discNumber === 'number' && meta.common.discNumber > 0) {
          discNumber = meta.common.discNumber;
        }
        if (meta.common.year) {
          year = meta.common.year;
        } else if (meta.common.originalYear) {
          year = meta.common.originalYear;
        } else if (meta.common.date || meta.common.releaseDate) {
          const yrMatch = String(meta.common.date || meta.common.releaseDate).match(/\b(19\d{2}|20\d{2})\b/);
          if (yrMatch) year = Number(yrMatch[1]);
        }
        if (meta.common.genres?.length) genres = meta.common.genres;
        if (typeof meta.format.duration === 'number' && meta.format.duration > 0) {
          durationSec = Math.round(meta.format.duration);
          runtimeMin = Math.max(1, Math.round(meta.format.duration / 60));
        }
        const pic = meta.common.picture?.[0];
        if (pic?.data) {
          const blobBytes = new Uint8Array(pic.data);
          artworkUrl = URL.createObjectURL(
            new Blob([blobBytes], { type: pic.format || 'image/jpeg' })
          );
        }
      } catch {
        // Keep filename/folder fallback if browser tag parsing fails
      }
      if (!albumArtist && artist) albumArtist = artist;
    }

    const streamUrl = URL.createObjectURL(file);
    items.push({
      id: `local_${kind}_${file.name}_${file.size}_${file.lastModified}`,
      kind,
      filename: file.name,
      extension: `.${ext}`,
      relativePath,
      sizeBytes: file.size,
      modifiedAt: new Date(file.lastModified).toISOString(),
      title,
      artist,
      albumArtist,
      album,
      albumSort,
      trackNumber,
      discNumber,
      durationSec,
      runtimeMin,
      year,
      genres,
      artworkUrl,
      streamUrl,
      subtitleUrl: subtitleMap.get(base.toLowerCase()),
      localSubtitleText: subtitleTextMap.get(base.toLowerCase()),
      localLyricsText: lrcMap.get(base.toLowerCase()),
      isLocal: true,
      localFile: file,
    });
  }

  return items;
}

const PERSIST_DB_NAME = 'omnigrid-persistent-library-v1';
const LOCAL_ITEMS_STORE = 'local_items';
const CATALOG_SNAPSHOTS_STORE = 'catalog_snapshots';

interface StoredLocalMediaRecord {
  id: string;
  metadata: Omit<MediaItem, 'streamUrl' | 'subtitleUrl' | 'localFile'>;
  localFile?: File;
}

function openPersistentLibraryDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(PERSIST_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(LOCAL_ITEMS_STORE)) {
          db.createObjectStore(LOCAL_ITEMS_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(CATALOG_SNAPSHOTS_STORE)) {
          db.createObjectStore(CATALOG_SNAPSHOTS_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveLocalItemsToDb(items: MediaItem[]): Promise<number> {
  const db = await openPersistentLibraryDb();
  if (!db) return 0;
  let savedCount = 0;
  try {
    const existingKeys = await new Promise<string[]>((resolve) => {
      try {
        const tx = db.transaction(LOCAL_ITEMS_STORE, 'readonly');
        const req = tx.objectStore(LOCAL_ITEMS_STORE).getAllKeys();
        req.onsuccess = () => resolve((req.result as string[]) || []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    const nextIds = new Set(items.map((i) => i.id));
    const toRemove = existingKeys.filter((k) => !nextIds.has(String(k)));
    if (toRemove.length > 0) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(LOCAL_ITEMS_STORE, 'readwrite');
          const store = tx.objectStore(LOCAL_ITEMS_STORE);
          toRemove.forEach((k) => store.delete(k));
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }

    for (const item of items) {
      const { streamUrl: _s, subtitleUrl: _sub, localFile, ...rest } = item;
      const record: StoredLocalMediaRecord = {
        id: item.id,
        metadata: rest,
        localFile: localFile && localFile.size <= 450 * 1024 * 1024 ? localFile : undefined,
      };
      const ok = await new Promise<boolean>((resolve) => {
        try {
          const tx = db.transaction(LOCAL_ITEMS_STORE, 'readwrite');
          tx.objectStore(LOCAL_ITEMS_STORE).put(record);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch {
          resolve(false);
        }
      });
      if (ok && record.localFile) savedCount++;
    }
  } finally {
    db.close();
  }
  return savedCount;
}

export async function loadSavedLocalItemsFromDb(): Promise<MediaItem[]> {
  const db = await openPersistentLibraryDb();
  if (!db) return [];
  try {
    const records = await new Promise<StoredLocalMediaRecord[]>((resolve) => {
      try {
        const tx = db.transaction(LOCAL_ITEMS_STORE, 'readonly');
        const req = tx.objectStore(LOCAL_ITEMS_STORE).getAll();
        req.onsuccess = () => resolve((req.result as StoredLocalMediaRecord[]) || []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    const hydrated: MediaItem[] = [];
    for (const rec of records) {
      if (!rec?.localFile) continue;
      const streamUrl = URL.createObjectURL(rec.localFile);
      let subtitleUrl: string | undefined;
      if (rec.metadata.localSubtitleText) {
        const subBlob = new Blob([rec.metadata.localSubtitleText], { type: 'text/plain;charset=utf-8' });
        subtitleUrl = URL.createObjectURL(subBlob);
      }
      let artworkUrl =
        rec.metadata.artworkUrl && !rec.metadata.artworkUrl.startsWith('blob:')
          ? rec.metadata.artworkUrl
          : undefined;
      if (
        !artworkUrl &&
        (rec.metadata.kind === 'music' || rec.metadata.kind === 'audiobook')
      ) {
        try {
          const meta = await parseBlob(rec.localFile, { skipCovers: false });
          const pic = meta.common.picture?.[0];
          if (pic?.data) {
            const blobBytes = new Uint8Array(pic.data);
            artworkUrl = URL.createObjectURL(
              new Blob([blobBytes], { type: pic.format || 'image/jpeg' })
            );
          }
        } catch {
          // Ignore tag read error on restore
        }
      }
      hydrated.push({
        ...rec.metadata,
        artworkUrl,
        streamUrl,
        subtitleUrl,
        isLocal: true,
        localFile: rec.localFile,
      });
    }
    return hydrated;
  } finally {
    db.close();
  }
}

export async function clearSavedLocalItemsDb(): Promise<void> {
  const db = await openPersistentLibraryDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(LOCAL_ITEMS_STORE, 'readwrite');
        tx.objectStore(LOCAL_ITEMS_STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  } finally {
    db.close();
  }
}

export async function saveCatalogSnapshotToDb(
  key: 'server_catalog' | 'bridge_catalog',
  data: unknown
): Promise<void> {
  if (!data) return;
  const db = await openPersistentLibraryDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(CATALOG_SNAPSHOTS_STORE, 'readwrite');
        tx.objectStore(CATALOG_SNAPSHOTS_STORE).put({ key, data, savedAt: Date.now() });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  } finally {
    db.close();
  }
}

export async function loadCatalogSnapshotFromDb<T>(
  key: 'server_catalog' | 'bridge_catalog'
): Promise<T | null> {
  const db = await openPersistentLibraryDb();
  if (!db) return null;
  try {
    const rec = await new Promise<{ key: string; data: T } | undefined>((resolve) => {
      try {
        const tx = db.transaction(CATALOG_SNAPSHOTS_STORE, 'readonly');
        const req = tx.objectStore(CATALOG_SNAPSHOTS_STORE).get(key);
        req.onsuccess = () => resolve(req.result as { key: string; data: T } | undefined);
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
    return rec?.data ?? null;
  } finally {
    db.close();
  }
}

export async function parseLocalEpub(file: File): Promise<EpubChapter[]> {
  const zip = await JSZip.loadAsync(file);
  const containerFile = zip.file('META-INF/container.xml');
  if (!containerFile) {
    throw new Error('Invalid EPUB: missing META-INF/container.xml');
  }

  const containerXml = await containerFile.async('string');
  const parser = new DOMParser();
  const containerDoc = parser.parseFromString(containerXml, 'application/xml');
  const rootfileEl = containerDoc.querySelector('rootfile');
  const opfPath = rootfileEl?.getAttribute('full-path');
  if (!opfPath) {
    throw new Error('Invalid EPUB: missing OPF rootfile path');
  }

  const opfFile = zip.file(opfPath);
  if (!opfFile) {
    throw new Error('Invalid EPUB: OPF file not found');
  }

  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const opfXml = await opfFile.async('string');
  const opfDoc = parser.parseFromString(opfXml, 'application/xml');

  const manifestMap = new Map<string, string>();
  opfDoc.querySelectorAll('manifest > item').forEach((item) => {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (id && href) {
      manifestMap.set(id, href);
    }
  });

  const spineIds: string[] = [];
  opfDoc.querySelectorAll('spine > itemref').forEach((ref) => {
    const idref = ref.getAttribute('idref');
    if (idref) spineIds.push(idref);
  });

  const chapters: EpubChapter[] = [];
  let chapterIndex = 0;

  for (const idref of spineIds) {
    const href = manifestMap.get(idref);
    if (!href) continue;
    const cleanHref = decodeURIComponent(href.split('#')[0]);
    const fullPath = `${opfDir}${cleanHref}`;
    const entry = zip.file(fullPath) || zip.file(cleanHref);
    if (!entry) continue;

    const html = await entry.async('string');
    const doc = parser.parseFromString(html, 'text/html');
    const blocks: EpubBlock[] = [];

    const nodes = doc.body?.querySelectorAll('h1, h2, h3, p, blockquote, li') || [];
    nodes.forEach((node) => {
      const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text) return;
      const tagName = node.tagName.toLowerCase();
      if (
        tagName === 'h1' ||
        tagName === 'h2' ||
        tagName === 'h3' ||
        tagName === 'p' ||
        tagName === 'blockquote' ||
        tagName === 'li'
      ) {
        blocks.push({ tag: tagName, text });
      }
    });

    if (blocks.length === 0) continue;

    const firstHeading = blocks.find((b) => b.tag === 'h1' || b.tag === 'h2' || b.tag === 'h3');
    const docTitle = doc.title?.trim();
    const title = firstHeading?.text || docTitle || `Chapter ${chapterIndex + 1}`;

    chapters.push({
      index: chapterIndex,
      id: idref,
      title,
      href: cleanHref,
      blocks,
    });
    chapterIndex += 1;
  }

  return chapters;
}

export async function parseLocalCbz(file: File): Promise<CbzPageEntry[]> {
  const zip = await JSZip.loadAsync(file);
  const imageNames = Object.keys(zip.files)
    .filter((name) => {
      const entry = zip.files[name];
      if (entry.dir) return false;
      const lower = name.toLowerCase();
      return (
        !lower.startsWith('__macosx') &&
        (lower.endsWith('.jpg') ||
          lower.endsWith('.jpeg') ||
          lower.endsWith('.png') ||
          lower.endsWith('.webp') ||
          lower.endsWith('.gif'))
      );
    })
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const pages: CbzPageEntry[] = [];
  for (let i = 0; i < imageNames.length; i += 1) {
    const filename = imageNames[i];
    const blob = await zip.files[filename].async('blob');
    pages.push({
      index: i,
      name: filename.split('/').pop() || filename,
      filename,
      objectUrl: URL.createObjectURL(blob),
    });
  }
  return pages;
}
