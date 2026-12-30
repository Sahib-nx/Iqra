import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';

import type { BookLanguage } from '@/domain/models';

export const EPUB_SECURITY_LIMITS = {
  maxZipEntries: 1000,
  maxChapterBytes: 2 * 1024 * 1024, // 2 MB uncompressed per XHTML chapter
  maxSingleImageBytes: 5 * 1024 * 1024, // 5 MB per embedded image
  maxTotalImageBytes: 25 * 1024 * 1024, // 25 MB total embedded images per open
  maxTotalArchiveUncompressedBytes: 35 * 1024 * 1024, // 35 MB total streamed budget
  maxXmlBytes: 512 * 1024, // 512 KB for container.xml / OPF metadata
} as const;

interface JSZipStreamHelper {
  on(event: 'data', handler: (chunk: Uint8Array) => void): JSZipStreamHelper;
  on(event: 'error', handler: (err: Error) => void): JSZipStreamHelper;
  on(event: 'end', handler: () => void): JSZipStreamHelper;
  pause(): void;
  resume(): void;
}

interface ZipObjectWithMeta extends JSZip.JSZipObject {
  _data?: { uncompressedSize?: number };
  internalStream(type: 'uint8array'): JSZipStreamHelper;
}

/**
 * Reads a JSZip entry using internalStream with a strict hard byte limit so
 * decompression bombs abort mid-stream BEFORE allocating unbounded RAM.
 */
async function readZipEntryBoundedBytes(
  entry: JSZip.JSZipObject,
  maxBytes: number,
  label: string
): Promise<Uint8Array> {
  const declaredSize = (entry as ZipObjectWithMeta)._data?.uncompressedSize;
  if (typeof declaredSize === 'number' && declaredSize > maxBytes) {
    throw new Error(`EPUB rejected: ${label} exceeds ${maxBytes} byte limit (declared ${declaredSize} bytes).`);
  }

  return new Promise<Uint8Array>((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    let settled = false;

    const stream = (entry as ZipObjectWithMeta).internalStream('uint8array');
    stream
      .on('data', (chunk: Uint8Array) => {
        if (settled) {
          return;
        }
        total += chunk.byteLength;
        if (total > maxBytes) {
          settled = true;
          try {
            stream.pause();
          } catch {
            // Ignore pause error
          }
          chunks.length = 0;
          reject(
            new Error(`EPUB rejected: ${label} exceeded ${maxBytes} byte decompression limit (possible zip bomb).`)
          );
          return;
        }
        chunks.push(chunk);
      })
      .on('error', (err: Error) => {
        if (settled) {
          return;
        }
        settled = true;
        chunks.length = 0;
        reject(err);
      })
      .on('end', () => {
        if (settled) {
          return;
        }
        settled = true;
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.byteLength;
        }
        resolve(merged);
      })
      .resume();
  });
}

function bytesToUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i] ?? 0);
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let result = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const a = bytes[i] ?? 0;
    const b = i + 1 < len ? (bytes[i + 1] ?? 0) : 0;
    const c = i + 2 < len ? (bytes[i + 2] ?? 0) : 0;
    const triplet = (a << 16) | (b << 8) | c;
    result += alphabet[(triplet >> 18) & 63];
    result += alphabet[(triplet >> 12) & 63];
    result += i + 1 < len ? alphabet[(triplet >> 6) & 63] : '=';
    result += i + 2 < len ? alphabet[triplet & 63] : '=';
  }
  return result;
}

const ALLOWED_IMAGE_MIMES = new Map<string, string>([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['svg', 'image/svg+xml'],
]);

export interface EpubChapter {
  index: number;
  href: string;
  zipPath: string;
  title: string;
  html: string;
  spineId: string;
  /** Official EPUB CFI 1.1 spine reference base, e.g. epubcfi(/6/2!/4) */
  cfiBase: string;
}

export interface ParsedEpub {
  title: string;
  author: string;
  language: BookLanguage;
  direction: 'ltr' | 'rtl';
  chapters: EpubChapter[];
  embeddedImagesCount: number;
  skippedExternalImagesCount: number;
  warnings: string[];
}

