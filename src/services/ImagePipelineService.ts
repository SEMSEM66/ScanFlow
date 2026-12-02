import type { SkImage } from '@shopify/react-native-skia';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import {
  PageRenderer,
  composeIdCardA4,
  detectDocument,
  renderKey,
  thresholdSignatureRgba,
  DEFAULT_ADJUSTMENTS,
  JPEG_QUALITY,
  SK,
  type DetectionResult,
  type ExportDpi,
  type FilterType,
  type Quad,
  type RenderOptions,
  type RenderState,
  type SkiaApi,
} from '../imaging';
import { analyzePageContent, type PageContentAnalysis } from '../imaging/blankAndOrientation';
import type { DocumentPage, ExportQuality } from '../types';
import { storageService } from './StorageService';
import { safeWarn } from '../utils/safeLog';

function getDefaultSkia(): SkiaApi {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('@shopify/react-native-skia').Skia;
}

/**
 * Bridge between the pure imaging pipeline (src/imaging) and the app:
 * file IO, Skia (GPU) rendering, render cache and a serial job queue so that
 * only one large image is decoded at a time (memory).
 */

/** Long side of the stored proxy (crop UI, previews, thumbnails). */
export const PROXY_LONG_SIDE = 2000;
/** Long side of the detection input. */
export const DETECT_LONG_SIDE = 400;
/** Long side of rendered previews (document screen). */
export const PREVIEW_LONG_SIDE = 1600;
export const PREVIEW_JPEG_QUALITY = 85;
/** Long side of filter thumbnails. */
export const THUMB_LONG_SIDE = 160;
/** Max. long side of stored originals (12 MP camera photos stay untouched). */
export const ORIGINAL_MAX_LONG_SIDE = 4096;
/** Text recognition input: page geometry of the export, unfiltered, ~200 dpi. */
export const OCR_DPI = 200;
export const OCR_MAX_LONG_SIDE = 2400;
export const OCR_JPEG_QUALITY = 90;

export interface ImportedImage {
  originalUri: string;
  proxyUri: string;
  width: number;
  height: number;
  /** null when detection was skipped (pages from the system document scanner are already cropped). */
  detection: DetectionResult | null;
  /** null when content analysis was skipped or failed. */
  contentAnalysis: PageContentAnalysis | null;
}

export interface ImportOptions {
  /** Run edge detection on the imported image (default true). */
  detect?: boolean;
  /** Run blank/orientation analysis on the imported image (default true). */
  analyzeContent?: boolean;
}

export interface RenderedPage {
  base64: string;
  widthPt: number;
  heightPt: number;
  widthPx: number;
  heightPx: number;
  dpi: number;
}

type PageLike = Pick<DocumentPage, 'originalUri' | 'proxyUri' | 'corners' | 'rotation' | 'filter' | 'pageFormat' | 'adjustments' | 'annotations'>;

const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export function renderStateOf(p: PageLike): RenderState {
  return {
    originalUri: p.originalUri,
    corners: p.corners,
    rotation: p.rotation,
    filter: p.filter,
    pageFormat: p.pageFormat,
    adjustments: p.adjustments,
    annotations: p.annotations,
  };
}

export class ImagePipelineService {
  private skiaApi: SkiaApi | null = null;
  private renderer: PageRenderer | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  /** Small LRU of decoded proxies (key = uri). */
  private decoded = new Map<string, SkImage>();
  private thumbCache = new Map<string, string>();

  constructor(skia?: SkiaApi) {
    if (skia) {
      this.skiaApi = skia;
      this.renderer = new PageRenderer(skia);
    }
  }

  private get skia(): SkiaApi {
    if (!this.skiaApi) this.skiaApi = getDefaultSkia();
    return this.skiaApi;
  }

  private get r(): PageRenderer {
    if (!this.renderer) this.renderer = new PageRenderer(this.skia);
    return this.renderer;
  }

  /** Runs jobs strictly one after another. */
  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async decodeFile(uri: string, cache: boolean): Promise<SkImage> {
    const hit = this.decoded.get(uri);
    if (hit) {
      this.decoded.delete(uri);
      this.decoded.set(uri, hit);
      return hit;
    }
    const img = this.r.decode(await storageService.readBase64(uri));
    if (cache) {
      this.decoded.set(uri, img);
      while (this.decoded.size > 2) {
        const [k, v] = this.decoded.entries().next().value as [string, SkImage];
        this.decoded.delete(k);
        v.dispose?.();
      }
    }
    return img;
  }

