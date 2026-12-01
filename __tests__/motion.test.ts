import { describe, expect, it, jest, beforeEach } from '@jest/globals';

jest.mock('react-native', () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: jest.fn(async () => false),
    addEventListener: jest.fn(() => ({ remove: jest.fn() })),
  },
}));

import { motionConfig } from '../src/utils/motion';

describe('Unified Reduce-Motion utility (src/utils/motion.ts)', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  describe('motionConfig (pure)', () => {
    it('returns zero-duration instant transitions when reduced is true', () => {
      const cfg = motionConfig(true);
      expect(cfg.reduced).toBe(true);
      expect(cfg.durationFast).toBe(0);
      expect(cfg.durationNormal).toBe(0);
      expect(cfg.durationSlow).toBe(0);
      expect(cfg.shakeStepDuration).toBe(0);
      expect(cfg.spring.stiffness).toBeGreaterThanOrEqual(1000);
    });

    it('returns iOS timing and spring defaults when reduced is false', () => {
      const cfg = motionConfig(false);
      expect(cfg.reduced).toBe(false);
      expect(cfg.durationFast).toBeGreaterThan(0);
      expect(cfg.durationNormal).toBeGreaterThan(cfg.durationFast);
      expect(cfg.durationSlow).toBeGreaterThan(cfg.durationNormal);
      expect(cfg.shakeStepDuration).toBeGreaterThan(0);
      expect(cfg.spring.damping).toBeGreaterThan(0);
      expect(cfg.spring.stiffness).toBeGreaterThan(0);
    });
  });

  it('registers only a single shared AccessibilityInfo reduceMotionChanged listener across motion + haptics', async () => {
    let changeHandler: ((enabled: boolean) => void) | null = null;
    const addEventListener = jest.fn((event: string, cb: (enabled: boolean) => void) => {
      if (event === 'reduceMotionChanged') changeHandler = cb;
      return { remove: jest.fn() };
    });
    const isReduceMotionEnabledMock = jest.fn(async () => false);
    const impactAsync = jest.fn(async () => {});
    const notificationAsync = jest.fn(async () => {});

    jest.doMock('react-native', () => ({
      AccessibilityInfo: {
        isReduceMotionEnabled: isReduceMotionEnabledMock,
        addEventListener,
      },
    }));
    jest.doMock('expo-haptics', () => ({
      ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
      NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
      impactAsync,
      notificationAsync,
      selectionAsync: jest.fn(async () => {}),
    }));

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const motion = require('../src/utils/motion') as typeof import('../src/utils/motion');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { haptics } = require('../src/utils/haptics') as typeof import('../src/utils/haptics');

    // Wait for initial async isReduceMotionEnabled() promise to settle
    await Promise.resolve();

    expect(addEventListener).toHaveBeenCalledTimes(1);
    expect(addEventListener).toHaveBeenCalledWith('reduceMotionChanged', expect.any(Function));
    expect(motion.isReduceMotionEnabled()).toBe(false);

    await haptics.light();
    expect(impactAsync).toHaveBeenCalledTimes(1);

    // Simulate iOS Reduce Motion toggled ON
    expect(changeHandler).not.toBeNull();
    changeHandler!(true);
    expect(motion.isReduceMotionEnabled()).toBe(true);

    // Impact haptics are suppressed when Reduce Motion is enabled
    await haptics.light();
    await haptics.medium();
    await haptics.heavy();
    expect(impactAsync).toHaveBeenCalledTimes(1);

    // Notification haptics (error/success) still fire for accessibility feedback
    await haptics.error();
    expect(notificationAsync).toHaveBeenCalledTimes(1);
  });
});
