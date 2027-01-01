import {
  BookImportError,
  getUriScheme,
  importBookAsset,
  inferBookFormat,
  normalizeSourceUri,
  type ImportAssetDeps,
} from '@/services/bookStorage';

function createMockDeps(overrides: Partial<ImportAssetDeps> = {}): ImportAssetDeps {
  return {
    ensureBooksDir: () => 'file:///data/user/0/host.exp.exponent/files/iqra-books',
    generateId: () => '12345678-abcd-4000-8000-000000000001',
    buildDestUri: (dir, name) => `${dir}/${name}`,
    copyPrimary: jest.fn(async () => undefined),
    copyFallback: jest.fn(async () => undefined),
    statDest: () => ({ exists: true, size: 1024 * 42 }),
    deleteQuietly: jest.fn(),
    computeChecksum: jest.fn(async () => 'sha256-test'),
    ...overrides,
  };
}

describe('Android PDF & EPUB import pipeline regression tests', () => {
  it('detects URI schemes and safely encodes spaces/Unicode only on file:// URIs', () => {
    expect(getUriScheme('content://com.android.providers.downloads.documents/document/42')).toBe(
      'content'
    );
    expect(getUriScheme('file:///storage/emulated/0/Download/Al%20Raheeq.pdf')).toBe('file');
    expect(
      normalizeSourceUri('content://com.android.providers.downloads.documents/document/msf%3A42')
    ).toBe('content://com.android.providers.downloads.documents/document/msf%3A42');
    expect(normalizeSourceUri('file:///cache/My Book سیرت.pdf')).toBe(
      'file:///cache/My%20Book%20%D8%B3%DB%8C%D8%B1%D8%AA.pdf'
    );
  });

  it('accepts PDF and EPUB served as application/octet-stream or application/zip', () => {
    expect(inferBookFormat('book.pdf', 'application/pdf')).toBe('pdf');
    expect(inferBookFormat('seerah.epub', 'application/octet-stream')).toBe('epub');
    expect(inferBookFormat('seerah.epub', 'application/zip')).toBe('epub');
    expect(inferBookFormat('notes.txt', 'text/plain')).toBeNull();
  });

  it('imports a locally downloaded Android content:// PDF directly without pre-checking sourceFile.exists', async () => {
    const deps = createMockDeps();
    const result = await importBookAsset(
      {
        uri: 'content://com.android.providers.downloads.documents/document/msf%3A108',
        name: 'Al Raheeq Al Makhtum.pdf',
        mimeType: 'application/pdf',
        size: 1024 * 42,
      },
      deps
    );

    expect(result.format).toBe('pdf');
    expect(result.inferredTitle).toBe('Al Raheeq Al Makhtum');
    expect(result.localUri).toContain('file:///data/user/0/host.exp.exponent/files/iqra-books/');
    expect(result.localUri.endsWith('.pdf')).toBe(true);
    expect(deps.copyPrimary).toHaveBeenCalledTimes(1);
    expect(deps.copyFallback).not.toHaveBeenCalled();
    expect(deps.deleteQuietly).not.toHaveBeenCalled();
  });

  it('imports an Android content:// EPUB served as octet-stream with Urdu filename', async () => {
    const deps = createMockDeps({ statDest: () => ({ exists: true, size: 512_000 }) });
    const result = await importBookAsset(
      {
        uri: 'content://com.android.externalstorage.documents/document/primary%3ADownload%2Fbook.epub',
        name: 'سیرت النبی.epub',
        mimeType: 'application/octet-stream',
        size: 512_000,
      },
      deps
    );

    expect(result.format).toBe('epub');
    expect(result.localUri.endsWith('.epub')).toBe(true);
    expect(deps.copyPrimary).toHaveBeenCalledTimes(1);
  });

  it('falls back to legacy copyAsync when primary File.copy throws on a quirky Android provider', async () => {
    const deps = createMockDeps({
      copyPrimary: jest.fn(async () => {
        throw new Error('Permission denied on primary adapter');
      }),
    });

    const result = await importBookAsset(
      {
        uri: 'content://com.oem.files/doc/99',
        name: 'sample.pdf',
        mimeType: 'application/pdf',
        size: 4096,
      },
      deps
    );

    expect(result.format).toBe('pdf');
    expect(deps.copyPrimary).toHaveBeenCalledTimes(1);
    expect(deps.copyFallback).toHaveBeenCalledTimes(1);
  });

  it('surfaces BOTH primary and fallback exceptions with URI scheme & cleans up partial file on total copy failure', async () => {
    const deps = createMockDeps({
      copyPrimary: jest.fn(async () => {
        throw new Error('Primary EACCES');
      }),
      copyFallback: jest.fn(async () => {
        throw new Error('Fallback SecurityException');
      }),
    });

    try {
      await importBookAsset(
        {
          uri: 'content://com.example.cloud/doc/7',
          name: 'locked.epub',
          mimeType: 'application/epub+zip',
          size: 2048,
        },
        deps
      );
      throw new Error('Expected BookImportError');
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(BookImportError);
      const importErr = err as BookImportError;
      expect(importErr.stage).toBe('copy');
      expect(importErr.uriScheme).toBe('content');
      expect(importErr.format).toBe('epub');
      expect(importErr.message).toContain('Primary EACCES');
      expect(importErr.message).toContain('Fallback SecurityException');
      expect(importErr.message).toContain('content://');
      expect(deps.deleteQuietly).toHaveBeenCalledTimes(1);
    }
  });

  it('cleans up destination file and reports validation error when copied file is 0 bytes or missing', async () => {
    const depsEmpty = createMockDeps({ statDest: () => ({ exists: true, size: 0 }) });
    await expect(
      importBookAsset(
        { uri: 'content://downloads/1', name: 'empty.pdf', mimeType: 'application/pdf' },
        depsEmpty
      )
    ).rejects.toThrow(/empty \(0 bytes\)/i);
    expect(depsEmpty.deleteQuietly).toHaveBeenCalledTimes(1);

    const depsMissing = createMockDeps({ statDest: () => ({ exists: false, size: 0 }) });
    await expect(
      importBookAsset(
        { uri: 'content://downloads/2', name: 'ghost.epub', mimeType: 'application/epub+zip' },
        depsMissing
      )
    ).rejects.toThrow(/not found in app storage/i);
    expect(depsMissing.deleteQuietly).toHaveBeenCalledTimes(1);
  });

  it('allows large PDF and EPUB files up to 1000 MB (e.g. 570 MB)', async () => {
    const pdfDeps = createMockDeps({
      statDest: () => ({ exists: true, size: 570 * 1024 * 1024 }),
    });
    const pdfRes = await importBookAsset(
      {
        uri: 'content://downloads/sealed-nectar',
        name: 'the-sealed-nectar.pdf',
        mimeType: 'application/pdf',
        size: 570 * 1024 * 1024,
      },
      pdfDeps
    );
    expect(pdfRes.format).toBe('pdf');
    expect(pdfRes.sizeBytes).toBe(570 * 1024 * 1024);

    const epubDeps = createMockDeps({
      statDest: () => ({ exists: true, size: 570 * 1024 * 1024 }),
    });
    const epubRes = await importBookAsset(
      {
        uri: 'content://downloads/large-epub',
        name: 'illustrated-seerah.epub',
        mimeType: 'application/epub+zip',
        size: 570 * 1024 * 1024,
      },
      epubDeps
    );
    expect(epubRes.format).toBe('epub');
    expect(epubRes.sizeBytes).toBe(570 * 1024 * 1024);
  });

  it('rejects oversized files (>1000 MB) before even copying', async () => {
    const deps = createMockDeps();
    await expect(
      importBookAsset(
        {
          uri: 'content://downloads/huge',
          name: 'huge.pdf',
          mimeType: 'application/pdf',
          size: 1050 * 1024 * 1024,
        },
        deps
      )
    ).rejects.toThrow(/1000 MB/);
    expect(deps.copyPrimary).not.toHaveBeenCalled();
  });
});