  /** Frees decoded images safely between queued render jobs (e.g. when leaving the editor or backgrounding). */
  releaseMemory(): Promise<void> {
    return this.enqueue(async () => {
      this.decoded.forEach((img) => img.dispose?.());
      this.decoded.clear();
    });
  }

  /**
   * Imports a camera / library / scanner image: bakes EXIF orientation into the
   * pixels and re-encodes without metadata (GPS etc.), stores original + proxy
   * and (unless `detect: false`) runs edge detection on a small copy.
   */
  importImage(sourceUri: string, options: ImportOptions = {}): Promise<ImportedImage> {
    const detect = options.detect ?? true;
    const analyzeContent = options.analyzeContent ?? true;
    return this.enqueue(async () => {
      const ctx = ImageManipulator.manipulate(sourceUri, {
        maxWidth: ORIGINAL_MAX_LONG_SIDE,
        maxHeight: ORIGINAL_MAX_LONG_SIDE,
      });
      const ref = await ctx.renderAsync();
      const baked = await ref.saveAsync({ compress: 0.92, format: SaveFormat.JPEG });
      ref.release?.();
      ctx.release?.();
      const originalUri = await storageService.moveInto(baked.uri, 'orig');
      let proxyUri: string;
      try {
        proxyUri = await this.makeProxy(originalUri, baked.width, baked.height);
      } catch (err) {
        await storageService.deleteFile(originalUri); // not referenced by any page yet
        throw err;
      }
      // a failing detection/analysis must not fail the import: the page keeps the full image (review banner)
      let detection: DetectionResult | null = null;
      let contentAnalysis: PageContentAnalysis | null = null;
      if (detect) {
        try {
          const res = await this.detectAndAnalyzeOn(proxyUri, analyzeContent);
          detection = res.detection;
          contentAnalysis = res.contentAnalysis;
        } catch (err) {
          safeWarn('[ImagePipeline] edge detection failed', err);
        }
      } else if (analyzeContent) {
        try {
          contentAnalysis = await this.analyzeOn(proxyUri);
        } catch (err) {
          safeWarn('[ImagePipeline] content analysis failed', err);
        }
      }
      return { originalUri, proxyUri, width: baked.width, height: baked.height, detection, contentAnalysis };
    });
  }

  private async makeProxy(originalUri: string, width: number, height: number): Promise<string> {
    if (Math.max(width, height) <= PROXY_LONG_SIDE) return originalUri;
    const ctx = ImageManipulator.manipulate(originalUri, { maxWidth: PROXY_LONG_SIDE, maxHeight: PROXY_LONG_SIDE });
    const ref = await ctx.renderAsync();
    const res = await ref.saveAsync({ compress: 0.85, format: SaveFormat.JPEG });
    ref.release?.();
    ctx.release?.();
    return storageService.moveInto(res.uri, 'proxy', 'proxies');
  }

  /**
   * Pages from schema v1 or restored backups may have no proxy:
   * create the proxy file directly from originalUri without re-encoding originalUri,
   * preserving originalUri and its ocrKey.
   */
  ensureProxy(page: Pick<DocumentPage, 'originalUri' | 'proxyUri'>): Promise<{ originalUri: string; proxyUri: string; changed: boolean }> {
    return this.enqueue(async () => {
      if (page.proxyUri && (await storageService.exists(page.proxyUri))) {
        return { originalUri: page.originalUri, proxyUri: page.proxyUri, changed: false };
      }
      const img = await this.decodeFile(page.originalUri, false);
      let width: number;
      let height: number;
      try {
        width = img.width();
        height = img.height();
      } finally {
        if (!this.decoded.has(page.originalUri)) img.dispose?.();
      }
      const proxyUri = await this.makeProxy(page.originalUri, width, height);
      return { originalUri: page.originalUri, proxyUri, changed: proxyUri !== page.proxyUri };
    });
  }

  /** Edge detection on an image file (uses a ≤ 400 px copy). */
  detect(uri: string): Promise<DetectionResult> {
    return this.enqueue(() => this.detectOn(uri));
  }

  private async detectOn(uri: string): Promise<DetectionResult> {
    const { detection } = await this.detectAndAnalyzeOn(uri, false);
    return detection;
  }

