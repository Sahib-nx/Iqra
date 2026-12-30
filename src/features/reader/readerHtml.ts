import type {
  HighlightColor,
  ReaderPaperTheme,
  UrduScriptPreference,
} from '@/domain/models';

export interface PaperColors {
  background: string;
  text: string;
  muted: string;
  border: string;
  highlightBrass: string;
  highlightEmerald: string;
  highlightNeutral: string;
  accent: string;
}

export function getPaperColors(paperTheme: ReaderPaperTheme): PaperColors {
  if (paperTheme === 'dark') {
    return {
      background: '#121614',
      text: '#ECE7DC',
      muted: '#969E95',
      border: '#2F3B34',
      highlightBrass: 'rgba(209, 174, 110, 0.28)',
      highlightEmerald: 'rgba(106, 184, 155, 0.25)',
      highlightNeutral: 'rgba(150, 158, 149, 0.24)',
      accent: '#6AB89B',
    };
  }
  if (paperTheme === 'sepia') {
    return {
      background: '#EFE6D2',
      text: '#2B251B',
      muted: '#5F5545',
      border: '#D5C7AC',
      highlightBrass: 'rgba(123, 91, 34, 0.22)',
      highlightEmerald: 'rgba(29, 90, 71, 0.18)',
      highlightNeutral: 'rgba(95, 85, 69, 0.16)',
      accent: '#1D5A47',
    };
  }
  return {
    background: '#F6F2E9',
    text: '#1E2420',
    muted: '#5D645B',
    border: '#DED5C3',
    highlightBrass: 'rgba(123, 91, 34, 0.20)',
    highlightEmerald: 'rgba(29, 90, 71, 0.16)',
    highlightNeutral: 'rgba(93, 100, 91, 0.15)',
    accent: '#1D5A47',
  };
}

export interface ChapterHighlightPayload {
  id: string;
  text: string;
  color: HighlightColor;
}

export interface EpubHtmlOptions {
  spineIndex: number;
  chapterHtml: string;
  direction: 'ltr' | 'rtl';
  language: 'en' | 'ur' | 'ar' | 'mixed';
  paperTheme: ReaderPaperTheme;
  urduScript: UrduScriptPreference;
  fontSize: number;
  lineHeightMultiplier: number;
  /** Official EPUB CFI 1.1 relative steps/charOffset inside chapter body to restore */
  initialSteps?: readonly number[];
  initialCharOffset?: number | null;
  highlights?: readonly ChapterHighlightPayload[];
  customFontFaceCss?: string;
}

/**
 * Generates a self-contained, 100% offline HTML document for an EPUB chapter.
 * - Strict CSP blocks all network fetches (only data: URIs for sanitized embedded images/fonts).
 * - Computes & restores official W3C/IDPF EPUB CFI 1.1 DOM paths so changing
 *   Urdu Nastaliq <-> Naskh or font size keeps the user at the exact same passage.
 * - Safely re-applies saved highlights via DOM TreeWalker text nodes.
 */
