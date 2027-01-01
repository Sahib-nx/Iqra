import * as Crypto from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as LegacyFileSystem from 'expo-file-system/legacy';

import { logDebug } from '@/core/logger';
import type { BookFormat } from '@/domain/models';

const BOOKS_DIR_NAME = 'iqra-books';
export const MAX_IMPORT_SIZE_BYTES = 1000 * 1024 * 1024; // 1000 MB (~1 GB) limit for PDF and EPUB
const CHECKSUM_SIZE_LIMIT_BYTES = 10 * 1024 * 1024; // 10 MB to keep import fast

export type BookImportErrorStage = 'picker' | 'format' | 'copy' | 'validation' | 'storage';

export class BookImportError extends Error {
  readonly stage: BookImportErrorStage;
  readonly uriScheme: string;
  readonly format: 'pdf' | 'epub' | 'unknown';
  readonly causeMessage: string | null;

  constructor(params: {
    message: string;
    stage: BookImportErrorStage;
    uriScheme: string;
    format?: 'pdf' | 'epub' | 'unknown';
    causeMessage?: string | null;
  }) {
    super(params.message);
    this.name = 'BookImportError';
    this.stage = params.stage;
    this.uriScheme = params.uriScheme;
    this.format = params.format ?? 'unknown';
    this.causeMessage = params.causeMessage ?? null;
  }
}

export interface DocumentPickerAssetLike {
  uri: string;
  name: string;
  mimeType?: string;
  size?: number;
}

export interface PickedBookFile {
  localUri: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  checksum: string;
  format: 'pdf' | 'epub';
  inferredTitle: string;
}

export interface ImportAssetDeps {
  ensureBooksDir: () => string;
  generateId: () => string;
  buildDestUri: (dirUri: string, fileName: string) => string;
  copyPrimary: (sourceUri: string, destUri: string) => Promise<void>;
  copyFallback: (sourceUri: string, destUri: string) => Promise<void>;
  statDest: (destUri: string) => { exists: boolean; size: number };
  deleteQuietly: (destUri: string) => void;
  computeChecksum: (destUri: string, sizeBytes: number) => Promise<string>;
}

export function getUriScheme(uri: string): string {
  const match = uri.trim().match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//);
  return match?.[1]?.toLowerCase() ?? 'unknown';
}

function formatCause(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message.trim();
  }
  if (typeof err === 'string' && err.trim().length > 0) {
    return err.trim();
  }
  return 'Unknown native file error';
}

/**
 * Ensures file:// URIs encode spaces/Unicode safely while leaving content://
 * URIs untouched (Android ContentResolver expects the original opaque URI).
 */
export function normalizeSourceUri(rawUri: string): string {
  const trimmed = rawUri.trim();
  if (getUriScheme(trimmed) !== 'file') {
    return trimmed;
  }
  try {
    return encodeURI(decodeURI(trimmed));
  } catch {
    return trimmed;
  }
}

function getBooksDirectory(): Directory {
  const dir = new Directory(Paths.document, BOOKS_DIR_NAME);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function sanitizeFileName(name: string, format: 'pdf' | 'epub'): string {
  const base = name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.+/g, '.').slice(0, 72);
  const ext = `.${format}`;
  const cleaned = base && base !== '.' ? base : `book${ext}`;
  return cleaned.toLowerCase().endsWith(ext) ? cleaned : `${cleaned}${ext}`;
}

export function inferBookFormat(
  fileName: string,
  mimeType: string | undefined
): 'pdf' | 'epub' | null {
  const lowerName = fileName.toLowerCase();
  const lowerMime = (mimeType ?? '').toLowerCase();
  if (lowerName.endsWith('.pdf') || lowerMime === 'application/pdf') {
    return 'pdf';
  }
  if (
    lowerName.endsWith('.epub') ||
    lowerMime === 'application/epub+zip' ||
    ((lowerMime === 'application/octet-stream' || lowerMime === 'application/zip') &&
      lowerName.endsWith('.epub'))
  ) {
    return 'epub';
  }
  return null;
}

