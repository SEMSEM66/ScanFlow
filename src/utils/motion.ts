import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

export interface MotionConfig {
  reduced: boolean;
  durationFast: number;
  durationNormal: number;
  durationSlow: number;
  shakeStepDuration: number;
  spring: {
    damping: number;
    stiffness: number;
    mass: number;
  };
}

/**
 * Pure animation configuration derived from the user's Reduce Motion preference.
 * Returns zero-duration instant transitions when `reduced === true`,
 * and iOS timing/spring defaults when `false`.
 */
export function motionConfig(reduced: boolean): MotionConfig {
  if (reduced) {
    return {
      reduced: true,
      durationFast: 0,
      durationNormal: 0,
      durationSlow: 0,
      shakeStepDuration: 0,
      spring: {
        damping: 500,
        stiffness: 1000,
        mass: 1,
      },
    };
  }

  return {
    reduced: false,
    durationFast: 180,
    durationNormal: 280,
    durationSlow: 400,
    shakeStepDuration: 45,
    spring: {
      damping: 20,
      stiffness: 260,
      mass: 1,
    },
  };
}

let reduceMotionState = false;
const listeners = new Set<(reduced: boolean) => void>();

function notifyListeners(enabled: boolean): void {
  reduceMotionState = enabled;
  for (const listener of listeners) {
    listener(enabled);
  }
}

// Single shared AccessibilityInfo subscription for the entire app.
if (typeof AccessibilityInfo?.isReduceMotionEnabled === 'function') {
  AccessibilityInfo.isReduceMotionEnabled()
    .then((enabled) => {
      notifyListeners(Boolean(enabled));
    })
    .catch(() => {
      notifyListeners(false);
    });

  if (typeof AccessibilityInfo?.addEventListener === 'function') {
    AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      notifyListeners(Boolean(enabled));
    });
  }
}

/** Returns the current cached iOS Reduce Motion setting. */
export function isReduceMotionEnabled(): boolean {
  return reduceMotionState;
}

/** React hook that subscribes to the shared Reduce Motion state. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(reduceMotionState);

  useEffect(() => {
    setReduced(reduceMotionState);
    listeners.add(setReduced);
    return () => {
      listeners.delete(setReduced);
    };
  }, []);

  return reduced;
}
