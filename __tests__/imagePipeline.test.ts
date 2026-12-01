import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockReadBase64 = jest.fn<(...args: unknown[]) => Promise<string>>();
const mockWriteBase64 = jest.fn<(...args: unknown[]) => Promise<string>>();
const mockWriteTempBase64 = jest.fn<(...args: unknown[]) => Promise<string>>();

jest.mock('../src/services/StorageService', () => ({
  storageService: {
    readBase64: (uri: string) => mockReadBase64(uri),
    writeBase64: (...args: unknown[]) => mockWriteBase64(...args),
    writeTempBase64: (...args: unknown[]) => mockWriteTempBase64(...args),
  },
}));

jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: { manipulate: jest.fn() },
}));

import { ImagePipelineService } from '../src/services/ImagePipelineService';

function makePage(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    originalUri: 'file:///doc/scanflow/orig_1.jpg',
    proxyUri: 'file:///doc/scanflow/proxies/proxy_1.jpg',
    corners: null,
    rotation: 0 as const,
    filter: 'original' as const,
    pageFormat: 'auto' as const,
    adjustments: { brightness: 0, contrast: 0, saturation: 0, sharpness: 0, denoise: false },
    annotations: undefined,
    ...overrides,
  };
}

describe('PERF3-3: ImagePipelineService SkImage disposal & queued releaseMemory', () => {
  let pipeline: ImagePipelineService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockReadBase64.mockResolvedValue('AAAA');
    mockWriteBase64.mockResolvedValue('file:///doc/scanflow/renders/prev.jpg');
    mockWriteTempBase64.mockResolvedValue('file:///cache/scanflow-ocr/ocr.jpg');
    pipeline = new ImagePipelineService({} as never);
  });

  it('disposes rendered SkImage even when encodeJpeg throws in renderPreview, renderThumbnails, renderForExport, and renderForOcr', async () => {
    const srcImg = { width: () => 800, height: () => 1120, dispose: jest.fn() };
    const renderedImg = { width: () => 400, height: () => 560, dispose: jest.fn() };
    const r = (pipeline as unknown as { r: Record<string, jest.Mock> }).r;
    r.decode = jest.fn(() => srcImg);
    r.downscale = jest.fn(() => srcImg);
    r.render = jest.fn(() => ({
      image: renderedImg,
      page: { widthPt: 595, heightPt: 842 },
      widthPx: 400,
      heightPx: 560,
      dpi: 150,
    }));
    r.encodeJpeg = jest.fn(() => {
      throw new Error('encode boom');
    });

    await expect(pipeline.renderPreview(makePage())).rejects.toThrow('encode boom');
    expect(renderedImg.dispose).toHaveBeenCalledTimes(1);

    await expect(pipeline.renderThumbnails(makePage(), ['blackAndWhite'])).rejects.toThrow('encode boom');
    expect(renderedImg.dispose).toHaveBeenCalledTimes(2);

    await expect(pipeline.renderForExport(makePage(), 150, 'medium')).rejects.toThrow('encode boom');
    expect(renderedImg.dispose).toHaveBeenCalledTimes(3);

    await expect(pipeline.renderForOcr(makePage())).rejects.toThrow('encode boom');
    expect(renderedImg.dispose).toHaveBeenCalledTimes(4);
  });

  it('disposes signature SkImage in extractSignatureFromPhoto even when encodeToBase64 throws', async () => {
    const srcImg = { width: () => 400, height: () => 200, dispose: jest.fn() };
    const outImg = {
      encodeToBase64: jest.fn(() => {
        throw new Error('png encode boom');
      }),
      dispose: jest.fn(),
    };
    const r = (pipeline as unknown as { r: Record<string, jest.Mock> }).r;
    r.decode = jest.fn(() => srcImg);
    r.downscale = jest.fn(() => srcImg);
    r.readRgba = jest.fn(() => ({
      data: new Uint8Array(400 * 200 * 4).fill(255),
      width: 400,
      height: 200,
    }));
    r.imageFromRgba = jest.fn(() => outImg);

    await expect(pipeline.extractSignatureFromPhoto('file:///cache/sig.jpg')).rejects.toThrow('png encode boom');
    expect(outImg.dispose).toHaveBeenCalledTimes(1);
    expect(srcImg.dispose).toHaveBeenCalledTimes(1);
  });

  it('queues releaseMemory() behind active render jobs and disposes all cached SkImages safely', async () => {
    const cachedImg = { width: () => 800, height: () => 1120, dispose: jest.fn() };
    const renderedImg = { width: () => 400, height: () => 560, dispose: jest.fn() };
    const r = (pipeline as unknown as { r: Record<string, jest.Mock> }).r;
    r.decode = jest.fn(() => cachedImg);
    r.render = jest.fn(() => ({
      image: renderedImg,
      page: { widthPt: 595, heightPt: 842 },
      widthPx: 400,
      heightPx: 560,
      dpi: 150,
    }));
    r.encodeJpeg = jest.fn(() => 'encoded_b64');

    let resolveWrite!: (v: string) => void;
    mockWriteBase64.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveWrite = resolve;
        })
    );

    const previewPromise = pipeline.renderPreview(makePage());
    // Wait a tick so renderPreview is mid-flight inside writeBase64
    await new Promise((resolve) => setTimeout(resolve, 20));

    const releasePromise = pipeline.releaseMemory();
    // Cached SkImage must NOT be disposed while the queued renderPreview job is still running
    expect(cachedImg.dispose).not.toHaveBeenCalled();

    resolveWrite('file:///doc/scanflow/renders/prev.jpg');
    await previewPromise;
    await releasePromise;

    expect(cachedImg.dispose).toHaveBeenCalledTimes(1);
    const decodedMap = (pipeline as unknown as { decoded: Map<string, unknown> }).decoded;
    expect(decodedMap.size).toBe(0);
  });
});
