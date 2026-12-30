import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';

import { NotoNastaliqUrdu_400Regular } from '@expo-google-fonts/noto-nastaliq-urdu/400Regular';
import { NotoNaskhArabic_400Regular } from '@expo-google-fonts/noto-naskh-arabic/400Regular';
import { Amiri_400Regular } from '@expo-google-fonts/amiri/400Regular';
import { Literata_400Regular } from '@expo-google-fonts/literata/400Regular';
import type { UrduScriptPreference } from '@/domain/models';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const pdfMinAsset = require('../../assets/vendor/pdfjs/pdf.min.txt') as number;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pdfWorkerAsset = require('../../assets/vendor/pdfjs/pdf.worker.min.txt') as number;

let cachedPdfJsSource: string | null = null;
const fontCssCache = new Map<string, string>();

/**
 * Loads the bundled offline PDF.js worker + legacy UMD script as UTF-8 text once.
 * Loading pdf.worker first populates globalThis.pdfjsWorker so PDF.js runs in
 * 100% offline fake-worker mode with zero network requests or blob workers.
 */
export async function loadOfflinePdfJsScript(): Promise<string> {
  if (cachedPdfJsSource) {
    return cachedPdfJsSource;
  }
  const workerAsset = Asset.fromModule(pdfWorkerAsset);
  const libAsset = Asset.fromModule(pdfMinAsset);
  await Promise.all([
    workerAsset.localUri ? Promise.resolve() : workerAsset.downloadAsync(),
    libAsset.localUri ? Promise.resolve() : libAsset.downloadAsync(),
  ]);
  if (!workerAsset.localUri || !libAsset.localUri) {
    throw new Error('Offline PDF engine assets could not be loaded.');
  }
  const [workerCode, libCode] = await Promise.all([
    new File(workerAsset.localUri).text(),
    new File(libAsset.localUri).text(),
  ]);
  const combined = `${workerCode}\n;\n${libCode}\n;true;`;
  cachedPdfJsSource = combined;
  return combined;
}

/**
 * Loads the bundled static TTF for the active reader language/script as an
 * inline base64 @font-face rule so EPUB chapters render offline with exact
 * Maktabah typography (including Nastaliq <-> Naskh live switching).
 */
export async function loadEpubFontFaceCss(
  language: 'en' | 'ur' | 'ar' | 'mixed',
  urduScript: UrduScriptPreference
): Promise<string> {
  const key = `${language}:${urduScript}`;
  const cached = fontCssCache.get(key);
  if (cached) {
    return cached;
  }

  let family = 'IqraLatin';
  let moduleRef: number = Literata_400Regular;

  if (language === 'ur') {
    if (urduScript === 'naskh') {
      family = 'IqraUrduNaskh';
      moduleRef = NotoNaskhArabic_400Regular;
    } else {
      family = 'IqraUrduNastaliq';
      moduleRef = NotoNastaliqUrdu_400Regular;
    }
  } else if (language === 'ar') {
    family = 'IqraArabic';
    moduleRef = Amiri_400Regular;
  }

  const asset = Asset.fromModule(moduleRef);
  if (!asset.localUri) {
    await asset.downloadAsync();
  }
  if (!asset.localUri) {
    return '';
  }

  const file = new File(asset.localUri);
  const b64 = await file.base64();
  const css = `@font-face { font-family: '${family}'; src: url(data:font/ttf;base64,${b64}) format('truetype'); font-weight: 400; font-style: normal; font-display: swap; }`;
  fontCssCache.set(key, css);
  return css;
}
