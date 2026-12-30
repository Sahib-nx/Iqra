import { breakpoints, layoutMetrics } from './tokens';

export type WindowSizeClass = 'compact' | 'medium' | 'expanded';

export interface ResponsiveLayoutInfo {
  width: number;
  height: number;
  sizeClass: WindowSizeClass;
  isPhone: boolean;
  isTablet: boolean;
  isLandscape: boolean;
  navigationMode: 'bottom-tabs' | 'rail';
  showRailLabelsExpanded: boolean;
  contentMaxWidth: number;
}

/**
 * Classifies layout strictly from available window width (never device model),
 * matching the specification's mobile-first and tablet-first rules.
 */
export function getWindowSizeClass(width: number): WindowSizeClass {
  if (!Number.isFinite(width) || width < breakpoints.mediumMin) {
    return 'compact';
  }
  if (width < breakpoints.expandedMin) {
    return 'medium';
  }
  return 'expanded';
}

export function getResponsiveLayout(width: number, height: number): ResponsiveLayoutInfo {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 0;
  const safeHeight = Number.isFinite(height) && height > 0 ? height : 0;
  const sizeClass = getWindowSizeClass(safeWidth);
  const isTablet = sizeClass !== 'compact';
  const showRailLabelsExpanded = safeWidth >= 1024;

  return {
    width: safeWidth,
    height: safeHeight,
    sizeClass,
    isPhone: !isTablet,
    isTablet,
    isLandscape: safeWidth > safeHeight,
    navigationMode: isTablet ? 'rail' : 'bottom-tabs',
    showRailLabelsExpanded,
    contentMaxWidth:
      sizeClass === 'compact'
        ? safeWidth
        : sizeClass === 'medium'
          ? Math.min(safeWidth, layoutMetrics.maxReadingWidth)
          : layoutMetrics.maxContentWidth,
  };
}
