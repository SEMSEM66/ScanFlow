/**
 * Pure onboarding & permission-primer gating logic.
 * Free of React / Expo imports so it can be unit-tested in Node.
 */

export const CURRENT_ONBOARDING_VERSION = '2.1.0';

export type OnboardingPromptMode = 'onboarding' | 'whats_new' | 'none';

export type PermissionStatusLike = 'undetermined' | 'granted' | 'denied' | 'limited' | string | null | undefined;

interface SemverParts {
  major: number;
  minor: number;
  patch: number;
}

function parseSemver(raw: unknown): SemverParts | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(trimmed);
  if (!match) return null;
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = Number.parseInt(match[3], 10);
  if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) {
    return null;
  }
  return { major, minor, patch };
}

function compareSemver(a: SemverParts, b: SemverParts): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

/**
 * Decides whether to show full first-run onboarding, a concise "What's New"
 * sheet, or nothing based on the persisted `seenVersion`.
 *
 * - `null` / `undefined` / empty / corrupt value -> `'onboarding'`
 * - valid semver `< currentVersion` (e.g. `'2.0.0'`) -> `'whats_new'`
 * - valid semver `>= currentVersion` (e.g. `'2.1.0'`) -> `'none'`
 */
export function decideOnboardingMode(
  seenVersion: string | null | undefined,
  currentVersion: string = CURRENT_ONBOARDING_VERSION
): OnboardingPromptMode {
  const seen = parseSemver(seenVersion);
  if (!seen) return 'onboarding';
  const current = parseSemver(currentVersion);
  if (!current) return 'none';
  return compareSemver(seen, current) < 0 ? 'whats_new' : 'none';
}

export interface ColdLaunchOnboardingContext {
  hasPendingUrl: boolean;
  hasPendingQuickAction: boolean;
}

/**
 * Returns true ONLY when the OS permission has never been requested yet (`'undetermined'`).
 * Never triggers for `'granted'`, `'denied'`, or iOS 14+ `'limited'` photo library access.
 */
export function shouldShowPermissionPrimer(status: PermissionStatusLike): boolean {
  return status === 'undetermined';
}

/**
 * Suppresses cold-launch onboarding / "What's New" modal when the app was
 * opened via an incoming file URL ("Open in ScanFlow") or a Home Screen Quick
 * Action, preventing modal/navigation/scanner collisions on that launch.
 */
export function shouldSuppressOnboardingOnLaunch(ctx: ColdLaunchOnboardingContext): boolean {
  return Boolean(ctx.hasPendingUrl || ctx.hasPendingQuickAction);
}

/**
 * Combines cold-launch collision suppression with persisted version gating.
 * Does NOT mark onboarding as seen when suppressed so normal launches still show it.
 */
export function decideColdLaunchOnboarding(
  seenVersion: string | null | undefined,
  ctx: ColdLaunchOnboardingContext,
  currentVersion: string = CURRENT_ONBOARDING_VERSION
): OnboardingPromptMode {
  if (shouldSuppressOnboardingOnLaunch(ctx)) return 'none';
  return decideOnboardingMode(seenVersion, currentVersion);
}
