import {
  getResponsiveLayout,
  getWindowSizeClass,
} from '@/theme/breakpoints';

describe('responsive breakpoints', () => {
  it('classifies compact phone widths (< 600dp)', () => {
    expect(getWindowSizeClass(320)).toBe('compact');
    expect(getWindowSizeClass(390)).toBe('compact');
    expect(getWindowSizeClass(599)).toBe('compact');
  });

  it('classifies medium tablet / landscape phone widths (600–839dp)', () => {
    expect(getWindowSizeClass(600)).toBe('medium');
    expect(getWindowSizeClass(768)).toBe('medium');
    expect(getWindowSizeClass(839)).toBe('medium');
  });

  it('classifies expanded tablet widths (>= 840dp)', () => {
    expect(getWindowSizeClass(840)).toBe('expanded');
    expect(getWindowSizeClass(1024)).toBe('expanded');
    expect(getWindowSizeClass(1280)).toBe('expanded');
  });

  it('handles invalid or non-positive widths safely as compact', () => {
    expect(getWindowSizeClass(0)).toBe('compact');
    expect(getWindowSizeClass(-100)).toBe('compact');
    expect(getWindowSizeClass(Number.NaN)).toBe('compact');
  });

  it('selects bottom tabs for phone and side rail for tablet', () => {
    const phone = getResponsiveLayout(390, 844);
    expect(phone.isPhone).toBe(true);
    expect(phone.isTablet).toBe(false);
    expect(phone.navigationMode).toBe('bottom-tabs');
    expect(phone.contentMaxWidth).toBe(390);
    expect(phone.isLandscape).toBe(false);

    const smallTablet = getResponsiveLayout(768, 1024);
    expect(smallTablet.isTablet).toBe(true);
    expect(smallTablet.navigationMode).toBe('rail');
    expect(smallTablet.showRailLabelsExpanded).toBe(false);
    expect(smallTablet.contentMaxWidth).toBe(680);

    const largeTablet = getResponsiveLayout(1280, 800);
    expect(largeTablet.isTablet).toBe(true);
    expect(largeTablet.isLandscape).toBe(true);
    expect(largeTablet.navigationMode).toBe('rail');
    expect(largeTablet.showRailLabelsExpanded).toBe(true);
    expect(largeTablet.contentMaxWidth).toBe(960);
  });
});