export interface ParsedEpubCfi {
  spineIndex: number;
  /** Relative DOM step path inside chapter body (even = element, odd = text node), e.g. [4, 2, 1] */
  steps: number[];
  /** Character offset inside final odd text node, if present */
  charOffset: number | null;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
  parseTagValue: false,
});

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

function getTextValue(node: unknown): string {
  if (typeof node === 'string') {
    return node.trim();
  }
  if (node !== null && typeof node === 'object' && '#text' in node) {
    const inner = (node as Record<string, unknown>)['#text'];
    return typeof inner === 'string' ? inner.trim() : '';
  }
  return '';
}

function getDirname(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
}

function normalizeLanguage(raw: string): BookLanguage {
  const lower = raw.toLowerCase();
  if (lower.startsWith('ur')) {
    return 'ur';
  }
  if (lower.startsWith('ar')) {
    return 'ar';
  }
  return 'en';
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function hasUnsafePathOrScheme(raw: string): boolean {
  if (!raw || raw.includes('\0') || raw.includes('\\')) {
    return true;
  }
  if (raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) {
    return true;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
    return true;
  }
  return false;
}

/**
 * Safely resolves a relative path inside an EPUB ZIP archive.
 * Throws on zip-slip / path traversal escaping archive root, null bytes,
 * backslashes, drive letters, absolute paths, or URL schemes.
 */
export function resolveZipPath(baseDir: string, relativeHref: string): string {
  const cleanHref = (relativeHref.split('#')[0] ?? '').split('?')[0] ?? '';
  let decoded = cleanHref;
  try {
    decoded = decodeURIComponent(cleanHref);
  } catch {
    throw new Error(`Invalid percent-encoding in archive path: ${cleanHref}`);
  }

  if (hasUnsafePathOrScheme(decoded)) {
    throw new Error(`Rejected unsafe archive path: ${decoded}`);
  }

  const parts: string[] = [];
  if (baseDir) {
    for (const segment of baseDir.split('/')) {
      if (!segment || segment === '.') continue;
      if (segment === '..' || hasUnsafePathOrScheme(segment)) {
        throw new Error(`Rejected unsafe base archive path: ${baseDir}`);
      }
      parts.push(segment);
    }
  }

  for (const part of decoded.split('/')) {
    if (!part || part === '.') {
      continue;
    }
    if (part === '..') {
      if (parts.length === 0) {
        throw new Error(`Rejected path traversal escaping EPUB root: ${decoded}`);
      }
      parts.pop();
    } else {
      parts.push(part);
    }
  }

  if (parts.length === 0) {
    throw new Error(`Rejected empty resolved archive path: ${decoded}`);
  }
  return parts.join('/');
}

/**
 * Official W3C/IDPF EPUB CFI 1.1 builder:
 *   epubcfi(/6/<spineEven>!/4[/<step>...][:<charOffset>])
 * - Spine index 0 -> step /6/2, index 1 -> /6/4, etc.
 * - /4 represents the <body> element inside <html>.
 * - Element steps are even (2, 4, 6...); text-node steps are odd (1, 3, 5...).
 */
export function buildEpubCfi(
  spineIndex: number,
  steps: readonly number[] = [],
  charOffset?: number | null
): string {
  const safeSpine = Math.max(0, Math.floor(Number.isFinite(spineIndex) ? spineIndex : 0));
  const spineStep = (safeSpine + 1) * 2;
  const pathPart =
    steps.length > 0
      ? `/${steps.filter((s) => Number.isInteger(s) && s >= 1).join('/')}`
      : '';
  const offsetPart =
    typeof charOffset === 'number' && Number.isInteger(charOffset) && charOffset >= 0
      ? `:${charOffset}`
      : '';
  return `epubcfi(/6/${spineStep}!/4${pathPart}${offsetPart})`;
}

/**
 * Validates and parses an official EPUB CFI 1.1 string.
 * Rejects malformed syntax, odd spine steps, negative offsets, or legacy non-spec `@` scroll ratios.
 */
export function parseEpubCfi(cfi: string): ParsedEpubCfi | null {
  const trimmed = cfi.trim();
  const match = trimmed.match(/^epubcfi\(\/6\/(\d+)!\/4((?:\/\d+)*)(?::(\d+))?\)$/);
  if (!match?.[1]) {
    return null;
  }
  const spineStep = Number.parseInt(match[1], 10);
  if (!Number.isInteger(spineStep) || spineStep < 2 || spineStep % 2 !== 0) {
    return null;
  }
  const spineIndex = spineStep / 2 - 1;
  const rawSteps = match[2]
    ? match[2]
        .slice(1)
        .split('/')
        .map((s) => Number.parseInt(s, 10))
    : [];

  for (let i = 0; i < rawSteps.length; i += 1) {
    const step = rawSteps[i];
    if (step === undefined || !Number.isInteger(step) || step < 1) {
      return null;
    }
    // Every step except possibly the final text node step must be even (element node)
    if (i < rawSteps.length - 1 && step % 2 !== 0) {
      return null;
    }
  }

  let charOffset: number | null = null;
  if (match[3] !== undefined) {
    const parsedOffset = Number.parseInt(match[3], 10);
    if (!Number.isInteger(parsedOffset) || parsedOffset < 0) {
      return null;
    }
    // Character offset is only valid after an odd text-node step
    const lastStep = rawSteps[rawSteps.length - 1];
    if (lastStep === undefined || lastStep % 2 === 0) {
      return null;
    }
    charOffset = parsedOffset;
  }

  return { spineIndex, steps: rawSteps, charOffset };
}

export function isValidEpubCfi(cfi: string): boolean {
  return parseEpubCfi(cfi) !== null;
}

/**
 * Sanitizes inline SVG XML before embedding as a data URI (blocks scripts,
 * event handlers, foreignObject, and external references).
 */
export function sanitizeSvgContent(rawSvg: string): string {
  let svg = rawSvg;
  svg = svg.replace(/<script[\s\S]*?<\/script>/gi, '');
  svg = svg.replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '');
  svg = svg.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  svg = svg.replace(/\s+(?:xlink:)?href\s*=\s*("|\')\s*(?:https?:|javascript:|file:)[^"']*\1/gi, '');
  svg = svg.replace(/url\(\s*['"]?(?:https?:|javascript:|file:)[^)]*\)/gi, 'none');
  return svg;
}

/**
 * Strips executable or unsafe markup from untrusted EPUB XHTML content
 * (AGENTS.md §8) WITHOUT silently deleting book illustrations or alt text.
 */
export function sanitizeChapterHtml(rawXhtml: string): string {
  const bodyMatch = rawXhtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  let html = bodyMatch?.[1] ?? rawXhtml;

  // Remove dangerous elements completely
  html = html.replace(/<script[\s\S]*?<\/script>/gi, '');
  html = html.replace(/<style[\s\S]*?<\/style>/gi, '');
  html = html.replace(/<iframe[\s\S]*?<\/iframe>/gi, '');
  html = html.replace(/<object[\s\S]*?<\/object>/gi, '');
  html = html.replace(/<embed[\s\S]*?\/?>/gi, '');
  html = html.replace(/<form[\s\S]*?<\/form>/gi, '');
  html = html.replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '');
  html = html.replace(/<(link|meta|base)[^>]*\/?>/gi, '');
  html = html.replace(/<!--[\s\S]*?-->/g, '');

  // Strip inline event handlers (onclick=, onerror=, etc.)
  html = html.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Strip dangerous schemes from href/src/xlink:href/srcset
  html = html.replace(
    /\s+(href|src|xlink:href|srcset)\s*=\s*("|\')\s*(?:javascript|vbscript|file|data\s*:\s*(?:text\/html|application\/xhtml))[^"']*\2/gi,
    ''
  );

  // Strip external URLs from inline CSS style properties
  html = html.replace(/url\(\s*['"]?\s*(?:https?:|file:|javascript:)[^)]*\)/gi, 'none');
  // Strip srcset so browser never attempts external image fetches
  html = html.replace(/\s+srcset\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');

  return html.trim();
}

function getMimeForImagePath(path: string, manifestMime?: string): string | null {
  if (manifestMime) {
    const clean = manifestMime.toLowerCase().split(';')[0]?.trim() ?? '';
    if (
      clean === 'image/png' ||
      clean === 'image/jpeg' ||
      clean === 'image/gif' ||
      clean === 'image/webp' ||
      clean === 'image/svg+xml'
    ) {
      return clean;
    }
  }
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return ALLOWED_IMAGE_MIMES.get(ext) ?? null;
}

function extractChapterTitle(html: string, fallbackIndex: number): string {
  const headingMatch = html.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i);
  if (headingMatch?.[1]) {
    const stripped = headingMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (stripped.length > 0 && stripped.length <= 120) {
      return stripped;
    }
  }
  return `Chapter ${fallbackIndex + 1}`;
}

export async function parseEpubFromBase64(base64: string): Promise<ParsedEpub> {
  const zip = await JSZip.loadAsync(base64, { base64: true });
  const entryNames = Object.keys(zip.files);

  if (entryNames.length > EPUB_SECURITY_LIMITS.maxZipEntries) {
    throw new Error(
      `EPUB rejected: archive contains ${entryNames.length} entries (limit ${EPUB_SECURITY_LIMITS.maxZipEntries}).`
    );
  }

  for (const name of entryNames) {
    if (name.includes('\0') || name.includes('\\') || name.startsWith('/') || /(?:^|\/)\.\.(?:\/|$)/.test(name)) {
      throw new Error(`EPUB rejected: malicious archive entry path detected (${name}).`);
    }
  }

  let totalArchiveBytes = 0;

  async function readBoundedText(
    entry: JSZip.JSZipObject,
    maxBytes: number,
    label: string
  ): Promise<string> {
    const remaining = EPUB_SECURITY_LIMITS.maxTotalArchiveUncompressedBytes - totalArchiveBytes;
    const cap = Math.min(maxBytes, Math.max(0, remaining));
    if (cap <= 0) {
      throw new Error('EPUB rejected: total decompressed archive budget exceeded.');
    }
    const bytes = await readZipEntryBoundedBytes(entry, cap, label);
    totalArchiveBytes += bytes.byteLength;
    return bytesToUtf8(bytes);
  }

  const containerFile = zip.file('META-INF/container.xml');
  if (!containerFile) {
    throw new Error('Invalid EPUB: missing META-INF/container.xml.');
  }
  const containerXml = await readBoundedText(
    containerFile,
    EPUB_SECURITY_LIMITS.maxXmlBytes,
    'META-INF/container.xml'
  );
  const containerDoc = xmlParser.parse(containerXml) as Record<string, unknown>;
  const container = containerDoc['container'] as Record<string, unknown> | undefined;
  const rootfiles = container?.['rootfiles'] as Record<string, unknown> | undefined;
  const rootfile = asArray(
    rootfiles?.['rootfile'] as Record<string, unknown> | Record<string, unknown>[] | undefined
  )[0];
  const rawOpfPath = typeof rootfile?.['@_full-path'] === 'string' ? rootfile['@_full-path'] : '';
  if (!rawOpfPath) {
    throw new Error('Invalid EPUB: missing OPF rootfile path.');
  }
  const opfPath = resolveZipPath('', rawOpfPath);

  const opfFile = zip.file(opfPath);
  if (!opfFile) {
    throw new Error(`Invalid EPUB: OPF file not found (${opfPath}).`);
  }
  const opfXml = await readBoundedText(opfFile, EPUB_SECURITY_LIMITS.maxXmlBytes, opfPath);
  const opfDoc = xmlParser.parse(opfXml) as Record<string, unknown>;
  const pkg = opfDoc['package'] as Record<string, unknown> | undefined;
  const metadata = pkg?.['metadata'] as Record<string, unknown> | undefined;
  const manifestObj = pkg?.['manifest'] as Record<string, unknown> | undefined;
  const spineObj = pkg?.['spine'] as Record<string, unknown> | undefined;

  const titleNode = asArray(metadata?.['dc:title'] as unknown)[0];
  const creatorNode = asArray(metadata?.['dc:creator'] as unknown)[0];
  const langNode = asArray(metadata?.['dc:language'] as unknown)[0];

  const title = getTextValue(titleNode) || 'Untitled EPUB';
  const author = getTextValue(creatorNode);
  const language = normalizeLanguage(getTextValue(langNode) || 'en');

  const ppd =
    typeof spineObj?.['@_page-progression-direction'] === 'string'
      ? spineObj['@_page-progression-direction'].toLowerCase()
      : '';
  const direction: 'ltr' | 'rtl' =
    ppd === 'rtl' || language === 'ur' || language === 'ar' ? 'rtl' : 'ltr';

  const manifestItems = asArray(
    manifestObj?.['item'] as Record<string, unknown> | Record<string, unknown>[] | undefined
  );
  const manifestById = new Map<string, { href: string; mediaType: string }>();
  const mimeByResolvedPath = new Map<string, string>();
  const opfDir = getDirname(opfPath);

  for (const item of manifestItems) {
    const id = typeof item['@_id'] === 'string' ? item['@_id'] : '';
    const href = typeof item['@_href'] === 'string' ? item['@_href'] : '';
    const mediaType = typeof item['@_media-type'] === 'string' ? item['@_media-type'] : '';
    if (id && href && !/^https?:/i.test(href)) {
      manifestById.set(id, { href, mediaType });
      try {
        mimeByResolvedPath.set(resolveZipPath(opfDir, href), mediaType);
      } catch {
        // Ignore malformed manifest entries not referenced in spine
      }
    }
  }

  const spineRefs = asArray(
    spineObj?.['itemref'] as Record<string, unknown> | Record<string, unknown>[] | undefined
  );

  const imageDataUriCache = new Map<string, string>();
  let totalImageBytes = 0;
  let embeddedImagesCount = 0;
  let skippedExternalImagesCount = 0;
  const warnings: string[] = [];

  async function resolveEmbeddedImageDataUri(chapterDir: string, rawSrc: string): Promise<string | null> {
    const resolvedPath = resolveZipPath(chapterDir, rawSrc);
    const cached = imageDataUriCache.get(resolvedPath);
    if (cached) {
      return cached;
    }
    const zipEntry = zip.file(resolvedPath);
    if (!zipEntry) {
      return null;
    }
    const mime = getMimeForImagePath(resolvedPath, mimeByResolvedPath.get(resolvedPath));
    if (!mime) {
      return null;
    }
    const remainingImg = Math.min(
      EPUB_SECURITY_LIMITS.maxSingleImageBytes,
      EPUB_SECURITY_LIMITS.maxTotalImageBytes - totalImageBytes,
      EPUB_SECURITY_LIMITS.maxTotalArchiveUncompressedBytes - totalArchiveBytes
    );
    if (remainingImg <= 0) {
      warnings.push(`Skipped image (budget reached): ${resolvedPath}`);
      return null;
    }

    if (mime === 'image/svg+xml') {
      const rawSvgBytes = await readZipEntryBoundedBytes(zipEntry, remainingImg, resolvedPath);
      totalArchiveBytes += rawSvgBytes.byteLength;
      const safeSvg = sanitizeSvgContent(bytesToUtf8(rawSvgBytes));
      totalImageBytes += rawSvgBytes.byteLength;
      const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(safeSvg)}`;
      imageDataUriCache.set(resolvedPath, uri);
      embeddedImagesCount += 1;
      return uri;
    }

    const bytes = await readZipEntryBoundedBytes(zipEntry, remainingImg, resolvedPath);
    totalArchiveBytes += bytes.byteLength;
    totalImageBytes += bytes.byteLength;
    const b64 = bytesToBase64(bytes);
    const uri = `data:${mime};base64,${b64}`;
    imageDataUriCache.set(resolvedPath, uri);
    embeddedImagesCount += 1;
    return uri;
  }

  async function inlineChapterImages(html: string, chapterDir: string): Promise<string> {
    const imgRegex = /<img\b([^>]*?)\bsrc\s*=\s*("|\')([^"']+)\2([^>]*?)\/?>/gi;
    const matches = [...html.matchAll(imgRegex)];
    if (matches.length === 0) {
      return html;
    }

    let output = '';
    let cursor = 0;

    for (const match of matches) {
      const fullMatch = match[0];
      const matchIndex = match.index ?? 0;
      const beforeSrc = match[1] ?? '';
      const rawSrc = (match[3] ?? '').trim();
      const afterSrc = match[4] ?? '';
      output += html.slice(cursor, matchIndex);
      cursor = matchIndex + fullMatch.length;

      const altMatch = `${beforeSrc} ${afterSrc}`.match(/\balt\s*=\s*("|\')([^"']*)\1/i);
      const altText = altMatch?.[2]?.trim() || 'Illustration';

      // Preserve already-safe data:image/ URIs (non-HTML)
      if (/^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(rawSrc)) {
        output += fullMatch;
        continue;
      }

      // External network image: NEVER silently delete book content — show explicit offline note
      if (/^https?:\/\//i.test(rawSrc)) {
        skippedExternalImagesCount += 1;
        output += `<span class="iqra-offline-media">[Image unavailable offline: ${escapeHtmlAttr(altText)}]</span>`;
        continue;
      }

      try {
        const dataUri = await resolveEmbeddedImageDataUri(chapterDir, rawSrc);
        if (dataUri) {
          output += `<img${beforeSrc}src="${dataUri}"${afterSrc} />`;
        } else {
          output += `<span class="iqra-offline-media">[Embedded image could not be loaded: ${escapeHtmlAttr(altText)}]</span>`;
        }
      } catch {
        warnings.push(`Blocked unsafe image reference: ${rawSrc}`);
        output += `<span class="iqra-offline-media">[Blocked unsafe image reference: ${escapeHtmlAttr(altText)}]</span>`;
      }
    }

    output += html.slice(cursor);
    return output;
  }

  const chapters: EpubChapter[] = [];
  for (let i = 0; i < spineRefs.length; i += 1) {
    const ref = spineRefs[i];
    const idref = typeof ref?.['@_idref'] === 'string' ? ref['@_idref'] : '';
    const linear = typeof ref?.['@_linear'] === 'string' ? ref['@_linear'] : 'yes';
    if (!idref || linear === 'no') {
      continue;
    }
    const item = manifestById.get(idref);
    if (!item) {
      continue;
    }
    let resolvedPath: string;
    try {
      resolvedPath = resolveZipPath(opfDir, item.href);
    } catch {
      warnings.push(`Blocked unsafe spine href: ${item.href}`);
      continue;
    }
    const chapterFile = zip.file(resolvedPath);
    if (!chapterFile) {
      continue;
    }
    const rawHtml = await readBoundedText(
      chapterFile,
      EPUB_SECURITY_LIMITS.maxChapterBytes,
      resolvedPath
    );
    const sanitized = sanitizeChapterHtml(rawHtml);
    if (!sanitized) {
      continue;
    }
    const withImages = await inlineChapterImages(sanitized, getDirname(resolvedPath));
    const idx = chapters.length;
    chapters.push({
      index: idx,
      href: item.href,
      zipPath: resolvedPath,
      title: extractChapterTitle(withImages, idx),
      html: withImages,
      spineId: idref,
      cfiBase: buildEpubCfi(idx),
    });
  }

  if (chapters.length === 0) {
    throw new Error('This EPUB contains no readable chapters.');
  }

  return {
    title,
    author,
    language,
    direction,
    chapters,
    embeddedImagesCount,
    skippedExternalImagesCount,
    warnings,
  };
}