  private async detectAndAnalyzeOn(
    uri: string,
    analyzeContent: boolean
  ): Promise<{ detection: DetectionResult; contentAnalysis: PageContentAnalysis | null }> {
    const img = await this.decodeFile(uri, true);
    const small = this.r.downscale(img, DETECT_LONG_SIDE);
    const rgba = this.r.readRgba(small);
    if (small !== img) small.dispose?.();
    const detection = detectDocument(rgba);
    const contentAnalysis = analyzeContent ? this.runContentAnalysis(rgba.data, rgba.width, rgba.height) : null;
    return { detection, contentAnalysis };
  }

  private async analyzeOn(uri: string): Promise<PageContentAnalysis> {
    const img = await this.decodeFile(uri, true);
    const small = this.r.downscale(img, DETECT_LONG_SIDE);
    const rgba = this.r.readRgba(small);
    if (small !== img) small.dispose?.();
    return this.runContentAnalysis(rgba.data, rgba.width, rgba.height);
  }

  private runContentAnalysis(data: Uint8Array | Uint8ClampedArray, width: number, height: number): PageContentAnalysis {
    const raw = analyzePageContent(data, width, height);
    // Debate Guard: never suggest rotating a page that is likely blank
    return raw.isLikelyBlank ? { ...raw, isLikelySideways: false } : raw;
  }

  /** Size of an image file in px (decoded via the proxy cache). */
  imageSize(uri: string): Promise<{ width: number; height: number }> {
    return this.enqueue(async () => {
      const img = await this.decodeFile(uri, true);
      return { width: img.width(), height: img.height() };
    });
  }

  /** Cache key of the preview render of a page. */
  previewKey(page: PageLike): string {
    return renderKey(renderStateOf(page), `preview${PREVIEW_LONG_SIDE}`);
  }

  /**
   * Renders the preview of a page (crop + filter + rotation + adjustments)
   * from its proxy and stores it in scanflow/renders/. Returns the new file.
   */
  renderPreview(page: PageLike): Promise<{ uri: string; key: string; widthPt: number; heightPt: number }> {
    return this.enqueue(async () => {
      const key = this.previewKey(page);
      const src = await this.decodeFile(page.proxyUri ?? page.originalUri, true);
      await yieldToUi();
      const res = this.r.render(src, this.options(page, 150, PREVIEW_LONG_SIDE));
      let b64: string;
      try {
        await yieldToUi();
        b64 = this.r.encodeJpeg(res.image, PREVIEW_JPEG_QUALITY);
      } finally {
        res.image.dispose?.();
      }
      const uri = await storageService.writeBase64(b64, `prev_${key}`, 'jpg', 'renders');
      return { uri, key, widthPt: res.page.widthPt, heightPt: res.page.heightPt };
    });
  }

  /** Small thumbnails of a page for the filter strip (data: URIs, memory-cached). */
  renderThumbnails(page: PageLike, filters: FilterType[]): Promise<Record<string, string>> {
    return this.enqueue(async () => {
      const out: Record<string, string> = {};
      const todo: FilterType[] = [];
      for (const f of filters) {
        const k = renderKey(renderStateOf({ ...page, filter: f }), 'thumb');
        const hit = this.thumbCache.get(k);
        if (hit) out[f] = hit;
        else todo.push(f);
      }
      if (todo.length === 0) return out;
      const full = await this.decodeFile(page.proxyUri ?? page.originalUri, true);
      // thumbnails only need a small source
      const small = this.r.downscale(full, 600);
      try {
        for (const f of todo) {
          await yieldToUi();
          const res = this.r.render(small, this.options({ ...page, filter: f }, 72, THUMB_LONG_SIDE));
          let uri: string;
          try {
            uri = `data:image/jpeg;base64,${this.r.encodeJpeg(res.image, 70)}`;
          } finally {
            res.image.dispose?.();
          }
          const k = renderKey(renderStateOf({ ...page, filter: f }), 'thumb');
          this.thumbCache.set(k, uri);
          out[f] = uri;
        }
      } finally {
        if (small !== full) small.dispose?.();
      }
      while (this.thumbCache.size > 60) this.thumbCache.delete(this.thumbCache.keys().next().value as string);
      return out;
    });
  }

