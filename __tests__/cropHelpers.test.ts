import { describe, expect, it, jest } from '@jest/globals';

jest.mock('react-native', () => ({
  Image: {
    getSize: jest.fn(),
  },
}));

import { getImageSizeAsync } from '../src/utils/cropHelpers';

describe('getImageSizeAsync', () => {
  it('resolves with image dimensions when getSize succeeds', async () => {
    const result = await getImageSizeAsync('file:///tmp/proxy.jpg', (_uri, onSuccess) => {
      onSuccess(1200, 1600);
    });
    expect(result).toEqual({ width: 1200, height: 1600 });
  });

  it('rejects cleanly when getSize invokes the failure callback', async () => {
    await expect(
      getImageSizeAsync('file:///tmp/missing.jpg', (_uri, _onSuccess, onFailure) => {
        onFailure?.(new Error('ENOENT: file not found'));
      })
    ).rejects.toThrow('ENOENT: file not found');
  });

  it('normalizes non-Error failure values into an Error', async () => {
    await expect(
      getImageSizeAsync('file:///tmp/corrupt.jpg', (_uri, _onSuccess, onFailure) => {
        onFailure?.('decode failed');
      })
    ).rejects.toThrow('decode failed');
  });

  it('catches synchronous throws from getSize and rejects cleanly', async () => {
    await expect(
      getImageSizeAsync('file:///tmp/bad.jpg', () => {
        throw new Error('synchronous failure');
      })
    ).rejects.toThrow('synchronous failure');
  });
});