export function inferTitleFromFileName(fileName: string): string {
  return (
    fileName
      .replace(/\.(pdf|epub)$/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Untitled Book'
  );
}

const defaultImportDeps: ImportAssetDeps = {
  ensureBooksDir: () => getBooksDirectory().uri,
  generateId: () => Crypto.randomUUID(),
  buildDestUri: (_dirUri, fileName) => {
    const dir = getBooksDirectory();
    return new File(dir, fileName).uri;
  },
  copyPrimary: async (sourceUri, destUri) => {
    const sourceFile = new File(sourceUri);
    const destFile = new File(destUri);
    await sourceFile.copy(destFile, { overwrite: true });
  },
  copyFallback: async (sourceUri, destUri) => {
    await LegacyFileSystem.copyAsync({ from: sourceUri, to: destUri });
  },
  statDest: (destUri) => {
    const destFile = new File(destUri);
    return { exists: destFile.exists, size: destFile.size || 0 };
  },
  deleteQuietly: (destUri) => {
    deleteLocalBookFile(destUri);
  },
  computeChecksum: async (destUri, sizeBytes) => {
    if (sizeBytes > CHECKSUM_SIZE_LIMIT_BYTES) {
      return '';
    }
    const destFile = new File(destUri);
    const b64 = await destFile.base64();
    return Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      b64.slice(0, 262144)
    );
  },
};

/**
 * Pure, testable import pipeline for both PDF and EPUB assets.
 *
 * Root-cause fix:
 * - Does NOT call `new File(sourceUri).exists` before copying. On Android inside
 *   Expo Go, `DocumentPicker` with `copyToCacheDirectory: true` writes to
 *   `context.cacheDir/DocumentPicker/...` which fails Expo Go's scoped
 *   `FilePermissionService` check and silently reports `exists === false`.
 * - Streams directly from the Android `content://` URI (`copyToCacheDirectory: false`)
 *   into our app-owned `Paths.document/iqra-books/` sandbox in a single copy,
 *   with a legacy `copyAsync` fallback for quirky OEM providers.
 * - Validates `exists` and `size` ONLY on the app-owned destination file,
 *   cleans up partial files, and surfaces actionable error details.
 */
