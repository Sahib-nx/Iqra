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

      function extractSurroundingText(container, range, maxChars) {
        if (!container || !range) return { beforeText: '', afterText: '' };
        try {
          var pre = document.createRange();
          pre.selectNodeContents(container);
          pre.setEnd(range.startContainer, range.startOffset);
          var beforeRaw = pre.toString().replace(/\\s+/g, ' ').trim();
          var post = document.createRange();
          post.selectNodeContents(container);
          post.setStart(range.endContainer, range.endOffset);
          var afterRaw = post.toString().replace(/\\s+/g, ' ').trim();
          return {
            beforeText: beforeRaw.length > maxChars ? beforeRaw.slice(beforeRaw.length - maxChars).trimStart() : beforeRaw,
            afterText: afterRaw.length > maxChars ? afterRaw.slice(0, maxChars).trimEnd() : afterRaw
          };
        } catch (e) {
          return { beforeText: '', afterText: '' };
        }
      }

      function copyActiveSelection() {
        var sel = window.getSelection();
        var text = sel ? sel.toString().trim() : '';
        if (!text) {
          post({ type: 'copied', ok: false, text: '' });
          return false;
        }
        var ok = false;
        try {
          if (document.execCommand) {
            ok = Boolean(document.execCommand('copy'));
          }
        } catch (e) {}
        if (!ok && navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () {
            post({ type: 'copied', ok: true, text: text.slice(0, 4000) });
          }).catch(function () {
            post({ type: 'copied', ok: false, text: text.slice(0, 4000) });
          });
          return true;
        }
        post({ type: 'copied', ok: ok, text: text.slice(0, 4000) });
        return ok;
      }

      window.__IQRA_EPUB__ = {
        nodeToCfi: nodeToCfi,
        resolveCfiToPoint: resolveCfiToPoint,
        jumpToCfiSteps: function (steps, offset) {
          initialSteps = steps || [];
          initialOffset = typeof offset === 'number' ? offset : null;
          restorePosition();
        },
        copySelection: copyActiveSelection,
        clearSelection: function () {
          try {
            var sel = window.getSelection();
            if (sel && sel.removeAllRanges) sel.removeAllRanges();
          } catch (e) {}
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
          var ctx = { beforeText: '', afterText: '' };
          if (text && sel && sel.rangeCount > 0) {
            var rng = sel.getRangeAt(0);
            cfi = nodeToCfi(rng.startContainer, rng.startOffset);
            ctx = extractSurroundingText(root, rng, 400);
          }
          post({
            type: 'selection',
            text: text.slice(0, 4000),
            cfi: cfi,
            beforeText: ctx.beforeText,
            afterText: ctx.afterText
          });
        }, 180);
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
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline' 'unsafe-eval'; img-src blob: data:;" />
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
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
    /* Single dedicated scroll & pan surface: never uses flexbox justify-content centering
       which clips left-side overflow past x=0 on Android WebView when zoomed in. */
    #pdf-scroll-container {
      width: 100%;
      height: 100%;
      overflow: auto;
      -webkit-overflow-scrolling: touch;
      overscroll-behavior: contain;
      touch-action: pan-x pan-y;
    }
    #page-wrap {
      display: block;
      width: max-content;
      min-width: 100%;
      padding: 12px 8px 96px 8px;
    }
    #page-surface {
      position: relative;
      margin: 0 auto;
      background: #FFFFFF;
      border: 1px solid ${colors.border};
      transform-origin: top left;
    }
    canvas {
      display: block;
      position: relative;
      z-index: 0;
      pointer-events: none;
    }
    #highlight-layer {
      position: absolute;
      inset: 0;
      z-index: 1;
      pointer-events: none;
      overflow: hidden;
    }
    .iqra-rect-hl {
      position: absolute;
      border-radius: 2px;
      pointer-events: none;
    }
    .iqra-rect-hl-brass { background: ${colors.highlightBrass}; }
    .iqra-rect-hl-emerald { background: ${colors.highlightEmerald}; }
    .iqra-rect-hl-neutral { background: ${colors.highlightNeutral}; }
    .textLayer {
      position: absolute;
      inset: 0;
      z-index: 2;
      overflow: hidden;
      font-size: 0;
      line-height: 1.0;
      opacity: 1;
      text-size-adjust: none;
      -webkit-text-size-adjust: none;
      user-select: text;
      -webkit-user-select: text;
      -webkit-touch-callout: default;
      pointer-events: auto;
      touch-action: pan-x pan-y;
    }
    .textLayer span {
      position: absolute;
      color: transparent;
      white-space: pre;
      cursor: text;
      line-height: 1.0;
      transform-origin: 0% 0%;
      user-select: text;
      -webkit-user-select: text;
      -webkit-touch-callout: default;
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
  <div id="pdf-scroll-container">
    <div id="status">Preparing offline PDF reader…</div>
    <div id="page-wrap" style="display:none;">
      <div id="page-surface">
        <canvas id="pdf-canvas"></canvas>
        <div id="highlight-layer"></div>
        <div id="text-layer" class="textLayer"></div>
      </div>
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
      var measureCanvas = document.createElement('canvas');
      var measureCtx = measureCanvas.getContext ? measureCanvas.getContext('2d') : null;
      var hlColors = {
        brass: ${JSON.stringify(colors.highlightBrass)},
        emerald: ${JSON.stringify(colors.highlightEmerald)},
        neutral: ${JSON.stringify(colors.highlightNeutral)}
      };
      var pinchStartDist = 0;
      var pinchStartZoom = 1.0;
      var pinchCurrentRatio = 1.0;
      var pinchMidX = 0;
      var pinchMidY = 0;
      var pinchContentX = 0;
      var pinchContentY = 0;
      var isPinching = false;
      var resizeTimer = null;

      function normalizeWhitespace(s) {
        return String(s || '').replace(/\\s+/g, ' ').trim();
      }

      function mergeLineRects(rawRects) {
        if (!rawRects || rawRects.length === 0) return [];
        var sorted = rawRects.slice().sort(function (a, b) {
          if (Math.abs(a.y - b.y) < 0.008) return a.x - b.x;
          return a.y - b.y;
        });
        var merged = [];
        for (var i = 0; i < sorted.length; i++) {
          var r = sorted[i];
          var prev = merged.length > 0 ? merged[merged.length - 1] : null;
          if (
            prev &&
            Math.abs(prev.y - r.y) < 0.009 &&
            Math.abs((prev.y + prev.h) - (r.y + r.h)) < 0.012 &&
            r.x <= prev.x + prev.w + 0.012
          ) {
            var nextRight = Math.max(prev.x + prev.w, r.x + r.w);
            var nextTop = Math.min(prev.y, r.y);
            var nextBottom = Math.max(prev.y + prev.h, r.y + r.h);
            prev.x = Math.min(prev.x, r.x);
            prev.y = nextTop;
            prev.w = nextRight - prev.x;
            prev.h = nextBottom - nextTop;
          } else {
            merged.push({ x: r.x, y: r.y, w: r.w, h: r.h });
          }
        }
        return merged;
      }

      function round4(n) {
        return Math.round(n * 10000) / 10000;
      }

      function getNormalizedSelectionRects(range) {
        var surface = document.getElementById('page-surface');
        if (!surface || !range || !range.getClientRects) return [];
        var surfRect = surface.getBoundingClientRect();
        if (!surfRect || surfRect.width < 10 || surfRect.height < 10) return [];
        var list = range.getClientRects();
        var raw = [];
        for (var i = 0; i < list.length; i++) {
          var rc = list[i];
          if (!rc || rc.width < 1 || rc.height < 1) continue;
          var x0 = Math.max(0, Math.min(1, (rc.left - surfRect.left) / surfRect.width));
          var y0 = Math.max(0, Math.min(1, (rc.top - surfRect.top) / surfRect.height));
          var x1 = Math.max(0, Math.min(1, (rc.right - surfRect.left) / surfRect.width));
          var y1 = Math.max(0, Math.min(1, (rc.bottom - surfRect.top) / surfRect.height));
          if (x1 - x0 > 0.001 && y1 - y0 > 0.001) {
            raw.push({ x: round4(x0), y: round4(y0), w: round4(x1 - x0), h: round4(y1 - y0) });
          }
          if (raw.length >= 200) break;
        }
        return mergeLineRects(raw).slice(0, 120);
      }

      function getSelectionPayload() {
        var sel = window.getSelection();
        var textLayerDiv = document.getElementById('text-layer');
        var rawText = sel ? sel.toString() : '';
        var text = rawText.replace(/[ \\t\\f\\v]+/g, ' ').replace(/ *\\n */g, '\\n').replace(/\\n{3,}/g, '\\n\\n').trim();
        if (!text || !sel || sel.rangeCount === 0) {
          return { type: 'selection', text: '', page: currentPage, rects: [], beforeText: '', afterText: '' };
        }
        var rng = sel.getRangeAt(0);
        if (textLayerDiv && !textLayerDiv.contains(rng.commonAncestorContainer) && rng.commonAncestorContainer !== textLayerDiv) {
          // Allow selections that start or end inside textLayer
          var startsIn = textLayerDiv.contains(rng.startContainer);
          var endsIn = textLayerDiv.contains(rng.endContainer);
          if (!startsIn && !endsIn) {
            return { type: 'selection', text: '', page: currentPage, rects: [], beforeText: '', afterText: '' };
          }
        }
        var rects = getNormalizedSelectionRects(rng);
        var beforeText = '';
        var afterText = '';
        if (textLayerDiv) {
          try {
            var pre = document.createRange();
            pre.selectNodeContents(textLayerDiv);
            pre.setEnd(rng.startContainer, rng.startOffset);
            var bRaw = normalizeWhitespace(pre.toString());
            beforeText = bRaw.length > 400 ? bRaw.slice(bRaw.length - 400).trimStart() : bRaw;
          } catch (e) {}
          try {
            var post = document.createRange();
            post.selectNodeContents(textLayerDiv);
            post.setStart(rng.endContainer, rng.endOffset);
            var aRaw = normalizeWhitespace(post.toString());
            afterText = aRaw.length > 400 ? aRaw.slice(0, 400).trimEnd() : aRaw;
          } catch (e) {}
        }
        return {
          type: 'selection',
          text: text.slice(0, 4000),
          page: currentPage,
          rects: rects,
          beforeText: beforeText,
          afterText: afterText
        };
      }

      function applyPdfPageHighlights(pageNum) {
        var textLayerDiv = document.getElementById('text-layer');
        var highlightLayer = document.getElementById('highlight-layer');
        if (highlightLayer) {
          highlightLayer.innerHTML = '';
        }
        if (!textLayerDiv) return;
        // First unwrap any previous legacy text-layer highlight marks so re-application is idempotent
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

        var legacyItems = [];
        for (var h0 = 0; h0 < pageList.length; h0++) {
          var item = pageList[h0];
          // Prefer exact normalized [0, 1] rects on the dedicated overlay layer:
          // never mutates .textLayer DOM nodes and stays pixel-accurate across zoom/rotation/resize.
          if (highlightLayer && Array.isArray(item.rects) && item.rects.length > 0) {
            var colorKey = item.color || 'brass';
            var bgColor = hlColors[colorKey] || hlColors.brass;
            for (var ri = 0; ri < item.rects.length; ri++) {
              var rc = item.rects[ri];
              if (!rc || !(rc.w > 0) || !(rc.h > 0)) continue;
              var box = document.createElement('div');
              box.className = 'iqra-rect-hl iqra-rect-hl-' + colorKey;
              box.setAttribute('data-hl-id', item.id);
              box.style.left = (rc.x * 100) + '%';
              box.style.top = (rc.y * 100) + '%';
              box.style.width = (rc.w * 100) + '%';
              box.style.height = (rc.h * 100) + '%';
              box.style.background = bgColor;
              highlightLayer.appendChild(box);
            }
          } else {
            legacyItems.push(item);
          }
        }
        if (legacyItems.length === 0) return;

        var spans = textLayerDiv.querySelectorAll('span');
        // Fallback for legacy highlights without saved coordinates: flat normalized index mapping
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

        for (var h = 0; h < legacyItems.length; h++) {
          var hl = legacyItems[h];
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

      function captureSelectionSnapshot() {
        try {
          var sel = window.getSelection();
          var textLayerDiv = document.getElementById('text-layer');
          if (!sel || !textLayerDiv || sel.rangeCount === 0) return null;
          if (!sel.toString().trim()) return null;
          var rng = sel.getRangeAt(0);
          var spans = textLayerDiv.querySelectorAll('span');
          var findPos = function (node, offset) {
            for (var i = 0; i < spans.length; i++) {
              var sp = spans[i];
              if (node === sp || sp.contains(node)) {
                var charOff = offset;
                if (node.nodeType === 3 && node !== sp.firstChild) {
                  var w = document.createTreeWalker(sp, NodeFilter.SHOW_TEXT, null, false);
                  var cur;
                  var acc = 0;
                  while ((cur = w.nextNode())) {
                    if (cur === node) { charOff = acc + offset; break; }
                    acc += cur.textContent ? cur.textContent.length : 0;
                  }
                }
                return { spanIdx: i, offset: charOff };
              }
            }
            return null;
          };
          var startPos = findPos(rng.startContainer, rng.startOffset);
          var endPos = findPos(rng.endContainer, rng.endOffset);
          if (!startPos || !endPos) return null;
          return { start: startPos, end: endPos };
        } catch (e) {
          return null;
        }
      }

      function restoreSelectionSnapshot(snapshot) {
        if (!snapshot) return false;
        try {
          var textLayerDiv = document.getElementById('text-layer');
          if (!textLayerDiv) return false;
          var spans = textLayerDiv.querySelectorAll('span');
          var sSpan = spans[snapshot.start.spanIdx];
          var eSpan = spans[snapshot.end.spanIdx];
          if (!sSpan || !eSpan || !sSpan.firstChild || !eSpan.firstChild) return false;
          var resolveTextPos = function (span, targetOff) {
            var w = document.createTreeWalker(span, NodeFilter.SHOW_TEXT, null, false);
            var cur;
            var rem = Math.max(0, targetOff);
            var last = null;
            while ((cur = w.nextNode())) {
              var len = cur.textContent ? cur.textContent.length : 0;
              last = cur;
              if (rem <= len) return { node: cur, offset: rem };
              rem -= len;
            }
            return last ? { node: last, offset: last.textContent ? last.textContent.length : 0 } : null;
          };
          var sp = resolveTextPos(sSpan, snapshot.start.offset);
          var ep = resolveTextPos(eSpan, snapshot.end.offset);
          if (!sp || !ep) return false;
          var rng = document.createRange();
          rng.setStart(sp.node, sp.offset);
          rng.setEnd(ep.node, ep.offset);
          var sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(rng);
            return true;
          }
        } catch (e) {}
        return false;
      }

      function renderPage(num, opts) {
        if (!pdfDoc) return;
        var preserveScroll = Boolean(opts && opts.preserveScroll);
        var savedSelectionSnap = (preserveScroll && num === currentPage) ? captureSelectionSnapshot() : null;
        var scroller = document.getElementById('pdf-scroll-container');
        var prevRatioX = 0;
        var prevRatioY = 0;
        var anchorVx = opts && typeof opts.anchorViewportX === 'number' ? opts.anchorViewportX : null;
        var anchorVy = opts && typeof opts.anchorViewportY === 'number' ? opts.anchorViewportY : null;
        if (preserveScroll && scroller && scroller.scrollWidth > 0 && scroller.scrollHeight > 0) {
          prevRatioX = opts && typeof opts.anchorRatioX === 'number'
            ? opts.anchorRatioX
            : scroller.scrollLeft / scroller.scrollWidth;
          prevRatioY = opts && typeof opts.anchorRatioY === 'number'
            ? opts.anchorRatioY
            : scroller.scrollTop / scroller.scrollHeight;
        }

        var mySeq = ++renderSeq;
        if (activeRenderTask && activeRenderTask.cancel) {
          try { activeRenderTask.cancel(); } catch (e) {}
          activeRenderTask = null;
        }
        var clamped = Math.max(1, Math.min(pdfDoc.numPages, num));
        currentPage = clamped;

        pdfDoc.getPage(clamped).then(function (page) {
          if (mySeq !== renderSeq) return;
          var baseWidth = scroller ? scroller.clientWidth : window.innerWidth;
          var containerWidth = Math.max(280, (baseWidth || window.innerWidth) - 16);
          var unscaled = page.getViewport({ scale: 1 });
          var fitScale = (containerWidth / unscaled.width) * zoomScale;
          var dpr = Math.min(window.devicePixelRatio || 1, 2);
          var viewport = page.getViewport({ scale: fitScale });

          var canvas = document.getElementById('pdf-canvas');
          var surface = document.getElementById('page-surface');
          var textLayerDiv = document.getElementById('text-layer');
          var ctx = canvas.getContext('2d');

          var cssW = Math.floor(viewport.width);
          var cssH = Math.floor(viewport.height);
          canvas.width = Math.floor(cssW * dpr);
          canvas.height = Math.floor(cssH * dpr);
          canvas.style.width = cssW + 'px';
          canvas.style.height = cssH + 'px';
          surface.style.width = cssW + 'px';
          surface.style.height = cssH + 'px';
          surface.style.transform = '';
          surface.style.transformOrigin = 'top left';
          textLayerDiv.style.width = cssW + 'px';
          textLayerDiv.style.height = cssH + 'px';
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

          document.getElementById('status').style.display = 'none';
          document.getElementById('page-wrap').style.display = 'block';

          function restoreScrollAfterLayout() {
            if (!scroller || mySeq !== renderSeq) return;
            var apply = function () {
              if (!scroller || mySeq !== renderSeq) return;
              if (zoomScale <= 1.02) {
                scroller.scrollLeft = 0;
                if (!preserveScroll) scroller.scrollTop = 0;
              } else if (preserveScroll) {
                var targetLeft = Math.round(prevRatioX * scroller.scrollWidth - (anchorVx !== null ? anchorVx : 0));
                var targetTop = Math.round(prevRatioY * scroller.scrollHeight - (anchorVy !== null ? anchorVy : 0));
                scroller.scrollLeft = Math.max(0, targetLeft);
                scroller.scrollTop = Math.max(0, targetTop);
              }
            };
            if (typeof window.requestAnimationFrame === 'function') {
              window.requestAnimationFrame(apply);
            } else {
              apply();
            }
          }

          activeRenderTask = page.render({ canvasContext: ctx, viewport: viewport });
          return activeRenderTask.promise.then(function () {
            activeRenderTask = null;
            if (mySeq !== renderSeq) return;
            restoreScrollAfterLayout();
            textLayerDiv.innerHTML = '';
            return page.getTextContent().then(function (textContent) {
              if (mySeq !== renderSeq) return;
              var items = textContent.items || [];
              if (items.length === 0) {
                post({ type: 'pageRendered', page: clamped, numPages: pdfDoc.numPages, hasTextLayer: false });
                return;
              }
              var stylesMap = textContent.styles || {};
              var frag = document.createDocumentFragment();
              for (var i = 0; i < items.length; i++) {
                var item = items[i];
                if (!item.str) {
                  if (item.hasEOL) {
                    frag.appendChild(document.createTextNode('\\n'));
                  }
                  continue;
                }
                var tx = window.pdfjsLib.Util.transform(viewport.transform, item.transform);
                var fontSize = Math.max(1, Math.hypot(tx[2], tx[3]));
                var angle = Math.atan2(tx[1], tx[0]);
                var span = document.createElement('span');
                var styleInfo = item.fontName && stylesMap[item.fontName] ? stylesMap[item.fontName] : null;
                var isRtl = item.dir === 'rtl' || /[\\u0600-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF]/.test(item.str);
                var baseFontFam =
                  styleInfo && styleInfo.fontFamily
                    ? styleInfo.fontFamily
                    : isRtl
                      ? "'Noto Naskh Arabic', 'Amiri', serif"
                      : 'sans-serif';
                span.textContent = item.str;
                span.style.top = (tx[5] - fontSize * 0.92) + 'px';
                span.style.fontSize = fontSize + 'px';
                span.style.fontFamily = baseFontFam;
                span.style.height = (fontSize * 1.18) + 'px';
                if (isRtl) {
                  span.dir = 'rtl';
                  // Anchor RTL horizontal scaling from the right edge so glyphs & selection handles stay aligned
                  span.style.transformOrigin = '100% 0%';
                } else {
                  span.style.transformOrigin = '0% 0%';
                }
                var leftPx = tx[4];
                var transforms = [];
                if (Math.abs(angle) > 0.01) {
                  transforms.push('rotate(' + angle.toFixed(4) + 'rad)');
                }
                // Align invisible text box width accurately with rendered PDF glyph width
                // across both narrow phones and wide portrait/landscape tablets.
                if (measureCtx && typeof item.width === 'number' && item.width > 0) {
                  try {
                    measureCtx.font = fontSize + 'px ' + baseFontFam;
                    var measured = measureCtx.measureText(item.str).width;
                    var targetW = item.width * fitScale;
                    if (measured > 0.5 && targetW > 0.5) {
                      var scaleX = targetW / measured;
                      if (scaleX >= 0.35 && scaleX <= 3.0 && Math.abs(scaleX - 1) > 0.02) {
                        transforms.push('scaleX(' + scaleX.toFixed(4) + ')');
                        // Compensate left edge when scaling an RTL span anchored at 100% 0%
                        // so the visual scaled box spans exactly [tx[4], tx[4] + targetW].
                        if (isRtl && Math.abs(angle) <= 0.01) {
                          leftPx = tx[4] + targetW - measured;
                        }
                      }
                    }
                  } catch (e) {}
                }
                span.style.left = leftPx + 'px';
                if (transforms.length > 0) {
                  span.style.transform = transforms.join(' ');
                }
                frag.appendChild(span);
                if (item.hasEOL) {
                  frag.appendChild(document.createTextNode('\\n'));
                }
              }
              textLayerDiv.appendChild(frag);
              applyPdfPageHighlights(clamped);
              if (savedSelectionSnap && restoreSelectionSnapshot(savedSelectionSnap)) {
                post(getSelectionPayload());
              }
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

      // Single cohesive two-finger pinch-to-zoom handler; 1-finger pan and long-press
      // text selection stay 100% native inside #pdf-scroll-container.
      function touchDist(t0, t1) {
        var dx = t0.clientX - t1.clientX;
        var dy = t0.clientY - t1.clientY;
        return Math.hypot(dx, dy);
      }

      var scrollerEl = document.getElementById('pdf-scroll-container');
      var surfaceEl = document.getElementById('page-surface');
      if (scrollerEl && surfaceEl) {
        scrollerEl.addEventListener('touchstart', function (e) {
          if (e.touches && e.touches.length === 2) {
            isPinching = true;
            pinchStartDist = touchDist(e.touches[0], e.touches[1]);
            pinchStartZoom = zoomScale;
            pinchCurrentRatio = 1.0;
            var rect = scrollerEl.getBoundingClientRect ? scrollerEl.getBoundingClientRect() : { left: 0, top: 0 };
            pinchMidX = ((e.touches[0].clientX + e.touches[1].clientX) / 2) - rect.left;
            pinchMidY = ((e.touches[0].clientY + e.touches[1].clientY) / 2) - rect.top;
            pinchContentX = scrollerEl.scrollLeft + pinchMidX;
            pinchContentY = scrollerEl.scrollTop + pinchMidY;
            var surfRect = surfaceEl.getBoundingClientRect ? surfaceEl.getBoundingClientRect() : rect;
            var originX = Math.max(0, ((e.touches[0].clientX + e.touches[1].clientX) / 2) - surfRect.left);
            var originY = Math.max(0, ((e.touches[0].clientY + e.touches[1].clientY) / 2) - surfRect.top);
            surfaceEl.style.willChange = 'transform';
            surfaceEl.style.transformOrigin = Math.round(originX) + 'px ' + Math.round(originY) + 'px';
          }
        }, { passive: true });

        scrollerEl.addEventListener('touchmove', function (e) {
          if (!isPinching || !e.touches || e.touches.length !== 2 || pinchStartDist < 10) return;
          e.preventDefault();
          var dist = touchDist(e.touches[0], e.touches[1]);
          var nextZoom = Math.max(0.75, Math.min(3.0, pinchStartZoom * (dist / pinchStartDist)));
          pinchCurrentRatio = nextZoom / zoomScale;
          surfaceEl.style.transform = 'scale(' + pinchCurrentRatio.toFixed(3) + ')';
        }, { passive: false });

        function endPinch() {
          if (!isPinching) return;
          isPinching = false;
          var committed = Math.max(0.75, Math.min(3.0, Math.round(zoomScale * pinchCurrentRatio * 20) / 20));
          if (committed <= 1.03 && committed >= 0.97) {
            committed = 1.0;
          }
          var anchorRatioX = scrollerEl.scrollWidth > 0 ? pinchContentX / scrollerEl.scrollWidth : 0;
          var anchorRatioY = scrollerEl.scrollHeight > 0 ? pinchContentY / scrollerEl.scrollHeight : 0;
          var vx = pinchMidX;
          var vy = pinchMidY;
          pinchStartDist = 0;
          pinchCurrentRatio = 1.0;
          surfaceEl.style.transform = '';
          surfaceEl.style.willChange = '';
          surfaceEl.style.transformOrigin = 'top left';
          if (Math.abs(committed - zoomScale) >= 0.02) {
            zoomScale = committed;
            post({ type: 'zoomChanged', zoom: zoomScale });
            renderPage(currentPage, {
              preserveScroll: true,
              anchorRatioX: anchorRatioX,
              anchorRatioY: anchorRatioY,
              anchorViewportX: vx,
              anchorViewportY: vy,
            });
          }
        }
        scrollerEl.addEventListener('touchend', endPinch, { passive: true });
        scrollerEl.addEventListener('touchcancel', endPinch, { passive: true });
      }

      window.addEventListener('resize', function () {
        if (!pdfDoc || isPinching) return;
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(function () {
          renderPage(currentPage, { preserveScroll: true });
        }, 180);
      });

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
              renderPage(initialPage || 1, { preserveScroll: false });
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
          renderPage(num, { preserveScroll: false });
        },
        setZoom: function (scale) {
          zoomScale = Math.max(0.75, Math.min(3.0, scale));
          renderPage(currentPage, { preserveScroll: true });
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
        getSelectionPayload: getSelectionPayload,
        copySelection: function () {
          var payload = getSelectionPayload();
          if (!payload.text) {
            post({ type: 'copied', ok: false, text: '' });
            return false;
          }
          var ok = false;
          try {
            if (document.execCommand) {
              ok = Boolean(document.execCommand('copy'));
            }
          } catch (e) {}
          if (!ok && navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(payload.text).then(function () {
              post({ type: 'copied', ok: true, text: payload.text });
            }).catch(function () {
              post({ type: 'copied', ok: false, text: payload.text });
            });
            return true;
          }
          post({ type: 'copied', ok: ok, text: payload.text });
          return ok;
        },
        clearSelection: function () {
          try {
            var sel = window.getSelection();
            if (sel && sel.removeAllRanges) sel.removeAllRanges();
          } catch (e) {}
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
          var hlLayer = document.getElementById('highlight-layer');
          if (hlLayer) { hlLayer.innerHTML = ''; }
          if (pdfDoc && pdfDoc.destroy) {
            try { pdfDoc.destroy(); } catch (e) {}
          }
          pdfDoc = null;
        }
      };

      var selectionTimer = null;
      document.addEventListener('selectionchange', function () {
        if (isPinching) return;
        if (selectionTimer) clearTimeout(selectionTimer);
        selectionTimer = setTimeout(function () {
          if (isPinching) return;
          post(getSelectionPayload());
        }, 180);
      });

      post({ type: 'shellReady' });
    })();
  </script>
</body>
</html>`;
}
