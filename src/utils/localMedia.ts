import JSZip from 'jszip';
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

  for (const file of files) {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const base = stripExtension(file.name).toLowerCase();
    if (ext === 'lrc') {
      lrcMap.set(base, await file.text());
    } else if (ext === 'vtt' || ext === 'srt') {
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

    const streamUrl = URL.createObjectURL(file);
    items.push({
      id: `local_${kind}_${file.name}_${file.size}_${file.lastModified}`,
      kind,
      filename: file.name,
      extension: `.${ext}`,
      relativePath,
      sizeBytes: file.size,
      modifiedAt: new Date(file.lastModified).toISOString(),
      title: base,
      artist: kind === 'music' || kind === 'audiobook' ? folderTitle || 'Local Library' : undefined,
      album: kind === 'music' ? folderTitle || 'Local Files' : undefined,
      streamUrl,
      subtitleUrl: subtitleMap.get(base.toLowerCase()),
      localLyricsText: lrcMap.get(base.toLowerCase()),
      isLocal: true,
      localFile: file,
    });
  }

  return items;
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
