import { JSDOM } from 'jsdom';
import JSZip from 'jszip';

import {
  EPUB_SECURITY_LIMITS,
  parseEpubCfi,
  parseEpubFromBase64,
} from '@/features/reader/epubParser';
import { buildEpubChapterHtml, buildOfflinePdfShellHtml } from '@/features/reader/readerHtml';

interface EpubApi {
  nodeToCfi: (node: Node, charOffset?: number) => string;
  resolveCfiToPoint: (
    steps: number[],
    charOffset: number | null
  ) => Node | { node: Node; offset: number } | null;
}

interface PdfApi {
  setHighlights: (byPageMap: Record<string, { id: string; text: string; color: string }[]>) => void;
  setTheme: (
    bg: string,
    text: string,
    muted: string,
    border: string,
    hBrass?: string,
    hEmerald?: string,
    hNeutral?: string
  ) => void;
}

function createExecutedDom(html: string): JSDOM {
  return new JSDOM(html, { runScripts: 'dangerously' });
}

async function buildRealIllustratedUrduEpub(): Promise<string> {
  const zip = new JSZip();
  const pngB64 =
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
        <dc:title>کتاب السیرۃ</dc:title>
        <dc:creator>Test Scholar</dc:creator>
        <dc:language>ur</dc:language>
      </metadata>
      <manifest>
        <item id="ch1" href="Text/ch1.xhtml" media-type="application/xhtml+xml"/>
        <item id="ch2" href="Text/ch2.xhtml" media-type="application/xhtml+xml"/>
        <item id="fig1" href="Images/fig1.png" media-type="image/png"/>
      </manifest>
      <spine page-progression-direction="rtl">
        <itemref idref="ch1"/>
        <itemref idref="ch2"/>
      </spine>
    </package>`
  );
  zip.file('OEBPS/Images/fig1.png', pngB64, { base64: true });
  zip.file(
    'OEBPS/Text/ch1.xhtml',
    `<html><body>
      <h1>پہلا باب</h1>
      <p>Introduction before <em>emphasized term</em> and Urdu text: اقرأ باسم ربک</p>
      <img src="../Images/fig1.png" alt="Map figure" />
      <blockquote>بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ</blockquote>
      <p>Second paragraph with multiple words for exact CFI restoration testing.</p>
    </body></html>`
  );
  zip.file(
    'OEBPS/Text/ch2.xhtml',
    `<html><body>
      <h2>دوسرا باب</h2>
      <p>Another chapter paragraph to confirm spine index step /6/4.</p>
    </body></html>`
  );
  return zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
}

describe('Real EPUB CFI interoperability & font-switch restoration (jsdom)', () => {
  it('roundtrips exact DOM text node & charOffset across highlights, reopen, and Nastaliq->Naskh switch', async () => {
    const epubBase64 = await buildRealIllustratedUrduEpub();
    const parsed = await parseEpubFromBase64(epubBase64);
    expect(parsed.chapters).toHaveLength(2);
    expect(parsed.embeddedImagesCount).toBe(1);

    const ch1Html = parsed.chapters[0]?.html ?? '';
    expect(ch1Html).toContain('data:image/png;base64,');

    // Render 1: Nastaliq, 17px, Canvas theme, NO highlights
    const dom1 = createExecutedDom(
      buildEpubChapterHtml({
        spineIndex: 0,
        chapterHtml: ch1Html,
        direction: 'rtl',
        language: 'ur',
        paperTheme: 'canvas',
        urduScript: 'nastaliq',
        fontSize: 17,
        lineHeightMultiplier: 1.65,
      })
    );
    const api1 = (dom1.window as unknown as { __IQRA_EPUB__: EpubApi }).__IQRA_EPUB__;
    const paragraphs1 = dom1.window.document.querySelectorAll('#iqra-content p');
    const secondParagraphText = paragraphs1[1]?.firstChild;
    expect(secondParagraphText).toBeTruthy();

    // Exact offset of "with" inside "Second paragraph with multiple words..."
    const cfiBeforeHighlight = api1.nodeToCfi(secondParagraphText as Node, 17);
    expect(cfiBeforeHighlight).toBe('epubcfi(/6/2!/4/10/1:17)');

    const parsedCfi = parseEpubCfi(cfiBeforeHighlight);
    expect(parsedCfi).toEqual({ spineIndex: 0, steps: [10, 1], charOffset: 17 });
    dom1.window.close();

    // Render 2: Reopen with Naskh, 24px, Dark theme AND saved highlight wrapping a phrase in the SAME paragraph!
    const dom2 = createExecutedDom(
      buildEpubChapterHtml({
        spineIndex: 0,
        chapterHtml: ch1Html,
        direction: 'rtl',
        language: 'ur',
        paperTheme: 'dark',
        urduScript: 'naskh',
        fontSize: 24,
        lineHeightMultiplier: 1.9,
        initialSteps: parsedCfi?.steps,
        initialCharOffset: parsedCfi?.charOffset,
        highlights: [{ id: 'hl-1', text: 'multiple words', color: 'brass' }],
      })
    );

    const mark = dom2.window.document.querySelector('mark.iqra-hl-brass');
    expect(mark?.textContent).toBe('multiple words');

    // CFI MUST resolve back to the EXACT same logical character offset despite <mark> splitting text nodes!
    const api2 = (dom2.window as unknown as { __IQRA_EPUB__: EpubApi }).__IQRA_EPUB__;
    const resolved = api2.resolveCfiToPoint(parsedCfi?.steps ?? [], parsedCfi?.charOffset ?? null);
    expect(resolved).toBeTruthy();
    if (resolved && 'node' in resolved) {
      const resolvedSlice = (resolved.node.textContent ?? '').slice(
        resolved.offset,
        resolved.offset + 4
      );
      expect(resolvedSlice).toBe('with');
    } else {
      throw new Error('Expected text node + offset resolution');
    }
    dom2.window.close();

    // Chapter 2 MUST produce spine step /6/4
    const domCh2 = createExecutedDom(
      buildEpubChapterHtml({
        spineIndex: 1,
        chapterHtml: parsed.chapters[1]?.html ?? '',
        direction: 'rtl',
        language: 'ur',
        paperTheme: 'canvas',
        urduScript: 'nastaliq',
        fontSize: 17,
        lineHeightMultiplier: 1.65,
      })
    );
    const apiCh2 = (domCh2.window as unknown as { __IQRA_EPUB__: EpubApi }).__IQRA_EPUB__;
    const ch2P = domCh2.window.document.querySelector('#iqra-content p')?.firstChild;
    expect(apiCh2.nodeToCfi(ch2P as Node, 0)).toBe('epubcfi(/6/4!/4/4/1:0)');
    domCh2.window.close();
  });
});

describe('Visible persistent PDF text-layer highlights (jsdom)', () => {
  it('renders highlights across spans, survives live theme change, and cleanly unwraps on delete', () => {
    const dom = createExecutedDom(buildOfflinePdfShellHtml('canvas'));
    const textLayer = dom.window.document.getElementById('text-layer');
    expect(textLayer).toBeTruthy();
    if (textLayer) {
      const span1 = dom.window.document.createElement('span');
      span1.textContent = 'Seeking beneficial';
      const span2 = dom.window.document.createElement('span');
      span2.textContent = 'knowledge is sacred';
      textLayer.appendChild(span1);
      textLayer.appendChild(span2);
    }

    const pdfApi = (dom.window as unknown as { __IQRA_PDF__: PdfApi }).__IQRA_PDF__;
    pdfApi.setHighlights({
      '1': [{ id: 'p-hl-1', text: 'beneficial knowledge', color: 'brass' }],
    });

    const marksAfterAdd = dom.window.document.querySelectorAll('mark.iqra-pdf-hl');
    expect(marksAfterAdd.length).toBe(2);
    const highlightedCombined = Array.from(marksAfterAdd)
      .map((m) => m.textContent)
      .join(' ');
    expect(highlightedCombined).toBe('beneficial knowledge');

    // Theme switch updates wash color WITHOUT removing highlight marks!
    pdfApi.setTheme('#121614', '#ECE7DC', '#969E95', '#2F3B34', 'rgba(209, 174, 110, 0.28)');
    expect(dom.window.document.querySelectorAll('mark.iqra-pdf-hl').length).toBe(2);
    expect(dom.window.document.body.style.background).toBe('rgb(18, 22, 20)');

    // Deleting highlight unwraps cleanly and restores exact text
    pdfApi.setHighlights({});
    expect(dom.window.document.querySelectorAll('mark.iqra-pdf-hl').length).toBe(0);
    expect(textLayer?.textContent).toBe('Seeking beneficialknowledge is sacred');
    dom.window.close();
  });
});

describe('ZIP decompression bomb & malformed archive guards', () => {
  it('aborts a real high-compression chapter decompression bomb mid-stream', async () => {
    const zip = new JSZip();
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`
    );
    zip.file(
      'content.opf',
      `<?xml version="1.0"?><package version="3.0" xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Bomb</dc:title></metadata><manifest><item id="c1" href="bomb.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`
    );
    const bombContent =
      '<html><body><p>' + 'A'.repeat(EPUB_SECURITY_LIMITS.maxChapterBytes + 512_000) + '</p></body></html>';
    zip.file('bomb.xhtml', bombContent, { compression: 'DEFLATE', compressionOptions: { level: 9 } });

    const bombBase64 = await zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
    await expect(parseEpubFromBase64(bombBase64)).rejects.toThrow(/decompression limit|exceeds/i);
  });

  it('rejects archives exceeding maxZipEntries (1000)', async () => {
    const zip = new JSZip();
    for (let i = 0; i <= EPUB_SECURITY_LIMITS.maxZipEntries; i += 1) {
      zip.file(`f_${i}.txt`, 'x');
    }
    const b64 = await zip.generateAsync({ type: 'base64' });
    await expect(parseEpubFromBase64(b64)).rejects.toThrow(/entries \(limit 1000\)/i);
  });

  it('rejects corrupted/truncated ZIP data cleanly', async () => {
    await expect(parseEpubFromBase64('UEsDBBQAAAAIAAAA')).rejects.toThrow();
  });

  it('rejects ZIP missing META-INF/container.xml cleanly', async () => {
    const zip = new JSZip();
    zip.file('hello.txt', 'not an epub');
    const b64 = await zip.generateAsync({ type: 'base64' });
    await expect(parseEpubFromBase64(b64)).rejects.toThrow(/META-INF\/container\.xml/i);
  });
});
