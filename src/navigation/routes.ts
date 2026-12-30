export type AppRouteKey = 'home' | 'library' | 'rooms' | 'knowledge' | 'settings';

export interface PrimaryNavItem {
  key: AppRouteKey;
  label: string;
  shortLabel: string;
  glyph: string;
  href: '/' | '/library' | '/rooms' | '/knowledge' | '/settings';
  accessibilityLabel: string;
}

export const PRIMARY_NAV_ITEMS: readonly PrimaryNavItem[] = [
  {
    key: 'home',
    label: 'Home',
    shortLabel: 'Home',
    glyph: 'H',
    href: '/',
    accessibilityLabel: 'Home tab',
  },
  {
    key: 'library',
    label: 'Library',
    shortLabel: 'Library',
    glyph: 'L',
    href: '/library',
    accessibilityLabel: 'Library tab',
  },
  {
    key: 'rooms',
    label: 'Rooms',
    shortLabel: 'Rooms',
    glyph: 'R',
    href: '/rooms',
    accessibilityLabel: 'Reading rooms tab',
  },
  {
    key: 'knowledge',
    label: 'Knowledge',
    shortLabel: 'Vault',
    glyph: 'K',
    href: '/knowledge',
    accessibilityLabel: 'Knowledge vault tab',
  },
  {
    key: 'settings',
    label: 'Settings',
    shortLabel: 'Settings',
    glyph: 'S',
    href: '/settings',
    accessibilityLabel: 'Profile and settings tab',
  },
];

export function resolveRouteKey(pathname: string): AppRouteKey {
  if (pathname.startsWith('/library')) {
    return 'library';
  }
  if (pathname.startsWith('/rooms')) {
    return 'rooms';
  }
  if (pathname.startsWith('/knowledge')) {
    return 'knowledge';
  }
  if (pathname.startsWith('/settings')) {
    return 'settings';
  }
  return 'home';
}
