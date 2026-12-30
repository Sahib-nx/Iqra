import JSZip from 'jszip';

import { computeRetryDelayMs, describeSyncState } from '@/data/sync/outbox';
import {
  buildEpubCfi,
  isValidEpubCfi,
  parseEpubCfi,
  parseEpubFromBase64,
  resolveZipPath,
  sanitizeChapterHtml,
  sanitizeSvgContent,
} from '@/features/reader/epubParser';
import { buildEpubChapterHtml, buildOfflinePdfShellHtml } from '@/features/reader/readerHtml';
import { formatFileSize, inferBookFormat, inferTitleFromFileName } from '@/services/bookStorage';

describe('EPUB CFI 1.1 compliance', () => {
  it('builds and parses official W3C/IDPF EPUB CFI 1.1 strings', () => {
    expect(buildEpubCfi(0)).toBe('epubcfi(/6/2!/4)');
    expect(buildEpubCfi(2, [4, 2, 1], 14)).toBe('epubcfi(/6/6!/4/4/2/1:14)');

    expect(parseEpubCfi('epubcfi(/6/6!/4/4/2/1:14)')).toEqual({
      spineIndex: 2,
      steps: [4, 2, 1],
      charOffset: 14,
    });
    expect(parseEpubCfi('epubcfi(/6/4!/4/6)')).toEqual({
      spineIndex: 1,
      steps: [6],
      charOffset: null,
    });
  });

  it('rejects non-spec legacy @ scroll ratios, odd spine steps, and invalid offsets', () => {
    expect(isValidEpubCfi('epubcfi(/6/2!/4@45.6)')).toBe(false);
    expect(isValidEpubCfi('epubcfi(/6/3!/4/2)')).toBe(false); // odd spine step
    expect(isValidEpubCfi('epubcfi(/6/2!/4/2:10)')).toBe(false); // offset on element step
    expect(isValidEpubCfi('epubcfi(/6/2!/4/1/2)')).toBe(false); // odd intermediate step
    expect(isValidEpubCfi('invalid')).toBe(false);
  });
});

describe('EPUB security, sanitization & embedded images', () => {
  it('blocks zip-slip traversal, absolute paths, null bytes, backslashes, and URL schemes', () => {
    expect(() => resolveZipPath('OEBPS', '../../etc/passwd')).toThrow();
    expect(() => resolveZipPath('OEBPS', '/etc/passwd')).toThrow();
    expect(() => resolveZipPath('OEBPS', '..\\secret.txt')).toThrow();
    expect(() => resolveZipPath('OEBPS', 'ch1.xhtml\0.png')).toThrow();
    expect(() => resolveZipPath('OEBPS', 'file:///etc/passwd')).toThrow();
    expect(() => resolveZipPath('OEBPS', 'https://evil.example/a.png')).toThrow();
    expect(() => resolveZipPath('OEBPS', 'javascript:alert(1)')).toThrow();
    expect(resolveZipPath('OEBPS/Text', '../ch2.xhtml#sec1')).toBe('OEBPS/ch2.xhtml');
  });

  it('strips scripts, meta refresh, event handlers, CSS url() remote fetches, and dangerous schemes', () => {
    const dirty = `
      <html><head><meta http-equiv="refresh" content="0;url=https://evil.example"/></head>
      <body>
        <h1>Chapter One</h1>
        <script>alert('xss')</script>
        <p onclick="evil()" style="background:url('https://evil.example/bg.png')">
          Salam <a href="javascript:alert(1)">bad</a>
          <a href="file:///etc/passwd">local</a>
        </p>
        <img srcset="https://evil.example/1x.png 1x" src="https://evil.example/img.png" alt="Map" />
        <iframe src="https://evil.example"></iframe>
        <foreignObject><div onclick="x()">y</div></foreignObject>
        <p>Safe text</p>
      </body></html>
    `;
    const clean = sanitizeChapterHtml(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<meta');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('javascript:');
    expect(clean).not.toContain('file:///');
    expect(clean).not.toContain('<iframe');
    expect(clean).not.toContain('<foreignObject');
    expect(clean).not.toContain('srcset=');
    expect(clean).not.toContain("url('https://evil.example/bg.png')");
    expect(clean).toContain('<h1>Chapter One</h1>');
    expect(clean).toContain('Safe text');
  });

  it('sanitizes embedded SVG illustrations', () => {
    const dirtySvg =
      '<svg xmlns="http://www.w3.org/2000/svg" onload="evil()"><script>bad()</script><foreignObject>x</foreignObject><circle cx="10" cy="10" r="5" /></svg>';
    const safeSvg = sanitizeSvgContent(dirtySvg);
    expect(safeSvg).not.toContain('<script');
    expect(safeSvg).not.toContain('onload');
    expect(safeSvg).not.toContain('<foreignObject');
    expect(safeSvg).toContain('<circle');
  });

  it('inlines embedded PNG images and replaces external URLs visibly without silently dropping them', async () => {
    const zip = new JSZip();
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2eoAAAAASUVORK5CYII=';

    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`
    );
    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
      <package version="3.0" xmlns="http://www.idpf.org/2007/opf">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>سیرت النبی</dc:title>
          <dc:creator>Sample Author</dc:creator>
          <dc:language>ur</dc:language>
        </metadata>
        <manifest>
          <item id="ch1" href="Text/ch1.xhtml" media-type="application/xhtml+xml"/>
          <item id="img1" href="Images/map.png" media-type="image/png"/>
        </manifest>
        <spine page-progression-direction="rtl">
          <itemref idref="ch1"/>
        </spine>
      </package>`
    );
    zip.file('OEBPS/Images/map.png', tinyPngBase64, { base64: true });
    zip.file(
      'OEBPS/Text/ch1.xhtml',
      `<html><body>
        <h1>پہلا باب</h1>
        <p>اقرأ — پڑھنے اور سیکھنے کا پرامن ساتھی</p>
        <img src="../Images/map.png" alt="Historical Map" />
        <img src="https://remote.example/pic.jpg" alt="Remote Diagram" />
        <script>bad()</script>
      </body></html>`
    );

    const b64 = await zip.generateAsync({ type: 'base64' });
    const parsed = await parseEpubFromBase64(b64);

    expect(parsed.title).toBe('سیرت النبی');
    expect(parsed.language).toBe('ur');
    expect(parsed.direction).toBe('rtl');
    expect(parsed.embeddedImagesCount).toBe(1);
    expect(parsed.skippedExternalImagesCount).toBe(1);
    expect(parsed.chapters[0]?.cfiBase).toBe('epubcfi(/6/2!/4)');
    expect(parsed.chapters[0]?.html).toContain('data:image/png;base64,');
    expect(parsed.chapters[0]?.html).toContain('[Image unavailable offline: Remote Diagram]');
    expect(parsed.chapters[0]?.html).not.toContain('<script');
  });

  it('rejects EPUB archives containing malicious zip-slip entry names', async () => {
    const zip = new JSZip();
    zip.file('../evil.txt', 'boom');
    const b64 = await zip.generateAsync({ type: 'base64' });
    await expect(parseEpubFromBase64(b64)).rejects.toThrow(/malicious archive entry path/i);
  });
});

