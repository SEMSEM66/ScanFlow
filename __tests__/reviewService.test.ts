import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockKeychain = new Map<string, string>();
const mockConfigState = { version: '2.1.0' as string | undefined };
const mockNativeOcr = { isPresent: true };

jest.mock('expo-constants', () => ({
  get default() {
    return {
      get expoConfig() {
        return mockConfigState.version !== undefined ? { version: mockConfigState.version } : undefined;
      },
    };
  },
}));

jest.mock('expo-store-review', () => ({
  isAvailableAsync: jest.fn(async () => true),
  hasAction: jest.fn(async () => true),
  requestReview: jest.fn(async () => undefined),
}));

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlock',
  getItemAsync: jest.fn(async (key: string) => mockKeychain.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, val: string) => {
    mockKeychain.set(key, val);
  }),
}));

jest.mock('../modules/scanflow-ocr', () => ({
  get ScanFlowOcr() {
    return mockNativeOcr.isPresent ? {} : null;
  },
}));

import * as StoreReview from 'expo-store-review';
import { reviewService } from '../src/services/ReviewService';

describe('ReviewService (PROD-7 / QA-7)', () => {
  beforeEach(() => {
    mockKeychain.clear();
    mockNativeOcr.isPresent = true;
    mockConfigState.version = '2.1.0';
    jest.clearAllMocks();
  });

  it('prompts review on milestone 3 in native app', async () => {
    mockKeychain.set('scanflow_export_count', '2');
    await reviewService.recordSuccessfulExport();

    expect(mockKeychain.get('scanflow_export_count')).toBe('3');
    expect(StoreReview.requestReview).toHaveBeenCalledTimes(1);
    expect(mockKeychain.get('scanflow_review_requested_version')).toBe('2.1.0');
  });

  it('does not prompt on non-milestones (e.g. count = 1, 2, 4)', async () => {
    mockKeychain.set('scanflow_export_count', '0');
    await reviewService.recordSuccessfulExport(); // 1
    await reviewService.recordSuccessfulExport(); // 2
    expect(StoreReview.requestReview).not.toHaveBeenCalled();

    mockKeychain.set('scanflow_export_count', '3');
    await reviewService.recordSuccessfulExport(); // 4
    expect(StoreReview.requestReview).not.toHaveBeenCalled();
  });

  it('prompts review on milestone 10 and 25', async () => {
    mockKeychain.set('scanflow_export_count', '9');
    await reviewService.recordSuccessfulExport();
    expect(StoreReview.requestReview).toHaveBeenCalledTimes(1);

    // Reset requested version to simulate new app version or allow re-prompt
    mockKeychain.delete('scanflow_review_requested_version');
    mockKeychain.set('scanflow_export_count', '24');
    await reviewService.recordSuccessfulExport();
    expect(StoreReview.requestReview).toHaveBeenCalledTimes(2);
  });

  it('skips prompting when running in Expo Go (ScanFlowOcr === null)', async () => {
    mockNativeOcr.isPresent = false;
    mockKeychain.set('scanflow_export_count', '2');
    await reviewService.recordSuccessfulExport(); // reaches 3

    expect(mockKeychain.get('scanflow_export_count')).toBe('3');
    expect(StoreReview.requestReview).not.toHaveBeenCalled();
  });

  it('falls back to 2.1.0 when Constants.expoConfig is missing', async () => {
    mockConfigState.version = undefined;
    mockKeychain.set('scanflow_export_count', '2');
    await reviewService.recordSuccessfulExport();

    expect(StoreReview.requestReview).toHaveBeenCalledTimes(1);
    expect(mockKeychain.get('scanflow_review_requested_version')).toBe('2.1.0');
  });

  it('does not prompt again if already prompted for current version', async () => {
    mockKeychain.set('scanflow_export_count', '2');
    mockKeychain.set('scanflow_review_requested_version', '2.1.0');
    await reviewService.recordSuccessfulExport();

    expect(StoreReview.requestReview).not.toHaveBeenCalled();
  });
});
