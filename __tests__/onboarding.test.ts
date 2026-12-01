import { describe, expect, it } from '@jest/globals';
import {
  CURRENT_ONBOARDING_VERSION,
  decideColdLaunchOnboarding,
  decideOnboardingMode,
  shouldShowPermissionPrimer,
  shouldSuppressOnboardingOnLaunch,
} from '../src/utils/onboardingState';

describe('PROD2-1: Onboarding & What’s New state transitions', () => {
  it('returns onboarding for null, undefined, or empty seenVersion', () => {
    expect(decideOnboardingMode(null)).toBe('onboarding');
    expect(decideOnboardingMode(undefined)).toBe('onboarding');
    expect(decideOnboardingMode('')).toBe('onboarding');
    expect(decideOnboardingMode('   ')).toBe('onboarding');
  });

  it('returns onboarding for invalid or corrupt seenVersion values', () => {
    expect(decideOnboardingMode('corrupt-value')).toBe('onboarding');
    expect(decideOnboardingMode('v2.1.0')).toBe('onboarding');
    expect(decideOnboardingMode('2.1')).toBe('onboarding');
    expect(decideOnboardingMode('2.1.0-rc1')).toBe('onboarding');
  });

  it('returns whats_new when seenVersion is older than current version', () => {
    expect(decideOnboardingMode('2.0.0', '2.1.0')).toBe('whats_new');
    expect(decideOnboardingMode('1.9.0', '2.1.0')).toBe('whats_new');
    expect(decideOnboardingMode('2.0.9', CURRENT_ONBOARDING_VERSION)).toBe('whats_new');
  });

  it('returns none when seenVersion equals or exceeds current version', () => {
    expect(decideOnboardingMode('2.1.0', '2.1.0')).toBe('none');
    expect(decideOnboardingMode('2.2.0', '2.1.0')).toBe('none');
    expect(decideOnboardingMode('3.0.0', '2.1.0')).toBe('none');
  });
});

describe('PROD2-1: Permission primer gating', () => {
  it('shows primer ONLY when status is undetermined', () => {
    expect(shouldShowPermissionPrimer('undetermined')).toBe(true);
  });

  it('never shows primer for granted, limited, denied, or missing status', () => {
    expect(shouldShowPermissionPrimer('granted')).toBe(false);
    expect(shouldShowPermissionPrimer('limited')).toBe(false);
    expect(shouldShowPermissionPrimer('denied')).toBe(false);
    expect(shouldShowPermissionPrimer(null)).toBe(false);
    expect(shouldShowPermissionPrimer(undefined)).toBe(false);
  });
});

describe('QA3-4 / IOS3-1: Cold-launch onboarding collision suppression', () => {
  it('suppresses onboarding when a pending URL is present', () => {
    expect(shouldSuppressOnboardingOnLaunch({ hasPendingUrl: true, hasPendingQuickAction: false })).toBe(true);
    expect(decideColdLaunchOnboarding(null, { hasPendingUrl: true, hasPendingQuickAction: false })).toBe('none');
  });

  it('suppresses onboarding when a pending Quick Action is present', () => {
    expect(shouldSuppressOnboardingOnLaunch({ hasPendingUrl: false, hasPendingQuickAction: true })).toBe(true);
    expect(decideColdLaunchOnboarding('2.0.0', { hasPendingUrl: false, hasPendingQuickAction: true }, '2.1.0')).toBe('none');
  });

  it('suppresses onboarding when both URL and Quick Action are present', () => {
    expect(shouldSuppressOnboardingOnLaunch({ hasPendingUrl: true, hasPendingQuickAction: true })).toBe(true);
    expect(decideColdLaunchOnboarding(null, { hasPendingUrl: true, hasPendingQuickAction: true })).toBe('none');
  });

  it('allows normal onboarding decision when neither URL nor Quick Action is pending', () => {
    expect(shouldSuppressOnboardingOnLaunch({ hasPendingUrl: false, hasPendingQuickAction: false })).toBe(false);
    expect(decideColdLaunchOnboarding(null, { hasPendingUrl: false, hasPendingQuickAction: false })).toBe('onboarding');
    expect(decideColdLaunchOnboarding('2.0.0', { hasPendingUrl: false, hasPendingQuickAction: false }, '2.1.0')).toBe('whats_new');
    expect(decideColdLaunchOnboarding('2.1.0', { hasPendingUrl: false, hasPendingQuickAction: false }, '2.1.0')).toBe('none');
  });
});
