import { Image } from 'react-native';

export type ImageGetSizeFn = (
  uri: string,
  success: (width: number, height: number) => void,
  failure?: (error: unknown) => void
) => void;

/**
 * Wraps `Image.getSize` in a Promise so callers can `await` and handle
 * missing or corrupt image proxies via `try/catch` instead of throwing
 * synchronously inside an async callback.
 */
export function getImageSizeAsync(
  uri: string,
  getSizeFn: ImageGetSizeFn = Image.getSize
): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    try {
      getSizeFn(
        uri,
        (width, height) => resolve({ width, height }),
        (err) => reject(err instanceof Error ? err : new Error(String(err)))
      );
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}
