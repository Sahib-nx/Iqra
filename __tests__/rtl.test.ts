import {
  isRtlLanguage,
  logicalPadding,
  rowDirection,
  scriptLineHeightMultiplier,
  textAlignForDirection,
  trailingBorderStyle,
  writingDirectionForLanguage,
} from '@/theme/rtl';

describe('RTL layout helpers', () => {
  it('identifies Urdu and Arabic as RTL and English as LTR', () => {
    expect(isRtlLanguage('ur')).toBe(true);
    expect(isRtlLanguage('ar')).toBe(true);
    expect(isRtlLanguage('en')).toBe(false);
  });

  it('returns correct writingDirection values', () => {
    expect(writingDirectionForLanguage('ur')).toBe('rtl');
    expect(writingDirectionForLanguage('ar')).toBe('rtl');
    expect(writingDirectionForLanguage('en')).toBe('ltr');
  });

  it('mirrors logical text alignment for RTL vs LTR', () => {
    expect(textAlignForDirection(false, 'start')).toBe('left');
    expect(textAlignForDirection(true, 'start')).toBe('right');
    expect(textAlignForDirection(false, 'end')).toBe('right');
    expect(textAlignForDirection(true, 'end')).toBe('left');
    expect(textAlignForDirection(true, 'center')).toBe('center');
    expect(textAlignForDirection(false, 'center')).toBe('center');
  });

  it('uses logical paddingStart/paddingEnd instead of physical left/right', () => {
    const style = logicalPadding({ start: 16, end: 8, top: 4, bottom: 12 });
    expect(style).toEqual({
      paddingStart: 16,
      paddingEnd: 8,
      paddingTop: 4,
      paddingBottom: 12,
    });
    expect(style).not.toHaveProperty('paddingLeft');
    expect(style).not.toHaveProperty('paddingRight');
  });

  it('flips row direction and trailing border edge for RTL', () => {
    expect(rowDirection(false)).toBe('row');
    expect(rowDirection(true)).toBe('row-reverse');
    expect(trailingBorderStyle(false, 1, '#000')).toEqual({
      borderRightWidth: 1,
      borderRightColor: '#000',
    });
    expect(trailingBorderStyle(true, 1, '#000')).toEqual({
      borderLeftWidth: 1,
      borderLeftColor: '#000',
    });
  });

  it('applies extra vertical line-height clearance for Urdu and Arabic scripts', () => {
    expect(scriptLineHeightMultiplier('ur')).toBeGreaterThan(scriptLineHeightMultiplier('en'));
    expect(scriptLineHeightMultiplier('ar')).toBeGreaterThan(scriptLineHeightMultiplier('en'));
    expect(scriptLineHeightMultiplier('en')).toBe(1.0);
  });
});