export async function importBookAsset(
  asset: DocumentPickerAssetLike,
  deps: ImportAssetDeps = defaultImportDeps
): Promise<PickedBookFile> {
  const uriScheme = getUriScheme(asset.uri);
  const format = inferBookFormat(asset.name, asset.mimeType);

  if (!format) {
    throw new BookImportError({
      stage: 'format',
      uriScheme,
      format: 'unknown',
      message: `Unsupported file type ("${asset.name}"). Please select a PDF or EPUB file.`,
    });
  }

  if (typeof asset.size === 'number' && asset.size > MAX_IMPORT_SIZE_BYTES) {
    throw new BookImportError({
      stage: 'validation',
      uriScheme,
      format,
      message: `File is ${formatFileSize(asset.size)}, exceeding the 1000 MB local import limit.`,
    });
  }

  const normalizedSourceUri = normalizeSourceUri(asset.uri);
  let destUri = '';

  try {
    const dirUri = deps.ensureBooksDir();
    const uniqueName = `${deps.generateId().slice(0, 8)}-${sanitizeFileName(asset.name, format)}`;
    destUri = deps.buildDestUri(dirUri, uniqueName);
  } catch (err: unknown) {
    throw new BookImportError({
      stage: 'storage',
      uriScheme,
      format,
      causeMessage: formatCause(err),
      message: `Could not prepare local library storage: ${formatCause(err)}`,
    });
  }

  let primaryError: unknown = null;
  let copied = false;

  try {
    await deps.copyPrimary(normalizedSourceUri, destUri);
    copied = true;
  } catch (err: unknown) {
    primaryError = err;
    logDebug('BookImport', 'Primary copy failed, trying legacy fallback', {
      uriScheme,
      format,
      reason: formatCause(err),
    });
  }

  if (!copied) {
    try {
      await deps.copyFallback(normalizedSourceUri, destUri);
      copied = true;
    } catch (fallbackErr: unknown) {
      deps.deleteQuietly(destUri);
      const primaryReason = formatCause(primaryError);
      const fallbackReason = formatCause(fallbackErr);
      throw new BookImportError({
        stage: 'copy',
        uriScheme,
        format,
        causeMessage: `${primaryReason} | fallback: ${fallbackReason}`,
        message: `Could not copy the selected ${format.toUpperCase()} (${uriScheme}:// URI). Primary: ${primaryReason}. Fallback: ${fallbackReason}. Try moving the file to Downloads and selecting it again.`,
      });
    }
  }

  let stat: { exists: boolean; size: number };
  try {
    stat = deps.statDest(destUri);
  } catch (err: unknown) {
    deps.deleteQuietly(destUri);
    throw new BookImportError({
      stage: 'validation',
      uriScheme,
      format,
      causeMessage: formatCause(err),
      message: `Copied ${format.toUpperCase()} could not be verified in local storage: ${formatCause(err)}`,
    });
  }

  if (!stat.exists) {
    deps.deleteQuietly(destUri);
    throw new BookImportError({
      stage: 'validation',
      uriScheme,
      format,
      message: `Import failed: the copied ${format.toUpperCase()} file was not found in app storage (source: ${uriScheme}://).`,
    });
  }

  const sizeBytes = stat.size || asset.size || 0;
  if (sizeBytes <= 0) {
    deps.deleteQuietly(destUri);
    throw new BookImportError({
      stage: 'validation',
      uriScheme,
      format,
      message: `The selected ${format.toUpperCase()} file is empty (0 bytes) or could not be read from its provider (${uriScheme}://).`,
    });
  }

  if (sizeBytes > MAX_IMPORT_SIZE_BYTES) {
    deps.deleteQuietly(destUri);
    throw new BookImportError({
      stage: 'validation',
      uriScheme,
      format,
      message: `File is ${formatFileSize(sizeBytes)}, exceeding the 1000 MB local import limit.`,
    });
  }

  let checksum = '';
  try {
    checksum = await deps.computeChecksum(destUri, sizeBytes);
  } catch (err: unknown) {
    // Non-fatal: reading still works cleanly without checksum
    logDebug('BookImport', 'Checksum skipped after error', {
      format,
      reason: formatCause(err),
    });
  }

  return {
    localUri: destUri,
    fileName: asset.name,
    mimeType:
      asset.mimeType ?? (format === 'pdf' ? 'application/pdf' : 'application/epub+zip'),
    sizeBytes,
    checksum,
    format,
    inferredTitle: inferTitleFromFileName(asset.name),
  };
}

export async function pickAndImportBookFile(): Promise<PickedBookFile | null> {
  let result: DocumentPicker.DocumentPickerResult;
  try {
    result = await DocumentPicker.getDocumentAsync({
      // Include octet-stream / zip so OEM Android file managers never grey out valid .epub files;
      // inferBookFormat() strictly rejects anything that is not PDF or EPUB.
      type: [
        'application/pdf',
        'application/epub+zip',
        'application/zip',
        'application/octet-stream',
      ],
      // Single-copy directly from Android content:// URI into app-owned Paths.document/iqra-books/
      // (avoids Expo Go FilePermissionService rejection on context.cacheDir/DocumentPicker/...).
      copyToCacheDirectory: false,
      multiple: false,
    });
  } catch (err: unknown) {
    throw new BookImportError({
      stage: 'picker',
      uriScheme: 'unknown',
      causeMessage: formatCause(err),
      message: `Could not open the system document picker: ${formatCause(err)}`,
    });
  }

  if (result.canceled) {
    return null;
  }

  const asset = result.assets[0];
  if (!asset) {
    throw new BookImportError({
      stage: 'picker',
      uriScheme: 'unknown',
      message: 'The document picker returned no file. Please try again.',
    });
  }

  return importBookAsset(asset);
}

export async function readLocalBookBase64(localUri: string): Promise<string> {
  const file = new File(localUri);
  if (!file.exists) {
    throw new Error('Local book file is missing from device storage.');
  }
  return file.base64();
}

export function deleteLocalBookFile(localUri: string | null | undefined): void {
  if (!localUri) {
    return;
  }
  try {
    const file = new File(localUri);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Best-effort cleanup; DB soft-delete still succeeds
  }
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) {
    return '';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatLabel(format: BookFormat): string {
  if (format === 'pdf') return 'PDF';
  if (format === 'epub') return 'EPUB';
  return 'PHYSICAL';
}
