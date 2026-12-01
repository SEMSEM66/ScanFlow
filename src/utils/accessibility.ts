import { useCallback, useEffect, useRef } from 'react';
import { AccessibilityInfo, AppState, type AppStateStatus } from 'react-native';
import { useAppLock } from '../components/AppLockOverlay';

export interface AnnouncementContext {
  isLocked: boolean;
  appState: AppStateStatus | string;
}

/**
 * Pure guard deciding whether a VoiceOver announcement is permitted.
 *
 * Privacy / Security (G1 / G5):
 * - Never announce while the app is locked (`isLocked === true`).
 * - Never announce when the app is not in the foreground (`appState !== 'active'`).
 * - Never announce empty/whitespace-only strings.
 * - Callers must pass generic localized status phrases only (never document titles or OCR text).
 */
export function shouldAnnounce(message: string, ctx: AnnouncementContext): boolean {
  if (ctx.isLocked) return false;
  if (ctx.appState !== 'active') return false;
  if (typeof message !== 'string' || message.trim().length === 0) return false;
  return true;
}

/**
 * Safely posts a VoiceOver accessibility announcement only when unlocked and active.
 * Returns true if `AccessibilityInfo.announceForAccessibility` was invoked, false otherwise.
 */
export function announceForAccessibilitySafe(
  message: string,
  opts: { isLocked: boolean; appState?: AppStateStatus | string }
): boolean {
  const appState = opts.appState ?? (typeof AppState?.currentState === 'string' ? AppState.currentState : 'unknown');
  if (!shouldAnnounce(message, { isLocked: opts.isLocked, appState })) {
    return false;
  }

  try {
    if (typeof AccessibilityInfo?.announceForAccessibility === 'function') {
      AccessibilityInfo.announceForAccessibility(message.trim());
      return true;
    }
  } catch {
    // Never let an accessibility announcement failure break user flows.
  }
  return false;
}

/**
 * Hook returning a lock-guarded `announce(message)` callback that always checks
 * the latest `isLocked` state (even after async operations complete).
 */
export function useSafeAnnouncement(): (message: string) => boolean {
  const { isLocked } = useAppLock();
  const isLockedRef = useRef(isLocked);

  useEffect(() => {
    isLockedRef.current = isLocked;
  }, [isLocked]);

  return useCallback((message: string) => {
    return announceForAccessibilitySafe(message, { isLocked: isLockedRef.current });
  }, []);
}