  /** Full-resolution render from the original for export (not cached). */
  renderForExport(page: PageLike, dpi: ExportDpi, quality: ExportQuality): Promise<RenderedPage> {
    return this.enqueue(async () => {
      const src = await this.decodeFile(page.originalUri, false);
      try {
        const res = this.r.render(src, this.options(page, dpi));
        let base64: string;
        try {
          base64 = this.r.encodeJpeg(res.image, JPEG_QUALITY[quality]);
        } finally {
          res.image.dispose?.();
        }
        return {
          base64,
          widthPt: res.page.widthPt,
          heightPt: res.page.heightPt,
          widthPx: res.widthPx,
          heightPx: res.heightPx,
          dpi: res.dpi,
        };
      } finally {
        if (!this.decoded.has(page.originalUri)) src.dispose?.();
      }
    });
  }

  /**
   * Mail-size budget render: decodes the original file strictly ONCE,
   * renders at the planned DPI, and downscales/compresses with GPU shaders
   * to fit targetBytes, staying above the readability floor (72 dpi, q = 0.38).
   */
  renderForExportBudget(
    page: PageLike,
    targetBytes: number,
    initialDpi: number = 200,
    initialQuality: number = 75
  ): Promise<RenderedPage> {
    return this.enqueue(async () => {
      const src = await this.decodeFile(page.originalUri, false);
      let resImg: SkImage | null = null;
      let curImg: SkImage | null = null;
      try {
        let currentDpi = Math.max(72, initialDpi);
        const res = this.r.render(src, this.options(page, currentDpi));
        resImg = res.image;
        curImg = res.image;
        let curW = res.widthPx;
        let curH = res.heightPx;
        let quality = Math.max(38, Math.min(95, Math.round(initialQuality)));
        let base64 = this.r.encodeJpeg(curImg, quality);
        let byteLen = Math.round((base64.length * 3) / 4);

        // Fast BPP convergence: jump directly to estimated scale after first over-budget encode
        if (byteLen > targetBytes && currentDpi > 72) {
          const bpp = byteLen / Math.max(1, curW * curH);
          const targetScale = Math.max(
            0.35,
            Math.min(0.85, Math.sqrt((targetBytes * 0.92) / Math.max(1, bpp * curW * curH)))
          );
          const nextDpi = Math.max(72, Math.round(currentDpi * targetScale));
          if (nextDpi < currentDpi) {
            currentDpi = nextDpi;
            const maxLong = Math.max(
              72,
              Math.round(Math.max(res.page.widthPt, res.page.heightPt) * (currentDpi / 72))
            );
            const scaled = this.r.downscale(curImg, maxLong);
            if (curImg !== resImg) curImg.dispose?.();
            curImg = scaled;
            curW = curImg.width();
            curH = curImg.height();
            base64 = this.r.encodeJpeg(curImg, quality);
            byteLen = Math.round((base64.length * 3) / 4);
          }
        }

        // If still exceeding targetBytes, adjust quality (and downscale once more if needed)
        if (byteLen > targetBytes && quality > 38) {
          const ratio = Math.sqrt((targetBytes * 0.88) / Math.max(1, byteLen));
          quality = Math.max(38, Math.min(quality - 1, Math.round(quality * ratio)));
          base64 = this.r.encodeJpeg(curImg, quality);
          byteLen = Math.round((base64.length * 3) / 4);
        }

        while (byteLen > targetBytes && currentDpi > 72) {
          const nextDpi = Math.max(72, Math.round(currentDpi * 0.75));
          if (nextDpi >= currentDpi) break;
          currentDpi = nextDpi;
          const maxLong = Math.max(
            72,
            Math.round(Math.max(res.page.widthPt, res.page.heightPt) * (currentDpi / 72))
          );
          const scaled = this.r.downscale(curImg, maxLong);
          if (curImg !== resImg) curImg.dispose?.();
          curImg = scaled;
          curW = curImg.width();
          curH = curImg.height();
          base64 = this.r.encodeJpeg(curImg, quality);
          byteLen = Math.round((base64.length * 3) / 4);
        }

        while (byteLen > targetBytes && quality > 38) {
          quality = Math.max(38, Math.round(quality * 0.7));
          base64 = this.r.encodeJpeg(curImg, quality);
          byteLen = Math.round((base64.length * 3) / 4);
        }

        return {
          base64,
          widthPt: res.page.widthPt,
          heightPt: res.page.heightPt,
          widthPx: curW,
          heightPx: curH,
          dpi: currentDpi,
        };
      } finally {
        if (curImg && curImg !== resImg) curImg.dispose?.();
        resImg?.dispose?.();
        if (!this.decoded.has(page.originalUri)) src.dispose?.();
      }
    });
  }

