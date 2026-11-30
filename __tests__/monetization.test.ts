import { describe, expect, it, jest } from '@jest/globals';
import {
  FREE_FEATURES,
  PRO_FEATURES,
  PRO_PRODUCT_IDS,
  isFreeFeature,
  isProFeature,
  isUnlocked,
  setEntitlementMode,
  getEntitlementMode,
  subscribeEntitlements,
  type FeatureKey,
} from '../src/entitlements';

describe('Monetization & Entitlements (M5)', () => {
  it('correctly partitions Free and Pro feature keys', () => {
    for (const freeKey of FREE_FEATURES) {
      expect(isFreeFeature(freeKey as FeatureKey)).toBe(true);
      expect(isProFeature(freeKey as FeatureKey)).toBe(false);
    }

    for (const proKey of PRO_FEATURES) {
      expect(isProFeature(proKey as FeatureKey)).toBe(true);
      expect(isFreeFeature(proKey as FeatureKey)).toBe(false);
    }
  });

  it('guarantees all Free features are NEVER locked in any entitlement mode', () => {
    const modes = ['free', 'pro', 'all_unlocked'] as const;

    for (const mode of modes) {
      setEntitlementMode(mode);
      expect(getEntitlementMode()).toBe(mode);

      for (const freeFeature of FREE_FEATURES) {
        expect(isUnlocked(freeFeature as FeatureKey)).toBe(true);
      }
    }
  });

  it('gates Pro features in free mode and unlocks them in pro mode', () => {
    // In free mode: Pro features MUST be locked
    setEntitlementMode('free');
    for (const proFeature of PRO_FEATURES) {
      expect(isUnlocked(proFeature as FeatureKey)).toBe(false);
    }

    // In pro mode: Pro features MUST be unlocked
    setEntitlementMode('pro');
    for (const proFeature of PRO_FEATURES) {
      expect(isUnlocked(proFeature as FeatureKey)).toBe(true);
    }

    // In all_unlocked mode (pre-M5 / development): Pro features are unlocked
    setEntitlementMode('all_unlocked');
    for (const proFeature of PRO_FEATURES) {
      expect(isUnlocked(proFeature as FeatureKey)).toBe(true);
    }
  });

  it('notifies subscribers upon entitlement changes', () => {
    let callCount = 0;
    const unsub = subscribeEntitlements(() => {
      callCount += 1;
    });

    setEntitlementMode('free');
    expect(callCount).toBe(1);

    setEntitlementMode('pro');
    expect(callCount).toBe(2);

    // No-op if mode is unchanged
    setEntitlementMode('pro');
    expect(callCount).toBe(2);

    unsub();
    setEntitlementMode('free');
    expect(callCount).toBe(2);
  });

  it('defines valid StoreKit 2 product identifiers for yearly, monthly, and lifetime', () => {
    expect(PRO_PRODUCT_IDS.yearly).toBe('com.scanflow.app.pro.yearly');
    expect(PRO_PRODUCT_IDS.monthly).toBe('com.scanflow.app.pro.monthly');
    expect(PRO_PRODUCT_IDS.lifetime).toBe('com.scanflow.app.pro.lifetime');
  });
});