export function buildEpubChapterHtml(options: EpubHtmlOptions): string {
  const colors = getPaperColors(options.paperTheme);
  const isUrdu = options.language === 'ur';
  const isArabic = options.language === 'ar';
  const spineStep = (Math.max(0, options.spineIndex) + 1) * 2;

  const fontFamily = isUrdu
    ? options.urduScript === 'nastaliq'
      ? "'IqraUrduNastaliq', 'Noto Nastaliq Urdu', serif"
      : "'IqraUrduNaskh', 'Noto Naskh Arabic', serif"
    : isArabic
      ? "'IqraArabic', 'Amiri', 'Noto Naskh Arabic', serif"
      : "'IqraLatin', 'Literata', Georgia, serif";

  const effectiveLineHeight = isUrdu
    ? options.urduScript === 'nastaliq'
      ? Math.max(options.lineHeightMultiplier, 2.05)
      : Math.max(options.lineHeightMultiplier, 1.55)
    : isArabic
      ? Math.max(options.lineHeightMultiplier, 1.55)
      : options.lineHeightMultiplier;

  const letterSpacing = options.direction === 'rtl' ? '0' : '0.005em';
  const safeStepsJson = JSON.stringify(options.initialSteps ?? []);
  const safeOffsetJson = JSON.stringify(options.initialCharOffset ?? null);
  const safeHighlightsJson = JSON.stringify(
    (options.highlights ?? []).map((h) => ({
      id: h.id,
      text: h.text.slice(0, 600),
      color: h.color,
    }))
  ).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="${options.language === 'mixed' ? 'en' : options.language}" dir="${options.direction}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=3.0, user-scalable=yes" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; img-src data:;" />
  <style>
    ${options.customFontFaceCss ?? ''}
    :root { color-scheme: ${options.paperTheme === 'dark' ? 'dark' : 'light'}; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: ${colors.background};
      color: ${colors.text};
      direction: ${options.direction};
      -webkit-text-size-adjust: 100%;
    }
    main {
      max-width: 680px;
      margin: 0 auto;
      padding: 28px 20px 104px 20px;
      font-family: ${fontFamily};
      font-size: ${options.fontSize}px;
      line-height: ${effectiveLineHeight};
      letter-spacing: ${letterSpacing};
      text-align: ${options.direction === 'rtl' ? 'right' : 'left'};
      overflow-wrap: break-word;
    }
    h1, h2, h3, h4 {
      line-height: ${isUrdu && options.urduScript === 'nastaliq' ? '2.0' : '1.35'};
      margin: 1.2em 0 0.6em 0;
      font-weight: 700;
      color: ${colors.text};
    }
    p { margin: 0 0 1em 0; }
    blockquote {
      margin: 1.1em 0;
      padding: 0.4em 1em;
      border-inline-start: 3px solid ${colors.accent};
      color: ${colors.muted};
    }
    img { max-width: 100%; height: auto; display: block; margin: 1em auto; }
    a { color: ${colors.accent}; text-decoration: none; }
    mark.iqra-hl { color: inherit; border-radius: 2px; padding: 0 1px; }
    mark.iqra-hl-brass { background: ${colors.highlightBrass}; }
    mark.iqra-hl-emerald { background: ${colors.highlightEmerald}; }
    mark.iqra-hl-neutral { background: ${colors.highlightNeutral}; }
    .iqra-offline-media {
      display: block;
      margin: 0.9em 0;
      padding: 8px 12px;
      border: 1px dashed ${colors.border};
      color: ${colors.muted};
      font-size: 0.85em;
      font-style: italic;
    }
    ::selection { background: ${colors.highlightBrass}; }
  </style>
</head>
<body>
  <main id="iqra-content">${options.chapterHtml}</main>
  <script>
    (function () {
      var SPINE_STEP = ${spineStep};
      var root = document.getElementById('iqra-content');
      var initialSteps = ${safeStepsJson};
      var initialOffset = ${safeOffsetJson};
      var savedHighlights = ${safeHighlightsJson};

      function post(payload) {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(payload));
        }
      }

      // Compute official W3C/IDPF EPUB CFI 1.1 step path relative to <main id="iqra-content"> (/4)
      // Treats adjacent text nodes as a single logical chunk and transparently ignores <mark class="iqra-hl"> wrappers
      // so highlights never corrupt CFI step numbering.
      function isHighlightMark(el) {
        return el && el.nodeType === 1 && el.tagName === 'MARK' && el.getAttribute('data-hl-id');
      }

      function logicalChildren(parent) {
        var list = [];
        for (var c = parent.firstChild; c; c = c.nextSibling) {
          if (isHighlightMark(c)) {
            for (var inner = c.firstChild; inner; inner = inner.nextSibling) {
              list.push(inner);
            }
          } else {
            list.push(c);
          }
        }
        return list;
      }

      function nodeToCfi(node, charOffset) {
        if (!node || !root || !root.contains(node)) {
          return 'epubcfi(/6/' + SPINE_STEP + '!/4)';
        }
        var targetNode = node;
        var targetOffset = typeof charOffset === 'number' && charOffset >= 0 ? Math.floor(charOffset) : 0;
        var steps = [];
        var cur = targetNode;
        while (cur && cur !== root) {
          var parent = cur.parentNode;
          if (!parent) break;
          if (isHighlightMark(parent)) {
            parent = parent.parentNode;
            if (!parent) break;
          }
          var kids = logicalChildren(parent);
          if (cur.nodeType === 3) {
            var elemCount = 0;
            var chunkOffset = 0;
            var foundText = false;
            for (var i = 0; i < kids.length; i++) {
              var k = kids[i];
              if (k === cur) {
                foundText = true;
                steps.unshift(elemCount * 2 + 1);
                targetOffset = chunkOffset + targetOffset;
                break;
              }
              if (k.nodeType === 1) {
                elemCount += 1;
                chunkOffset = 0;
              } else if (k.nodeType === 3) {
                chunkOffset += (k.textContent ? k.textContent.length : 0);
              }
            }
            if (!foundText) break;
          } else if (cur.nodeType === 1) {
            if (isHighlightMark(cur)) {
              cur = parent;
              continue;
            }
            var eIdx = 0;
            for (var j = 0; j < kids.length; j++) {
              if (kids[j].nodeType === 1) {
                eIdx += 1;
                if (kids[j] === cur) {
                  steps.unshift(eIdx * 2);
                  break;
                }
              }
            }
          }
          cur = parent;
        }
        var path = steps.length > 0 ? '/' + steps.join('/') : '';
        var last = steps.length > 0 ? steps[steps.length - 1] : 0;
        var off = (last % 2 === 1 && targetNode.nodeType === 3) ? ':' + targetOffset : '';
        return 'epubcfi(/6/' + SPINE_STEP + '!/4' + path + off + ')';
      }

      function resolveCfiToPoint(steps, charOffset) {
        if (!root || !steps || steps.length === 0) return null;
        var cur = root;
        for (var i = 0; i < steps.length; i++) {
          var step = steps[i];
          var kids = logicalChildren(cur);
          if (step % 2 === 0) {
            var targetElemIdx = step / 2;
            var count = 0;
            var found = null;
            for (var c = 0; c < kids.length; c++) {
              if (kids[c].nodeType === 1) {
                count += 1;
                if (count === targetElemIdx) { found = kids[c]; break; }
              }
            }
            if (!found) return cur;
            cur = found;
          } else {
            var prevElemTarget = (step - 1) / 2;
            var seen = 0;
            var remaining = typeof charOffset === 'number' && charOffset >= 0 ? charOffset : 0;
            var fallbackText = null;
            for (var t = 0; t < kids.length; t++) {
              var item = kids[t];
              if (item.nodeType === 1) {
                seen += 1;
                if (seen > prevElemTarget) break;
              } else if (item.nodeType === 3 && seen === prevElemTarget) {
                var len = item.textContent ? item.textContent.length : 0;
                fallbackText = item;
                if (remaining <= len) {
                  return { node: item, offset: remaining };
                }
                remaining -= len;
              }
            }
            if (fallbackText) {
              return { node: fallbackText, offset: fallbackText.textContent ? fallbackText.textContent.length : 0 };
            }
            return cur;
          }
        }
        return cur;
      }

      function applyHighlights() {
        if (!savedHighlights || savedHighlights.length === 0 || !root) return;
        for (var h = 0; h < savedHighlights.length; h++) {
          var hl = savedHighlights[h];
          var needle = hl.text;
          if (!needle || needle.length < 2) continue;
          var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
          var n;
          while ((n = walker.nextNode())) {
            if (n.parentNode && n.parentNode.tagName === 'MARK') continue;
            var pos = n.textContent.indexOf(needle);
            if (pos !== -1) {
              try {
                var range = document.createRange();
                range.setStart(n, pos);
                range.setEnd(n, pos + needle.length);
                var mark = document.createElement('mark');
                mark.className = 'iqra-hl iqra-hl-' + (hl.color || 'brass');
                mark.setAttribute('data-hl-id', hl.id);
                range.surroundContents(mark);
              } catch (e) {
                // Ignore cross-element range mismatches cleanly
              }
              break;
            }
          }
        }
      }

      function getTopVisibleCfi() {
        var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
        var node;
        while ((node = walker.nextNode())) {
          if (!node.textContent || !node.textContent.trim()) continue;
          var r = document.createRange();
          r.selectNodeContents(node);
          var rect = r.getBoundingClientRect();
          if (rect.bottom > 12) {
            return nodeToCfi(node, 0);
          }
        }
        return 'epubcfi(/6/' + SPINE_STEP + '!/4)';
      }

      function restorePosition() {
        if (initialSteps && initialSteps.length > 0) {
          var target = resolveCfiToPoint(initialSteps, initialOffset);
          if (target) {
            if (target.node && target.node.nodeType === 3) {
              var range = document.createRange();
              range.setStart(target.node, target.offset || 0);
              range.setEnd(target.node, target.offset || 0);
              var rect = range.getBoundingClientRect();
              window.scrollTo(0, Math.max(0, window.scrollY + rect.top - 24));
              return;
            }
            if (target.scrollIntoView) {
              target.scrollIntoView({ behavior: 'auto', block: 'start' });
              window.scrollBy(0, -16);
              return;
            }
          }
        }
      }

      window.__IQRA_EPUB__ = {
        nodeToCfi: nodeToCfi,
        resolveCfiToPoint: resolveCfiToPoint,
        jumpToCfiSteps: function (steps, offset) {
          initialSteps = steps || [];
          initialOffset = typeof offset === 'number' ? offset : null;
          restorePosition();
        }
      };

      applyHighlights();
      setTimeout(function () {
        restorePosition();
        post({ type: 'ready', cfi: getTopVisibleCfi() });
      }, 90);

      var scrollTimer = null;
      window.addEventListener('scroll', function () {
        if (scrollTimer) clearTimeout(scrollTimer);
        scrollTimer = setTimeout(function () {
          var maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
          var ratio = Math.max(0, Math.min(1, window.scrollY / maxScroll));
          post({
            type: 'cfi',
            cfi: getTopVisibleCfi(),
            ratio: Number(ratio.toFixed(4))
          });
        }, 200);
      }, { passive: true });

      var selectionTimer = null;
      document.addEventListener('selectionchange', function () {
        if (selectionTimer) clearTimeout(selectionTimer);
        selectionTimer = setTimeout(function () {
          var sel = window.getSelection();
          var text = sel ? sel.toString().trim() : '';
          var cfi = '';
          if (text && sel && sel.rangeCount > 0) {
            var rng = sel.getRangeAt(0);
            cfi = nodeToCfi(rng.startContainer, rng.startOffset);
          }
          post({ type: 'selection', text: text.slice(0, 1000), cfi: cfi });
        }, 200);
      });
    })();
  </script>
