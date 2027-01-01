import fs from 'node:fs';
import path from 'node:path';

import {
  IQRA_WORDMARK_PATH,
  IQRA_WORDMARK_VIEWBOX,
} from '@/components/brand/IqraWordmark';
import { IQRA_FONT_MAP, resolveFontFamily } from '@/theme/fonts';
import { brandColors, darkPalette, lightPalette } from '@/theme/tokens';

function contrastRatio(hexA: string, hexB: string): number {
  const lum = (hex: string): number => {
    const clean = hex.replace('#', '');
    const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
    const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
    const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
    const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const l1 = lum(hexA);
  const l2 = lum(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function readPngSize(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  expect(buf.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

describe('Brand Identity System — اقرأ (Iqra)', () => {
  it('matches official Board hex tokens and keeps all core text pairs WCAG AA compliant', () => {
    expect(brandColors.deepEmerald).toBe('#0A3A2A');
    expect(brandColors.burnishedGold).toBe('#D4AF6A');
    expect(brandColors.parchment).toBe('#F7F4EE');
    expect(brandColors.scholarInk).toBe('#141816');
    expect(brandColors.softSage).toBe('#D8E3DF');

    expect(lightPalette.background).toBe('#F7F4EE');
    expect(lightPalette.textPrimary).toBe('#141816');
    expect(lightPalette.accent).toBe('#0A3A2A');
    expect(lightPalette.accentSubtle).toBe('#D8E3DF');
    expect(lightPalette.brandMark).toBe('#0A3A2A');

    expect(darkPalette.brandMark).toBe('#D4AF6A');
    expect(darkPalette.accent).toBe('#D4AF6A');

    expect(contrastRatio(lightPalette.textPrimary, lightPalette.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(lightPalette.textSecondary, lightPalette.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(lightPalette.accent, lightPalette.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(lightPalette.onAccent, lightPalette.accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(lightPalette.highlight, lightPalette.background)).toBeGreaterThanOrEqual(4.5);

    expect(contrastRatio(darkPalette.textPrimary, darkPalette.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(darkPalette.textSecondary, darkPalette.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(darkPalette.brandMark, brandColors.deepEmerald)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(darkPalette.brandMark, darkPalette.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(darkPalette.onAccent, darkPalette.accent)).toBeGreaterThanOrEqual(4.5);
  });

  it('loads and resolves official Reading & UI font families while preserving Urdu script toggle', () => {
    expect(Object.keys(IQRA_FONT_MAP)).toEqual(
      expect.arrayContaining([
        'Amiri_400Regular',
        'Amiri_700Bold',
        'Literata_400Regular',
        'Literata_600SemiBold',
        'IBMPlexSansArabic_400Regular',
        'IBMPlexSansArabic_600SemiBold',
        'Inter_400Regular',
        'Inter_500Medium',
        'Inter_600SemiBold',
        'NotoNastaliqUrdu_400Regular',
        'NotoNaskhArabic_400Regular',
      ])
    );

    expect(resolveFontFamily({ role: 'scripture', language: 'ar' })).toBe('Amiri_400Regular');
    expect(resolveFontFamily({ role: 'editorial', language: 'en' })).toBe('Literata_400Regular');
    expect(resolveFontFamily({ role: 'ui', language: 'ar' })).toBe('IBMPlexSansArabic_400Regular');
    expect(resolveFontFamily({ role: 'ui', language: 'ur', bold: true })).toBe('IBMPlexSansArabic_600SemiBold');
    expect(resolveFontFamily({ role: 'ui', language: 'en' })).toBe('Inter_400Regular');
    expect(resolveFontFamily({ role: 'ui', language: 'en', bold: true })).toBe('Inter_600SemiBold');
    expect(resolveFontFamily({ role: 'editorial', language: 'ur', urduScript: 'nastaliq' })).toBe('NotoNastaliqUrdu_400Regular');
    expect(resolveFontFamily({ role: 'editorial', language: 'ur', urduScript: 'naskh' })).toBe('NotoNaskhArabic_400Regular');
  });

  it('exposes intact pure-vector اقرأ SVG path data and RTL anti-mirroring guard', () => {
    expect(IQRA_WORDMARK_VIEWBOX).toBe('0 0 269.4 284.0');
    // 6 closed subpaths: hamza, initial alif, two ق dots, أ stem, ق+ر body, and inner ق counter loop
    const subpaths = IQRA_WORDMARK_PATH.match(/M\d/g) ?? [];
    expect(subpaths.length).toBe(6);

    const src = fs.readFileSync(path.resolve('src/components/brand/IqraWordmark.tsx'), 'utf8');
    expect(src).toContain("transform: [{ scaleX: 1 }]");
    expect(src).toContain('fillRule="evenodd"');
  });

  it('ships valid 1024x1024 PNG launcher, adaptive, splash, and notification assets', () => {
    const required = [
      'assets/images/icon.png',
      'assets/images/android-icon-foreground.png',
      'assets/images/android-icon-background.png',
      'assets/images/android-icon-monochrome.png',
      'assets/images/splash-icon.png',
      'assets/images/notification-icon.png',
    ];
    for (const rel of required) {
      const size = readPngSize(path.resolve(rel));
      expect(size).toEqual({ width: 1024, height: 1024 });
    }
  });
});