describe('MonetizationService & StoreKit Guard (SEC-5 / PROD-7)', () => {
  it('resolves init() immediately without awaiting StoreKit, preserves Pro on throw, and downgrades on isPro: false', async () => {
    const mockStore = new Map<string, string>();
    const mockNative = {
      purchaseProductAsync: jest.fn(),
      checkEntitlementsAsync: jest.fn<() => Promise<{ isPro: boolean }>>(),
    };

    let ServiceClass!: typeof import('../src/services/MonetizationService').MonetizationService;
    jest.isolateModules(() => {
      jest.mock('expo-secure-store', () => ({
        AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlock',
        getItemAsync: async (k: string) => mockStore.get(k) ?? null,
        setItemAsync: async (k: string, v: string) => {
          mockStore.set(k, v);
        },
      }));
      jest.mock('../modules/scanflow-ocr', () => ({
        ScanFlowOcr: mockNative,
      }));
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      ServiceClass = require('../src/services/MonetizationService').MonetizationService;
    });

    // 1. init() must resolve even while checkEntitlementsAsync() is still pending (non-blocking)
    mockStore.set('scanflow_pro_entitlement', 'true');
    let resolvePending!: (val: { isPro: boolean }) => void;
    mockNative.checkEntitlementsAsync.mockImplementationOnce(
      () => new Promise((r) => { resolvePending = r; })
    );

    const svcPending = new ServiceClass();
    await svcPending.init(); // Would hang forever on old blocking code!
    expect(svcPending.isProUnlocked()).toBe(true);
    resolvePending({ isPro: true });
    await new Promise((r) => setTimeout(r, 20));

    // 2. Cached Pro = true, StoreKit throws -> stays Pro (Offline guard)
    mockStore.set('scanflow_pro_entitlement', 'true');
    mockNative.checkEntitlementsAsync.mockRejectedValueOnce(new Error('Network offline'));

    const svcThrow = new ServiceClass();
    await svcThrow.init();
    expect(svcThrow.isProUnlocked()).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(svcThrow.isProUnlocked()).toBe(true);

    // 3. StoreKit returns { isPro: false } -> downgrades correctly
    mockStore.set('scanflow_pro_entitlement', 'true');
    mockNative.checkEntitlementsAsync.mockResolvedValueOnce({ isPro: false });

    const svcDowngrade = new ServiceClass();
    await svcDowngrade.init();
    await new Promise((r) => setTimeout(r, 20));
    expect(svcDowngrade.isProUnlocked()).toBe(false);
  });

  it('strictly guards devMockPro, KEY_DEV_MOCK, and purchase() fallback when __DEV__ is false', async () => {
    const mockStore = new Map<string, string>();
    const g = globalThis as unknown as { __DEV__?: boolean };
    const prevDev = g.__DEV__;

    try {
      g.__DEV__ = false;

      let ServiceClass!: typeof import('../src/services/MonetizationService').MonetizationService;
      jest.isolateModules(() => {
        jest.mock('expo-secure-store', () => ({
          AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlock',
          getItemAsync: async (k: string) => mockStore.get(k) ?? null,
          setItemAsync: async (k: string, v: string) => {
            mockStore.set(k, v);
          },
        }));
        jest.mock('../modules/scanflow-ocr', () => ({
          ScanFlowOcr: null,
        }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        ServiceClass = require('../src/services/MonetizationService').MonetizationService;
      });

      // Even if scanflow_dev_pro_mock is 'true' in Keychain, __DEV__ = false must ignore it
      mockStore.set('scanflow_dev_pro_mock', 'true');
      const svc = new ServiceClass();
      await svc.init();
      expect(svc.isProUnlocked()).toBe(false);

      // setDevMockPro(true) must be a no-op when __DEV__ = false
      await svc.setDevMockPro(true);
      expect(svc.isProUnlocked()).toBe(false);

      // purchase() without StoreKit must fail when __DEV__ = false (no free Pro bypass)
      const purchaseRes = await svc.purchase('com.scanflow.app.pro.yearly');
      expect(purchaseRes.success).toBe(false);
      expect(svc.isProUnlocked()).toBe(false);
    } finally {
      g.__DEV__ = prevDev;
    }
  });

  it('disables devMockPro even in __DEV__ when StoreKit is available', async () => {
    const mockStore = new Map<string, string>();
    const g = globalThis as unknown as { __DEV__?: boolean };
    const prevDev = g.__DEV__;

    try {
      g.__DEV__ = true;
      const mockNative = {
        purchaseProductAsync: jest.fn(),
        checkEntitlementsAsync: jest.fn(async () => ({ isPro: false })),
      };

      let ServiceClass!: typeof import('../src/services/MonetizationService').MonetizationService;
      jest.isolateModules(() => {
        jest.mock('expo-secure-store', () => ({
          AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlock',
          getItemAsync: async (k: string) => mockStore.get(k) ?? null,
          setItemAsync: async (k: string, v: string) => {
            mockStore.set(k, v);
          },
        }));
        jest.mock('../modules/scanflow-ocr', () => ({
          ScanFlowOcr: mockNative,
        }));
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        ServiceClass = require('../src/services/MonetizationService').MonetizationService;
      });

      mockStore.set('scanflow_dev_pro_mock', 'true');
      const svc = new ServiceClass();
      await svc.init();
      await new Promise((r) => setTimeout(r, 20));
      expect(svc.isProUnlocked()).toBe(false);

      await svc.setDevMockPro(true);
      expect(svc.isProUnlocked()).toBe(false);
    } finally {
      g.__DEV__ = prevDev;
    }
  });
});