</body>
</html>`;
}

/**
 * Generates an offline PDF viewer HTML shell receiving bundled PDF.js worker +
 * main library and base64 PDF chunks via injectJavaScript (zero CDN requests).
 * Supports live theme switching (no WebView reload), render cancellation, and
 * explicit memory cleanup via window.__IQRA_PDF__.destroy().
 */
export function buildOfflinePdfShellHtml(paperTheme: ReaderPaperTheme): string {
  const colors = getPaperColors(paperTheme);
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=4.0, user-scalable=yes" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline' 'unsafe-eval'; img-src blob: data:;" />
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: ${colors.background};
      color: ${colors.text};
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    }
    #status {
      padding: 32px 20px;
      text-align: center;
      color: ${colors.muted};
      font-size: 14px;
    }
    #page-wrap {
      display: flex;
      justify-content: center;
      padding: 12px 8px 96px 8px;
    }
    #page-surface {
      position: relative;
      background: #FFFFFF;
      border: 1px solid ${colors.border};
      overflow: hidden;
    }
    canvas {
      display: block;
      width: 100%;
      height: auto;
    }
    .textLayer {
      position: absolute;
      inset: 0;
      overflow: hidden;
      line-height: 1.0;
      opacity: 1;
      text-size-adjust: none;
    }
    .textLayer span {
      position: absolute;
      color: transparent;
      white-space: pre;
      cursor: text;
      transform-origin: 0% 0%;
    }
    .textLayer mark.iqra-pdf-hl {
      color: transparent;
      border-radius: 2px;
      padding: 1px 0;
    }
    .textLayer mark.iqra-pdf-hl-brass { background: ${colors.highlightBrass}; }
    .textLayer mark.iqra-pdf-hl-emerald { background: ${colors.highlightEmerald}; }
    .textLayer mark.iqra-pdf-hl-neutral { background: ${colors.highlightNeutral}; }
    .textLayer ::selection {
      background: ${colors.highlightBrass};
      color: transparent;
    }
  </style>
</head>
<body>
  <div id="status">Preparing offline PDF reader…</div>
  <div id="page-wrap" style="display:none;">
    <div id="page-surface">
      <canvas id="pdf-canvas"></canvas>
      <div id="text-layer" class="textLayer"></div>
    </div>
  </div>
  <script>
    (function () {
      var pdfDoc = null;
      var activeRenderTask = null;
      var currentPage = 1;
      var zoomScale = 1.0;
      var base64Chunks = [];
      var renderSeq = 0;
      var allHighlights = {};
      var hlColors = {
        brass: ${JSON.stringify(colors.highlightBrass)},
        emerald: ${JSON.stringify(colors.highlightEmerald)},
        neutral: ${JSON.stringify(colors.highlightNeutral)}
      };

      function normalizeWhitespace(s) {
        return String(s || '').replace(/\s+/g, ' ').trim();
      }

      function applyPdfPageHighlights(pageNum) {
        var textLayerDiv = document.getElementById('text-layer');
        if (!textLayerDiv) return;
        // First unwrap any previous highlight marks so re-application is idempotent
        var existingMarks = textLayerDiv.querySelectorAll('mark.iqra-pdf-hl');
        for (var m = 0; m < existingMarks.length; m++) {
          var mk = existingMarks[m];
          var parent = mk.parentNode;
          if (!parent) continue;
          while (mk.firstChild) parent.insertBefore(mk.firstChild, mk);
          parent.removeChild(mk);
          parent.normalize();
        }
        var pageList = allHighlights[String(pageNum)] || [];
        if (pageList.length === 0) return;

        var spans = textLayerDiv.querySelectorAll('span');
        // Build flat normalized index mapping back to each span's text node
        var segments = [];
        var combined = '';
        for (var i = 0; i < spans.length; i++) {
          var sp = spans[i];
          var tn = sp.firstChild;
          if (!tn || tn.nodeType !== 3) continue;
          var txt = tn.textContent || '';
          if (!txt) continue;
          var start = combined.length;
          combined += txt;
          segments.push({ node: tn, start: start, end: combined.length });
          combined += ' ';
        }
        var combinedLower = combined.toLowerCase();

        for (var h = 0; h < pageList.length; h++) {
          var hl = pageList[h];
          var needle = normalizeWhitespace(hl.text);
          if (!needle || needle.length < 2) continue;
          var idx = combinedLower.indexOf(needle.toLowerCase());
          if (idx === -1) {
            // Fallback: match per-span direct substring
            for (var s = 0; s < spans.length; s++) {
              var tn2 = spans[s].firstChild;
              if (!tn2 || tn2.nodeType !== 3) continue;
              var pos2 = tn2.textContent.toLowerCase().indexOf(needle.toLowerCase());
              if (pos2 !== -1) {
                try {
                  var r2 = document.createRange();
                  r2.setStart(tn2, pos2);
                  r2.setEnd(tn2, pos2 + needle.length);
                  var mark2 = document.createElement('mark');
                  mark2.className = 'iqra-pdf-hl iqra-pdf-hl-' + (hl.color || 'brass');
                  mark2.style.background = hlColors[hl.color || 'brass'] || hlColors.brass;
                  mark2.setAttribute('data-hl-id', hl.id);
                  r2.surroundContents(mark2);
                } catch (e) {}
                break;
              }
            }
            continue;
          }
          var matchEnd = idx + needle.length;
          for (var g = 0; g < segments.length; g++) {
            var seg = segments[g];
            if (seg.end <= idx || seg.start >= matchEnd) continue;
            var localStart = Math.max(0, idx - seg.start);
            var localEnd = Math.min(seg.end - seg.start, matchEnd - seg.start);
            if (localEnd <= localStart) continue;
            try {
              var rng = document.createRange();
              rng.setStart(seg.node, localStart);
              rng.setEnd(seg.node, localEnd);
              var mark = document.createElement('mark');
              mark.className = 'iqra-pdf-hl iqra-pdf-hl-' + (hl.color || 'brass');
              mark.style.background = hlColors[hl.color || 'brass'] || hlColors.brass;
              mark.setAttribute('data-hl-id', hl.id);
              rng.surroundContents(mark);
            } catch (e) {}
          }
        }
      }

      function post(payload) {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(payload));
        }
      }

      function setStatus(msg) {
        var el = document.getElementById('status');
        el.style.display = 'block';
        el.textContent = msg;
      }

      function base64ToBytes(b64) {
        var bin = atob(b64);
        var len = bin.length;
        var bytes = new Uint8Array(len);
        for (var i = 0; i < len; i++) {
          bytes[i] = bin.charCodeAt(i);
        }
        return bytes;
      }

      function renderPage(num) {
        if (!pdfDoc) return;
        var mySeq = ++renderSeq;
        if (activeRenderTask && activeRenderTask.cancel) {
          try { activeRenderTask.cancel(); } catch (e) {}
          activeRenderTask = null;
        }
        var clamped = Math.max(1, Math.min(pdfDoc.numPages, num));
        currentPage = clamped;

        pdfDoc.getPage(clamped).then(function (page) {
          if (mySeq !== renderSeq) return;
          var containerWidth = Math.max(280, window.innerWidth - 16);
          var unscaled = page.getViewport({ scale: 1 });
          var fitScale = (containerWidth / unscaled.width) * zoomScale;
          var dpr = Math.min(window.devicePixelRatio || 1, 2);
          var viewport = page.getViewport({ scale: fitScale });

          var canvas = document.getElementById('pdf-canvas');
          var surface = document.getElementById('page-surface');
          var textLayerDiv = document.getElementById('text-layer');
          var ctx = canvas.getContext('2d');

          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = Math.floor(viewport.width) + 'px';
          canvas.style.height = Math.floor(viewport.height) + 'px';
          surface.style.width = Math.floor(viewport.width) + 'px';
          surface.style.height = Math.floor(viewport.height) + 'px';
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

          document.getElementById('status').style.display = 'none';
          document.getElementById('page-wrap').style.display = 'flex';

          activeRenderTask = page.render({ canvasContext: ctx, viewport: viewport });
          return activeRenderTask.promise.then(function () {
            activeRenderTask = null;
            if (mySeq !== renderSeq) return;
            textLayerDiv.innerHTML = '';
            return page.getTextContent().then(function (textContent) {
              if (mySeq !== renderSeq) return;
              var items = textContent.items || [];
              if (items.length === 0) {
                post({ type: 'pageRendered', page: clamped, numPages: pdfDoc.numPages, hasTextLayer: false });
                return;
              }
              var frag = document.createDocumentFragment();
              for (var i = 0; i < items.length; i++) {
                var item = items[i];
                if (!item.str) continue;
                var tx = window.pdfjsLib.Util.transform(viewport.transform, item.transform);
                var fontSize = Math.hypot(tx[2], tx[3]);
                var span = document.createElement('span');
                span.textContent = item.str;
                span.style.left = tx[4] + 'px';
                span.style.top = (tx[5] - fontSize) + 'px';
                span.style.fontSize = fontSize + 'px';
                span.style.fontFamily = item.fontName || 'sans-serif';
                if (item.dir === 'rtl') {
                  span.dir = 'rtl';
                }
                frag.appendChild(span);
              }
              textLayerDiv.appendChild(frag);
              applyPdfPageHighlights(clamped);
              post({ type: 'pageRendered', page: clamped, numPages: pdfDoc.numPages, hasTextLayer: true });
            });
          });
        }).catch(function (err) {
          if (err && err.name === 'RenderingCancelledException') return;
          var msg = err && err.message ? err.message : 'PDF render failed';
          setStatus('Unable to render page: ' + msg);
          post({ type: 'error', message: msg });
        });
      }

      window.__IQRA_PDF__ = {
        appendChunk: function (chunk) {
          base64Chunks.push(chunk);
        },
        open: function (initialPage) {
          try {
            if (!window.pdfjsLib || !window.pdfjsWorker) {
              throw new Error('Offline PDF engine or worker failed to initialize.');
            }
            var bytes = base64ToBytes(base64Chunks.join(''));
            base64Chunks = [];
            var loadingTask = window.pdfjsLib.getDocument({ data: bytes });
            loadingTask.promise.then(function (doc) {
              pdfDoc = doc;
              post({ type: 'loaded', numPages: doc.numPages });
              renderPage(initialPage || 1);
            }).catch(function (err) {
              var msg = err && err.message ? err.message : 'Invalid or encrypted PDF file.';
              setStatus(msg);
              post({ type: 'error', message: msg });
            });
          } catch (err) {
            var eMsg = err && err.message ? err.message : 'Failed to decode PDF.';
            setStatus(eMsg);
            post({ type: 'error', message: eMsg });
          }
        },
        goToPage: function (num) {
          renderPage(num);
        },
        setZoom: function (scale) {
          zoomScale = Math.max(0.75, Math.min(3.0, scale));
          renderPage(currentPage);
        },
        setTheme: function (bg, text, muted, border, hBrass, hEmerald, hNeutral) {
          document.documentElement.style.background = bg;
          document.body.style.background = bg;
          document.body.style.color = text;
          var st = document.getElementById('status');
          if (st) st.style.color = muted;
          var sf = document.getElementById('page-surface');
          if (sf) sf.style.borderColor = border;
          if (hBrass) hlColors.brass = hBrass;
          if (hEmerald) hlColors.emerald = hEmerald;
          if (hNeutral) hlColors.neutral = hNeutral;
          applyPdfPageHighlights(currentPage);
        },
        setHighlights: function (byPageMap) {
          allHighlights = byPageMap || {};
          applyPdfPageHighlights(currentPage);
        },
        captureCurrentPage: function () {
          try {
            var canvas = document.getElementById('pdf-canvas');
            if (!canvas || canvas.width === 0 || canvas.height === 0) {
              post({ type: 'error', message: 'Wait for the page to finish rendering before running OCR.' });
              return;
            }
            var dataUrl = canvas.toDataURL('image/jpeg', 0.85);
            post({
              type: 'pageCaptured',
              page: currentPage,
              base64: dataUrl,
              mimeType: 'image/jpeg'
            });
          } catch (e) {
            post({ type: 'error', message: 'Could not capture rendered PDF page for OCR.' });
          }
        },
        resetChunks: function () {
          base64Chunks = [];
        },
        destroy: function () {
          renderSeq += 1;
          base64Chunks = [];
          if (activeRenderTask && activeRenderTask.cancel) {
            try { activeRenderTask.cancel(); } catch (e) {}
            activeRenderTask = null;
          }
          var canvas = document.getElementById('pdf-canvas');
          if (canvas) { canvas.width = 0; canvas.height = 0; }
          if (pdfDoc && pdfDoc.destroy) {
            try { pdfDoc.destroy(); } catch (e) {}
          }
          pdfDoc = null;
        }
      };

      var selectionTimer = null;
      document.addEventListener('selectionchange', function () {
        if (selectionTimer) clearTimeout(selectionTimer);
        selectionTimer = setTimeout(function () {
          var sel = window.getSelection();
          var text = sel ? sel.toString().trim() : '';
          post({ type: 'selection', text: text.slice(0, 1000) });
        }, 200);
      });

      post({ type: 'shellReady' });
    })();
  </script>
</body>
</html>`;
}