  /**
   * Page image for text recognition: same geometry as the export (crop,
   * perspective, rotation, page format) from the original, but without filter
   * and adjustments, written to a temporary file (delete it after use).
   */
  renderForOcr(page: PageLike): Promise<{ uri: string; widthPx: number; heightPx: number }> {
    return this.enqueue(async () => {
      await yieldToUi();
      const sourceUri = page.proxyUri ?? page.originalUri;
      const src = await this.decodeFile(sourceUri, true);
      try {
        await yieldToUi();
        const res = this.r.render(src, {
          ...this.options(page, OCR_DPI, OCR_MAX_LONG_SIDE),
          filter: 'original',
          adjustments: DEFAULT_ADJUSTMENTS,
          annotations: undefined,
        });
        let base64: string;
        try {
          await yieldToUi();
          base64 = this.r.encodeJpeg(res.image, OCR_JPEG_QUALITY);
        } finally {
          res.image.dispose?.();
        }
        const uri = await storageService.writeTempBase64(base64, 'ocr', 'jpg');
        return { uri, widthPx: res.widthPx, heightPx: res.heightPx };
      } finally {
        if (!this.decoded.has(sourceUri)) src.dispose?.();
      }
    });
  }

  /**
   * Composes front and back of an ID-1 card (`85.6 × 54 mm`) centered at true
   * 1:1 scale on an A4 sheet (`210 × 297 mm`), returning a temporary JPEG URI
   * ready to be saved via `saveScan({ detect: false })`.
   */
  composeIdCardSheet(
    frontUri: string,
    frontCorners: Quad | null,
    backUri: string,
    backCorners: Quad | null,
    dpi = 300
  ): Promise<string> {
    return this.enqueue(async () => {
      const frontImg = await this.decodeFile(frontUri, false);
      let backImg: SkImage | null = null;
      try {
        await yieldToUi();
        backImg = await this.decodeFile(backUri, false);
        await yieldToUi();
        const { image } = composeIdCardA4(
          this.skia,
          this.r,
          { image: frontImg, corners: frontCorners },
          { image: backImg, corners: backCorners },
          dpi
        );
        const base64 = this.r.encodeJpeg(image, 92);
        image.dispose?.();
        return await storageService.writeTempBase64(base64, 'idcard_a4', 'jpg');
      } finally {
        if (!this.decoded.has(frontUri)) frontImg.dispose?.();
        if (backImg && !this.decoded.has(backUri)) backImg.dispose?.();
      }
    });
  }

  /**
   * P1: Extracts a transparent PNG signature (base64) from a photo of a paper
   * signature by thresholding ink pixels and making paper pixels transparent.
   */
  extractSignatureFromPhoto(
    photoUri: string,
    inkHex = '#0B2E6B'
  ): Promise<{ imagePngBase64: string; aspectRatio: number }> {
    return this.enqueue(async () => {
      const src = await this.decodeFile(photoUri, false);
      try {
        await yieldToUi();
        const scaled = this.r.downscale(src, 800);
        const rgba = this.r.readRgba(scaled);
        if (scaled !== src) scaled.dispose?.();
        const thresholded = thresholdSignatureRgba(rgba, inkHex);
        const outImg = this.r.imageFromRgba(thresholded.data, thresholded.width, thresholded.height);
        let pngB64: string;
        try {
          pngB64 = outImg.encodeToBase64(SK.ImageFormat.PNG as never, 100);
        } finally {
          outImg.dispose?.();
        }
        const aspectRatio = Math.max(0.8, Math.min(5.0, thresholded.width / Math.max(1, thresholded.height)));
        return { imagePngBase64: pngB64, aspectRatio };
      } finally {
        if (!this.decoded.has(photoUri)) src.dispose?.();
      }
    });
  }

  private options(page: PageLike, dpi: number, maxLongSide?: number): RenderOptions {
    return {
      corners: page.corners,
      rotation: page.rotation,
      filter: page.filter,
      adjustments: page.adjustments,
      annotations: page.annotations,
      pageFormat: page.pageFormat,
      dpi,
      maxLongSide,
    };
  }
}

export const imagePipeline = new ImagePipelineService();
