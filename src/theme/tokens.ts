export const lightColors = {
  background: '#FBF9F5', // warm ivory / off-white matching bearbeiten.png
  surface: '#FFFFFF',
  surfaceSubdued: '#FAF8F3', // calibrated for >= 4.5:1 text contrast with primary and danger
  surfaceVariant: '#EFECE6',
  card: '#FFFFFF',
  cardBorder: '#E8E5DF',
  
  textPrimary: '#111111',
  textSecondary: '#6C6C70',
  textMuted: '#636366', // calibrated >= 5.5:1 on background (#FBF9F5: 5.69:1) and surface (5.99:1)
  textInverse: '#FFFFFF',
  onPrimary: '#FFFFFF', // >= 4.5:1 on primary (#0066FF: 4.83:1)
  
  primary: '#0066FF', // Vibrant iOS Blue from design mocks
  primarySubdued: '#F4F8FF', // calibrated >= 4.5:1 with primary (4.54:1)
  primaryBorder: '#B8D5FF',
  primaryText: '#0066FF', // >= 4.5:1 on primarySubdued (#F4F8FF: 4.54:1), surface & surfaceSubdued
  
  success: '#34C759',
  danger: '#D70015', // calibrated >= 5.1:1 on bg/surface, >= 4.7:1 on dangerSubdued
  dangerSubdued: '#FFEDEC',
  dangerText: '#D70015',
  warning: '#FF9500',
  
  favorite: '#D97706', // warm amber for icons/badges (>= 3.0:1 on bg)
  favoriteText: '#9A5B00', // calibrated >= 4.7:1 on surfaceSubdued, >= 5.1:1 on bg
  
  border: '#E8E5DF',
  borderLight: '#F3F0EA',
  separator: '#ECE9E3',
  
  searchBackground: '#EAE8E3',
  tabBarBackground: '#FFFFFF',
  tabBarBorder: '#E8E5DF',

  overlayScrim: 'rgba(0, 0, 0, 0.45)',
  
  // Camera specific overlays
  cameraOverlay: 'rgba(0, 0, 0, 0.65)',
  cameraGuides: '#00D2FF', // Cyan glowing corner guides
  cameraButton: 'rgba(255, 255, 255, 0.25)',
  
  // Shadows
  shadowColor: '#000000',
  shadowOpacity: 0.05,
};

export const darkColors: typeof lightColors = {
  background: '#0D0E11',
  surface: '#1A1B20',
  surfaceSubdued: '#25262C',
  surfaceVariant: '#2D2E35',
  card: '#1A1B20',
  cardBorder: '#2B2D35',
  
  textPrimary: '#F6F6F7',
  textSecondary: '#A0A2AA',
  textMuted: '#9496A1', // calibrated >= 5.0:1 on surfaceSubdued (5.13:1) and bg (6.56:1)
  textInverse: '#111111',
  onPrimary: '#FFFFFF', // calibrated >= 4.5:1 with dark primary (#1C70E8: 4.63:1)
  
  primary: '#1C70E8', // calibrated for >= 4.5:1 with onPrimary (#FFFFFF) and >= 3.0:1 on dark surfaces
  primarySubdued: '#0C1A30',
  primaryBorder: '#234C8C',
  primaryText: '#5EA1FF', // >= 4.5:1 on primarySubdued (#0C1A30: 6.65:1), surface & surfaceSubdued (>= 5.13:1)
  
  success: '#30D158',
  danger: '#FF453A', // >= 5.0:1 on dark surface, >= 4.5:1 on dangerSubdued
  dangerSubdued: '#3B1A18',
  dangerText: '#FF5247', // >= 4.5:1 on surfaceSubdued (#25262C), surface, primarySubdued, and dangerSubdued
  warning: '#FF9F0A',
  
  favorite: '#FBBF24',
  favoriteText: '#FBBF24', // >= 9.0:1 on dark surfaces
  
  border: '#2B2D35',
  borderLight: '#353742',
  separator: '#272932',
  
  searchBackground: '#202229',
  tabBarBackground: '#16171C',
  tabBarBorder: '#2B2D35',

  overlayScrim: 'rgba(0, 0, 0, 0.65)',
  
  cameraOverlay: 'rgba(0, 0, 0, 0.75)',
  cameraGuides: '#00D2FF',
  cameraButton: 'rgba(255, 255, 255, 0.2)',
  
  shadowColor: '#000000',
  shadowOpacity: 0.2,
};

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  base: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
  hero: 40,
} as const;

/** Soft shadows – always on a wrapper view, never on a view that clips (overflow: 'hidden'). */
export const shadows = {
  low: { shadowOffset: { width: 0, height: 1 }, shadowRadius: 3, shadowOpacity: 0.08 },
  card: { shadowOffset: { width: 0, height: 2 }, shadowRadius: 6, shadowOpacity: 0.06 },
  raised: { shadowOffset: { width: 0, height: 4 }, shadowRadius: 10, shadowOpacity: 0.1 },
} as const;

export type ShadowLevel = keyof typeof shadows;

export const typography = {
  largeTitle: {
    fontSize: 34,
    lineHeight: 41,
    fontWeight: '700' as const,
    letterSpacing: 0.35,
  },
  title1: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700' as const,
    letterSpacing: 0.3,
  },
  title2: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '600' as const,
    letterSpacing: -0.2,
  },
  title3: {
    fontSize: 20,
    lineHeight: 25,
    fontWeight: '600' as const,
    letterSpacing: -0.15,
  },
  headline: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600' as const,
  },
  body: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '400' as const,
  },
  bodyMedium: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '500' as const,
  },
  bodyBold: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600' as const,
  },
  callout: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '400' as const,
  },
  subhead: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '400' as const,
  },
  footnote: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400' as const,
  },
  caption1: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500' as const,
  },
  caption2: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500' as const,
  },
} as const;