describe('offline reader HTML builders', () => {
  it('escapes highlights safely and includes CFI restoration & Urdu Nastaliq/Naskh fonts', () => {
    const nastaliqHtml = buildEpubChapterHtml({
      spineIndex: 0,
      chapterHtml: '<p>اقرأ</p>',
      direction: 'rtl',
      language: 'ur',
      paperTheme: 'canvas',
      urduScript: 'nastaliq',
      fontSize: 18,
      lineHeightMultiplier: 1.6,
      initialSteps: [2, 1],
      initialCharOffset: 4,
      highlights: [{ id: 'h1', text: 'اقرأ</script>', color: 'brass' }],
    });
    expect(nastaliqHtml).toContain("default-src 'none'");
    expect(nastaliqHtml).toContain('IqraUrduNastaliq');
    expect(nastaliqHtml).toContain('\\u003c/script>');
    expect(nastaliqHtml).toContain('restorePosition');
    expect(nastaliqHtml).toContain('nodeToCfi');

    const naskhHtml = buildEpubChapterHtml({
      spineIndex: 0,
      chapterHtml: '<p>اقرأ</p>',
      direction: 'rtl',
      language: 'ur',
      paperTheme: 'dark',
      urduScript: 'naskh',
      fontSize: 18,
      lineHeightMultiplier: 1.5,
    });
    expect(naskhHtml).toContain('IqraUrduNaskh');
    expect(naskhHtml).not.toContain('https://');
  });

  it('generates PDF shell with live setTheme, cancel, destroy, and zero CDN requests', () => {
    const html = buildOfflinePdfShellHtml('sepia');
    expect(html).toContain("default-src 'none'");
    expect(html).toContain('#EFE6D2');
    expect(html).toContain('setTheme:');
    expect(html).toContain('destroy:');
    expect(html).toContain('activeRenderTask.cancel');
    expect(html).not.toContain('cdnjs');
    expect(html).not.toContain('https://');
  });
});

describe('book storage helpers & sync outbox', () => {
  it('infers formats, titles, and sizes cleanly', () => {
    expect(inferBookFormat('Al-Raheeq.PDF', undefined)).toBe('pdf');
    expect(inferBookFormat('seerah.epub', 'application/epub+zip')).toBe('epub');
    expect(inferBookFormat('notes.txt', 'text/plain')).toBeNull();
    expect(inferTitleFromFileName('stories_of-prophets.epub')).toBe('stories of prophets');
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toBe('2 KB');
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2.0 MB');
  });

  it('computes bounded exponential backoff with jitter and sync labels', () => {
    expect(computeRetryDelayMs(0, 0)).toBe(1000);
    expect(computeRetryDelayMs(1, 0)).toBe(2000);
    expect(computeRetryDelayMs(2, 1)).toBe(5000);
    expect(computeRetryDelayMs(50, 1)).toBeLessThanOrEqual(5 * 60 * 1000);
    expect(describeSyncState('local_only')).toBe('Local guest mode');
    expect(describeSyncState('offline')).toBe('Offline — saved locally');
  });
});
