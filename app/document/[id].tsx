import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  Image,
  Dimensions,
  ActivityIndicator,
  Alert,
  LayoutChangeEvent,
} from 'react-native';
import { Stack, useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../../src/components/ui/Icon';
import { useTheme, capsule, corner, hairline } from '../../src/theme';
import { useTranslation } from '../../src/i18n';
import {
  documentRepository,
  imagePipeline,
  ensurePagePreview,
  scanNotices,
  ocrService,
  pdfToolkitService,
} from '../../src/services';
import { resolveInitialPageIndex } from '../../src/services/PageRenderService';
import { safeError, safeWarn } from '../../src/utils/safeLog';
import {
  Adjustments,
  Document,
  DocumentPage,
  FilterType,
} from '../../src/types';
import { FILTER_ORDER } from '../../src/imaging/filters';
import { nextRotation } from '../../src/imaging/pageState';
import { movePageToIndex } from '../../src/db/documentOperations';
import { findMatchingWordBoxes } from '../../src/ocr/highlight';
import { ocrKey } from '../../src/ocr/text';
import type { PageTextRecord } from '../../src/ocr/types';
import { UndoStack } from '../../src/utils/undoStack';
import { useSafeAnnouncement } from '../../src/utils/accessibility';
import { adjustSheetSession } from '../../src/components/adjustSheetSession';
import {
  FilterStrip,
  DocumentBottomBar,
  PageEditorModal,
  PromptModal,
  SignatureAnnotationModal,
  useScanner,
  type ScanOutcome,
  Card,
} from '../../src/components';
import type { PageAnnotation } from '../../src/types';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const PAGINATION_PILL_HEIGHT = 34;

type PageUndoSnapshot = Pick<DocumentPage, 'filter' | 'rotation' | 'adjustments' | 'pageFormat'>;

const snapshotOf = (p: DocumentPage): PageUndoSnapshot => ({
  filter: p.filter,
  rotation: p.rotation,
  adjustments: p.adjustments,
  pageFormat: p.pageFormat,
});

const thumbKeyOf = (p: DocumentPage) =>
  `${p.id}|${p.originalUri}|${JSON.stringify(p.corners)}|${p.rotation}|${p.pageFormat}|${JSON.stringify(p.adjustments)}|${JSON.stringify(p.annotations ?? [])}`;

export default function DocumentDetailScreen() {
  const router = useRouter();
  const { id, initialPage, highlightQuery } = useLocalSearchParams<{
    id: string;
    initialPage?: string;
    highlightQuery?: string;
  }>();
  const initialJumpDone = useRef(false);
  const initialHighlight = typeof highlightQuery === 'string' ? highlightQuery.trim() : '';

  const { colors, typography, radius } = useTheme();
  const { t, formatString } = useTranslation();
  const scanner = useScanner();
  const announce = useSafeAnnouncement();

  // Document & Pages state
  const [loading, setLoading] = useState(true);
  const [document, setDocument] = useState<Document | null>(null);
  const [pages, setPages] = useState<DocumentPage[]>([]);
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [isRendering, setIsRendering] = useState(false);
  const [thumbState, setThumbState] = useState<{ key: string; map: Partial<Record<FilterType, string>> }>({ key: '', map: {} });
  const [area, setArea] = useState<{ w: number; h: number } | null>(null);
  const [aspect, setAspect] = useState(1 / Math.SQRT2);
  // Freshly imported pages without a detected document edge or flagged blank/sideways (review banner)
  const [reviewIds, setReviewIds] = useState<string[]>([]);
  const [blankPageIds, setBlankPageIds] = useState<string[]>([]);
  const [sidewaysPageIds, setSidewaysPageIds] = useState<string[]>([]);

  // In-document OCR Find & Highlight
  const [isFindVisible, setIsFindVisible] = useState(initialHighlight.length > 0);
  const [findQuery, setFindQuery] = useState(initialHighlight);
  const [ocrEnabled, setOcrEnabled] = useState(true);
  const [pageOcrState, setPageOcrState] = useState<{
    pageId: string;
    geometryKey: string;
    annotationsKey: string;
    record: PageTextRecord | null;
  } | null>(null);

  // Per-page Undo/Redo history for filter / rotation / adjustments / pageFormat
  const undoStacksRef = useRef<Map<string, UndoStack<PageUndoSnapshot>>>(new Map());
  const [undoFlags, setUndoFlags] = useState<Record<string, { canUndo: boolean; canRedo: boolean }>>({});

  // Modals
  const [isPageEditorVisible, setIsPageEditorVisible] = useState(false);
  const [pageEditorKey, setPageEditorKey] = useState(0);
  const [isAnnotationModalVisible, setIsAnnotationModalVisible] = useState(false);
  const openPageEditor = () => {
    setPageEditorKey((k) => k + 1);
    setIsPageEditorVisible(true);
  };
  const [adjustOwner] = useState(() => Symbol('adjust-owner'));
  const [promptState, setPromptState] = useState<{
    visible: boolean;
    title: string;
    initialValue: string;
    onConfirm: (val: string) => void;
  }>({
    visible: false,
    title: '',
    initialValue: '',
    onConfirm: () => {},
  });

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      imagePipeline.releaseMemory();
    };
  }, []);

  const replacePage = useCallback((page: DocumentPage) => {
    if (!mounted.current) return;
    setPages((prev) => prev.map((p) => (p.id === page.id ? page : p)));
  }, []);

  const loadDocumentData = useCallback(async () => {
    if (!id) return;
    try {
      const data = await documentRepository.getById(id);
      if (!data) {
        Alert.alert(t.common.error, t.common.notFound);
        router.back();
        return;
      }
      if (!mounted.current) return;
      // Pages just added by a scan / import: show the first one, offer a review of undetected ones
      const notice = scanNotices.take(id);
      setDocument(data.document);
      setPages(data.pages);
      let jumpTo = notice ? data.pages.findIndex((p) => notice.pageIds.includes(p.id)) : -1;
      if (jumpTo < 0 && !initialJumpDone.current && initialPage !== undefined) {
        initialJumpDone.current = true;
        jumpTo = resolveInitialPageIndex(initialPage, data.pages.length);
      }
      if (jumpTo >= 0) setCurrentPageIndex(jumpTo);
      else setCurrentPageIndex((idx) => Math.min(idx, Math.max(0, data.pages.length - 1)));
      if (notice && notice.undetectedPageIds.length > 0) {
        setReviewIds((prev) => Array.from(new Set([...prev, ...notice.undetectedPageIds])));
      }
      if (notice?.blankPageIds && notice.blankPageIds.length > 0) {
        setBlankPageIds((prev) => Array.from(new Set([...prev, ...notice.blankPageIds!])));
      }
      if (notice?.sidewaysPageIds && notice.sidewaysPageIds.length > 0) {
        setSidewaysPageIds((prev) => Array.from(new Set([...prev, ...notice.sidewaysPageIds!])));
      }
    } catch (err) {
      safeError('[DocumentDetailScreen] Error loading document:', err);
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [id, initialPage, router, t]);

  // Reload whenever the screen gets focus (e.g. back from crop / scan);
  // text recognition handles the pages of the open document first
  useFocusEffect(
    useCallback(() => {
      loadDocumentData();
      if (!id) return undefined;
      ocrService.prioritize(id);
      return () => ocrService.prioritize(null);
    }, [id, loadDocumentData])
  );

  const currentPage = pages[currentPageIndex] || null;
  const currentGeometryKey = currentPage
    ? ocrKey({ originalUri: currentPage.originalUri, corners: currentPage.corners, rotation: currentPage.rotation })
    : null;
  const currentAnnotationsKey = currentPage ? JSON.stringify(currentPage.annotations ?? []) : '';
  const previewKey = currentPage ? imagePipeline.previewKey(currentPage) : null;
  const isPreviewCurrent = !!currentPage && currentPage.renderKey === previewKey && currentPage.previewUri !== currentPage.originalUri;

  // Load redaction-scrubbed OCR lines for the active page whenever page, geometry, or annotations change
  useEffect(() => {
    const docId = document?.id ?? null;
    if (!docId || !currentPage || !currentGeometryKey) return;
    let active = true;
    const targetPage = currentPage;
    const geomKey = currentGeometryKey;
    const annKey = currentAnnotationsKey;
    const loadPageOcr = async () => {
      try {
        const [map, enabled] = await Promise.all([
          ocrService.textForDocument(docId, [targetPage]),
          ocrService.available ? ocrService.isEnabled() : Promise.resolve(false),
        ]);
        if (active) {
          setOcrEnabled(enabled);
          setPageOcrState({
            pageId: targetPage.id,
            geometryKey: geomKey,
            annotationsKey: annKey,
            record: map.get(targetPage.id) ?? null,
          });
        }
      } catch {
        if (active) {
          setPageOcrState({
            pageId: targetPage.id,
            geometryKey: geomKey,
            annotationsKey: annKey,
            record: null,
          });
        }
      }
    };
    void loadPageOcr();
    const unsubscribe = ocrService.subscribe((e) => {
      if (e.type === 'page' && e.documentId === docId && e.ok) {
        void loadPageOcr();
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [document, currentPage, currentGeometryKey, currentAnnotationsKey]);

  const highlightBoxes = useMemo(() => {
    if (!currentPage || !currentGeometryKey || !pageOcrState || !pageOcrState.record) return [];
    if (
      pageOcrState.pageId !== currentPage.id ||
      pageOcrState.geometryKey !== currentGeometryKey ||
      pageOcrState.annotationsKey !== currentAnnotationsKey
    ) {
      return [];
    }
    const q = findQuery.trim();
    if (!q) return [];
    return findMatchingWordBoxes(pageOcrState.record.lines, q);
  }, [currentPage, currentGeometryKey, currentAnnotationsKey, pageOcrState, findQuery]);

  const findStatusMessage = useMemo(() => {
    if (!isFindVisible || findQuery.trim().length === 0) return null;
    if (!ocrService.available) return t.scan.findOcrUnavailable;
    if (highlightBoxes.length > 0) {
      return highlightBoxes.length === 1
        ? t.filters.findMatchOne
        : formatString(t.filters.findMatches, { count: highlightBoxes.length });
    }
    const isOcrPending =
      ocrEnabled &&
      (!pageOcrState ||
        pageOcrState.pageId !== currentPage?.id ||
        pageOcrState.geometryKey !== currentGeometryKey ||
        pageOcrState.annotationsKey !== currentAnnotationsKey ||
        pageOcrState.record === null);
    return isOcrPending ? t.scan.findOcrPending : t.filters.findNoMatches;
  }, [
    isFindVisible,
    findQuery,
    highlightBoxes.length,
    ocrEnabled,
    pageOcrState,
    currentPage?.id,
    currentGeometryKey,
    currentAnnotationsKey,
    t.scan.findOcrUnavailable,
    t.scan.findOcrPending,
    t.filters.findMatchOne,
    t.filters.findMatches,
    t.filters.findNoMatches,
    formatString,
  ]);

  useEffect(() => {
    if (!findStatusMessage) return;
    const timer = setTimeout(() => {
      announce(findStatusMessage);
    }, 450);
    return () => clearTimeout(timer);
  }, [findStatusMessage, announce]);

  // Render the current page preview + filter thumbnails first (with background OCR paused),
  // then kick OCR and render the remaining pages in the background.
  useEffect(() => {
    if (!currentPage) return;
    let cancelled = false;
    const resumeOcr = ocrService.hold();
    (async () => {
      try {
        try {
          if (!isPreviewCurrent) {
            setIsRendering(true);
            const updated = await ensurePagePreview(currentPage.id);
            if (!cancelled && updated) replacePage(updated);
          }
        } catch (err) {
          safeError('[DocumentDetailScreen] render error', err);
          if (!cancelled) Alert.alert(t.common.error, t.filters.renderFailed);
        } finally {
          if (!cancelled && mounted.current) setIsRendering(false);
        }
        try {
          if (cancelled) return;
          const page = (await documentRepository.getPage(currentPage.id)) ?? currentPage;
          if (cancelled) return;
          const th = await imagePipeline.renderThumbnails(page, FILTER_ORDER);
          if (!cancelled && mounted.current) setThumbState({ key: thumbKeyOf(page), map: th });
        } catch (err) {
          safeWarn('[DocumentDetailScreen] thumbnails failed', err);
        }
      } finally {
        resumeOcr();
        if (!cancelled && mounted.current) ocrService.kick(400);
      }
      // background: keep the other previews (page list, library thumbnail) up to date
      for (const p of pages) {
        if (cancelled) break;
        if (p.id === currentPage.id || p.renderKey === imagePipeline.previewKey(p)) continue;
        try {
          const updated = await ensurePagePreview(p.id);
          if (!cancelled && updated) replacePage(updated);
        } catch {
          // shown again when the page is opened
        }
      }
    })();
    return () => {
      cancelled = true;
      resumeOcr();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage?.id, previewKey, pages.length]);

  // Thumbnails belong to one page geometry / adjustment state
  const thumbKey = currentPage ? thumbKeyOf(currentPage) : '';
  const thumbnails = thumbState.key === thumbKey ? thumbState.map : {};

  const getUndoStack = useCallback((page: DocumentPage): UndoStack<PageUndoSnapshot> => {
    let stack = undoStacksRef.current.get(page.id);
    if (!stack) {
      stack = new UndoStack<PageUndoSnapshot>(snapshotOf(page));
      undoStacksRef.current.set(page.id, stack);
    }
    return stack;
  }, []);

  const syncUndoFlags = useCallback((pageId: string, stack: UndoStack<PageUndoSnapshot>) => {
    setUndoFlags((prev) => ({
      ...prev,
      [pageId]: { canUndo: stack.canUndo, canRedo: stack.canRedo },
    }));
  }, []);

  const currentUndoFlags = currentPage ? undoFlags[currentPage.id] : undefined;
  const canUndo = currentUndoFlags?.canUndo ?? false;
  const canRedo = currentUndoFlags?.canRedo ?? false;

  const updateCurrent = async (
    patch: Partial<Pick<DocumentPage, 'filter' | 'rotation' | 'adjustments' | 'pageFormat'>>
  ) => {
    if (!currentPage) return;
    const stack = getUndoStack(currentPage);
    const next = { ...currentPage, ...patch };
    stack.push(snapshotOf(next));
    syncUndoFlags(currentPage.id, stack);
    replacePage(next);
    await documentRepository.updatePage(currentPage.id, patch);
  };

  const handleUndo = async () => {
    if (!currentPage) return;
    const stack = undoStacksRef.current.get(currentPage.id);
    if (!stack) return;
    const prevSnapshot = stack.undo();
    if (!prevSnapshot) return;
    const rotationChanged = prevSnapshot.rotation !== currentPage.rotation;
    syncUndoFlags(currentPage.id, stack);
    replacePage({ ...currentPage, ...prevSnapshot });
    await documentRepository.updatePage(currentPage.id, prevSnapshot);
    if (rotationChanged) ocrService.kick();
  };

  const handleRedo = async () => {
    if (!currentPage) return;
    const stack = undoStacksRef.current.get(currentPage.id);
    if (!stack) return;
    const nextSnapshot = stack.redo();
    if (!nextSnapshot) return;
    const rotationChanged = nextSnapshot.rotation !== currentPage.rotation;
    syncUndoFlags(currentPage.id, stack);
    replacePage({ ...currentPage, ...nextSnapshot });
    await documentRepository.updatePage(currentPage.id, nextSnapshot);
    if (rotationChanged) ocrService.kick();
  };

  const handleSelectFilter = async (newFilter: FilterType) => {
    if (!currentPage || currentPage.filter === newFilter) return;
    try {
      await updateCurrent({ filter: newFilter });
    } catch (err) {
      safeError('[DocumentDetailScreen] Error applying filter:', err);
      Alert.alert(t.common.error, t.filters.filterFailed);
    }
  };

  // Non-destructive rotation (stored, applied at render time)
  const handleRotate = async () => {
    if (!currentPage) return;
    try {
      await updateCurrent({ rotation: nextRotation(currentPage.rotation) });
      ocrService.kick(); // the text of a rotated page is recognized again
    } catch (err) {
      safeError('[DocumentDetailScreen] Rotation error:', err);
      Alert.alert(t.common.error, t.filters.rotateFailed);
    }
  };

  const handleAdjust = async (adj: Adjustments) => {
    try {
      await updateCurrent({ adjustments: adj });
    } catch (err) {
      safeError('[DocumentDetailScreen] Adjust error:', err);
      Alert.alert(t.common.error, t.filters.filterFailed);
    }
  };

  const handleApplyToAll = async () => {
    if (!currentPage || !document) return;
    await documentRepository.updateAllPages(document.id, {
      filter: currentPage.filter,
      adjustments: currentPage.adjustments,
    });
    await loadDocumentData();
    Alert.alert(t.filters.applyToAll, t.filters.appliedToAll);
  };

  // Refresh the bridge only after render, while this editor owns the session.
  useLayoutEffect(() => {
    if (currentPage && adjustSheetSession.get()?.owner === adjustOwner) {
      adjustSheetSession.publish({ owner: adjustOwner, value: currentPage.adjustments, onChange: handleAdjust, onApplyToAll: handleApplyToAll });
    }
  });
  useEffect(() => () => adjustSheetSession.clear(adjustOwner), [adjustOwner]);

  const handleCrop = () => {
    if (!currentPage) return;
    setReviewIds((prev) => prev.filter((pid) => pid !== currentPage.id));
    router.push({ pathname: '/crop', params: { pageId: currentPage.id, documentId: id } });
  };

  const deletePageAt = (index: number) => {
    const page = pages[index];
    if (!page || !document) return;
    if (pages.length <= 1) {
      Alert.alert(t.library.deleteDocument, t.filters.deleteLastPage, [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: t.common.delete,
          style: 'destructive',
          onPress: async () => {
            await documentRepository.delete(document.id);
            router.replace('/(tabs)/(library)');
          },
        },
      ]);
      return;
    }
    Alert.alert(t.filters.deletePage, t.filters.deletePageConfirm, [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: t.common.delete,
        style: 'destructive',
        onPress: async () => {
          await documentRepository.deletePage(page.id);
          // keep showing the same page if a page before it was deleted (index is clamped on reload)
          setCurrentPageIndex((i) => (index < i ? i - 1 : i));
          await loadDocumentData();
        },
      },
    ]);
  };

  const afterScan = async (outcome: ScanOutcome) => {
    // the scan flows leave a notice (new pages, undetected pages) that the reload picks up
    if (outcome.status === 'saved' && mounted.current) await loadDocumentData();
  };

  /** Scanner (iOS document scanner or ScanFlow camera) – adds pages or retakes one. */
  const scanPages = async (replacePageId?: string) => {
    if (!document) return;
    await afterScan(await scanner.scan(replacePageId ? { documentId: document.id, replacePageId } : { documentId: document.id }));
  };

  const importPagesFromLibrary = async () => {
    if (!document) return;
    await afterScan(await scanner.importFromLibrary({ documentId: document.id }));
  };

  const importPagesFromFiles = async () => {
    if (!document) return;
    const outcome = await pdfToolkitService.pickAndImportFiles({
      defaultTitle: document.title,
      documentId: document.id,
    });
    if (outcome.status === 'saved' && mounted.current) {
      await loadDocumentData();
    } else if (outcome.status === 'unavailable') {
      Alert.alert(t.library.importPdfUnavailableTitle, t.library.importPdfUnavailableMessage);
    } else if (outcome.status === 'locked') {
      Alert.alert(t.library.importPdfLockedTitle, t.library.importPdfLockedMessage);
    } else if (outcome.status === 'failed') {
      Alert.alert(t.common.error, t.library.importPdfFailed);
    }
  };

  const handleAddPage = () => {
    Alert.alert(t.filters.addPage, t.filters.addPageSource, [
      { text: t.common.cancel, style: 'cancel' },
      // short delay: let the alert finish closing before a native picker / scanner is presented
      { text: t.filters.fromLibrary, onPress: () => setTimeout(importPagesFromLibrary, 300) },
      { text: t.library.importFiles, onPress: () => setTimeout(importPagesFromFiles, 300) },
      { text: t.filters.fromCamera, onPress: () => setTimeout(() => scanPages(), 300) },
    ]);
  };

  const handleExtractPages = (selectedPageIds: string[]) => {
    if (!document || selectedPageIds.length === 0) return;
    closeEditorThen(async () => {
      try {
        const defaultTitle = formatString(t.filters.extractDefaultTitle, { title: document.title });
        const created = await documentRepository.extractPagesToDocument(
          document.id,
          selectedPageIds,
          defaultTitle
        );
        if (!created || !mounted.current) return;
        Alert.alert(t.filters.extractSuccessTitle, t.filters.extractSuccessMessage, [
          { text: t.filters.stayHere, style: 'cancel' },
          {
            text: t.filters.openNewDocument,
            onPress: () => router.push(`/document/${created.id}` as never),
          },
        ]);
      } catch (err) {
        safeError('[DocumentDetailScreen] Extract pages failed:', err);
        Alert.alert(t.common.error, t.filters.extractFailed);
      }
    });
  };

  const handleSplitAtPage = (splitPageNumber: number) => {
    if (!document || splitPageNumber < 2 || splitPageNumber > pages.length) return;
    Alert.alert(
      formatString(t.filters.splitConfirmTitle, { page: splitPageNumber }),
      formatString(t.filters.splitConfirmMessage, { prev: splitPageNumber - 1, page: splitPageNumber }),
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: t.filters.splitAction,
          onPress: () =>
            closeEditorThen(async () => {
              try {
                const defaultTitle = formatString(t.filters.splitDefaultTitle, { title: document.title });
                const created = await documentRepository.splitDocumentAtPage(
                  document.id,
                  splitPageNumber,
                  defaultTitle
                );
                await loadDocumentData();
                if (!created || !mounted.current) return;
                Alert.alert(t.filters.extractSuccessTitle, t.filters.extractSuccessMessage, [
                  { text: t.filters.stayHere, style: 'cancel' },
                  {
                    text: t.filters.openNewDocument,
                    onPress: () => router.push(`/document/${created.id}` as never),
                  },
                ]);
              } catch (err) {
                safeError('[DocumentDetailScreen] Split document failed:', err);
                Alert.alert(t.common.error, t.filters.splitFailed);
              }
            }),
        },
      ]
    );
  };

  // The page editor is a modal: native pickers / the scanner can only be presented once it is gone.
  const editorAction = useRef<(() => void) | null>(null);
  const runEditorAction = () => {
    const action = editorAction.current;
    editorAction.current = null;
    action?.();
  };
  const closeEditorThen = (action: () => void) => {
    editorAction.current = action;
    setIsPageEditorVisible(false);
    setTimeout(runEditorAction, 900); // fallback if onDismiss is not delivered
  };

  const reviewPages = pages.filter((p) => reviewIds.includes(p.id) && p.corners === null);
  const handleReview = () => {
    const page = reviewPages[0];
    if (!page) return;
    setReviewIds((prev) => prev.filter((pid) => pid !== page.id));
    const idx = pages.findIndex((p) => p.id === page.id);
    if (idx >= 0) setCurrentPageIndex(idx);
    router.push({ pathname: '/crop', params: { pageId: page.id, documentId: id } });
  };

  const isCurrentBlank = !!currentPage && blankPageIds.includes(currentPage.id);
  const isCurrentSideways = !!currentPage && !isCurrentBlank && sidewaysPageIds.includes(currentPage.id);

  const dismissBlankPage = (pageId: string) => {
    setBlankPageIds((prev) => prev.filter((pid) => pid !== pageId));
  };

  const handleDeleteBlankPage = async () => {
    if (!currentPage || !document) return;
    const targetId = currentPage.id;
    setBlankPageIds((prev) => prev.filter((pid) => pid !== targetId));
    setSidewaysPageIds((prev) => prev.filter((pid) => pid !== targetId));
    setReviewIds((prev) => prev.filter((pid) => pid !== targetId));
    if (pages.length <= 1) {
      deletePageAt(currentPageIndex);
      return;
    }
    await documentRepository.deletePage(targetId);
    setCurrentPageIndex((i) => Math.max(0, Math.min(i, pages.length - 2)));
    await loadDocumentData();
    announce(t.scan.blankPageDeleted);
  };

  const dismissSidewaysPage = (pageId: string) => {
    setSidewaysPageIds((prev) => prev.filter((pid) => pid !== pageId));
  };

  const handleRotateSidewaysPage = async () => {
    if (!currentPage) return;
    const targetId = currentPage.id;
    setSidewaysPageIds((prev) => prev.filter((pid) => pid !== targetId));
    await handleRotate();
    announce(t.scan.sidewaysPageRotated);
  };

  const handleMovePage = async (from: number, to: number) => {
    if (!document) return;
    const nextIds = movePageToIndex(
      pages.map((p) => p.id),
      from,
      to
    );
    if (!nextIds) return;
    const byId = new Map(pages.map((p) => [p.id, p]));
    const next = nextIds.map((pid, idx) => ({ ...byId.get(pid)!, pageNumber: idx + 1 }));
    setPages(next);
    if (currentPage) setCurrentPageIndex(next.findIndex((p) => p.id === currentPage.id));
    await documentRepository.reorderPages(document.id, nextIds);
    announce(formatString(t.accessibility.pageMoved, { page: to + 1 }));
  };

  const handleDuplicatePage = async (pageId: string) => {
    if (!document) return;
    try {
      const created = await documentRepository.duplicatePage(pageId);
      if (!created) return;
      await loadDocumentData();
      announce(t.accessibility.pageDuplicated);
    } catch (err) {
      safeError('[DocumentDetailScreen] Duplicate page failed:', err);
      Alert.alert(t.common.error, t.filters.duplicatePageFailed);
    }
  };

  const handleBatchRotatePages = async (pageIds: string[]) => {
    if (!document || pageIds.length === 0) return;
    try {
      const pageMap = new Map(pages.map((p) => [p.id, p]));
      const groups = new Map<ReturnType<typeof nextRotation>, string[]>();
      for (const pid of pageIds) {
        const page = pageMap.get(pid);
        if (!page) continue;
        const targetRotation = nextRotation(page.rotation);
        const list = groups.get(targetRotation);
        if (list) list.push(pid);
        else groups.set(targetRotation, [pid]);
      }
      for (const [rotation, groupIds] of groups) {
        await documentRepository.batchUpdatePages(document.id, groupIds, { rotation });
      }
      await loadDocumentData();
      ocrService.kick(400);
      announce(formatString(t.accessibility.pagesUpdated, { count: pageIds.length }));
    } catch (err) {
      safeError('[DocumentDetailScreen] Batch rotate failed:', err);
      Alert.alert(t.common.error, t.filters.batchUpdateFailed);
    }
  };

  const handleBatchFilterPages = async (pageIds: string[], filter: FilterType) => {
    if (!document || pageIds.length === 0) return;
    try {
      await documentRepository.batchUpdatePages(document.id, pageIds, { filter });
      await loadDocumentData();
      announce(formatString(t.accessibility.pagesUpdated, { count: pageIds.length }));
    } catch (err) {
      safeError('[DocumentDetailScreen] Batch filter failed:', err);
      Alert.alert(t.common.error, t.filters.batchUpdateFailed);
    }
  };

  const handleSaveAnnotations = async (nextAnnotations: PageAnnotation[]) => {
    if (!currentPage) return;
    const pageId = currentPage.id;
    setPages((prev) =>
      prev.map((p, idx) => (idx === currentPageIndex ? { ...p, annotations: nextAnnotations } : p))
    );
    await documentRepository.updatePage(pageId, { annotations: nextAnnotations });
  };

  const onAreaLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setArea({ w: width, h: height });
  };

  if (loading || !document || !currentPage) {
    return (
      <View style={[styles.loadingContainer, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  // Page card with the exact page aspect ratio (same as in the exported PDF)
  const cardSize = area
    ? (() => {
        const w = Math.min(area.w, area.h * aspect);
        return { width: w, height: w / aspect };
      })()
    : { width: SCREEN_WIDTH * 0.8, height: (SCREEN_WIDTH * 0.8) / aspect };
  const showUri = isPreviewCurrent || currentPage.previewUri !== currentPage.originalUri ? currentPage.previewUri : null;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['bottom']}>
      <Stack.Screen options={{ title: document.title }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="magnifyingglass"
          accessibilityLabel={t.filters.findInDocument}
          onPress={() => setIsFindVisible((v) => !v)}
        />
        <Stack.Toolbar.Button icon="square.and.arrow.up" accessibilityLabel={t.export.title}
          onPress={() => router.push({ pathname: '/sheets/export', params: { documentId: document.id, pageIndex: String(currentPageIndex) } })} />
        <Stack.Toolbar.Menu icon="ellipsis.circle" accessibilityLabel={t.library.options}>
          <Stack.Toolbar.MenuAction
            icon={document.isFavorite ? 'star.fill' : 'star'}
            onPress={async () => {
              await documentRepository.toggleFavorite(document.id);
              void loadDocumentData();
            }}
          >
            {document.isFavorite ? t.favorites.removeFavorite : t.favorites.addFavorite}
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="pencil" onPress={() => {
            setPromptState({ visible: true, title: t.library.renameDocument, initialValue: document.title,
              onConfirm: async (newTitle) => { await documentRepository.update(document.id, { title: newTitle }); loadDocumentData(); },
            });
          }}>{t.library.renameDocument}</Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="signature" onPress={() => setIsAnnotationModalVisible(true)}>{t.annotations.insertSignature}</Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="folder" onPress={() => router.push({ pathname: '/sheets/move', params: { documentId: document.id } })}>{t.library.moveToFolder}</Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="doc.on.doc" onPress={async () => {
            const dup = await documentRepository.duplicate(document.id, t.common.copySuffix);
            if (dup) router.replace(`/document/${dup.id}` as never);
          }}>{t.library.duplicateDocument}</Stack.Toolbar.MenuAction>
          {ocrService.available ? <Stack.Toolbar.MenuAction icon="doc.text" onPress={() => router.push({ pathname: '/sheets/text', params: { documentId: document.id, title: document.title } })}>{t.ocr.menuAction}</Stack.Toolbar.MenuAction> : null}
          <Stack.Toolbar.MenuAction icon="trash" destructive onPress={() => {
            Alert.alert(t.library.deleteDocument, t.library.deleteConfirm, [
              { text: t.common.cancel, style: 'cancel' },
              {
                text: t.common.delete,
                style: 'destructive',
                onPress: async () => {
                  await documentRepository.delete(document.id);
                  router.replace('/(tabs)/(library)');
                },
              },
            ]);
          }}>{t.library.deleteDocument}</Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>

      {/* In-document OCR Find bar */}
      {isFindVisible ? (
        <View
          style={[
            styles.findBar,
            corner(radius.md),
            {
              backgroundColor: colors.surface,
              borderColor: colors.borderLight,
            },
          ]}
        >
          <Icon name="magnifyingglass" size={16} color={colors.textMuted} />
          <TextInput
            value={findQuery}
            onChangeText={setFindQuery}
            placeholder={t.filters.findPlaceholder}
            placeholderTextColor={colors.textMuted}
            style={[styles.findInput, { color: colors.textPrimary }]}
            autoCorrect={false}
            returnKeyType="search"
            accessibilityLabel={t.filters.findInDocument}
          />
          {findStatusMessage ? (
            <Text style={[typography.caption1, { color: highlightBoxes.length > 0 ? colors.primaryText : colors.textMuted, fontWeight: '600' }]}>
              {findStatusMessage}
            </Text>
          ) : null}
          {findQuery.length > 0 ? (
            <TouchableOpacity
              onPress={() => setFindQuery('')}
              hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
              accessibilityRole="button"
              accessibilityLabel={t.common.reset}
            >
              <Icon name="xmark.circle.fill" size={16} color={colors.textMuted} />
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            onPress={() => {
              setFindQuery('');
              setIsFindVisible(false);
            }}
            style={styles.findCloseButton}
            accessibilityRole="button"
            accessibilityLabel={t.common.close}
          >
            <Icon name="xmark" size={16} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Review hint: blank page, sideways page, or undetected document edge */}
      {isCurrentBlank ? (
        <Card radius={radius.md} color={colors.primarySubdued} borderColor={colors.primaryBorder} style={styles.contentReviewBanner}>
          <View style={styles.contentReviewHeader}>
            <Icon name="doc" size={18} color={colors.primaryText} />
            <Text numberOfLines={2} style={[typography.footnote, styles.reviewText, { color: colors.textPrimary, fontWeight: '600' }]}>
              {t.scan.blankPageTitle}
            </Text>
          </View>
          <View style={styles.contentReviewActions}>
            <TouchableOpacity
              onPress={() => void handleDeleteBlankPage()}
              style={styles.contentReviewButton}
              accessibilityRole="button"
              accessibilityLabel={t.scan.blankPageActionDelete}
            >
              <Text style={[typography.footnote, { color: colors.dangerText, fontWeight: '700' }]}>{t.scan.blankPageActionDelete}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => dismissBlankPage(currentPage.id)}
              style={styles.contentReviewButton}
              accessibilityRole="button"
              accessibilityLabel={t.scan.blankPageActionKeep}
            >
              <Text style={[typography.footnote, { color: colors.primaryText, fontWeight: '700' }]}>{t.scan.blankPageActionKeep}</Text>
            </TouchableOpacity>
          </View>
        </Card>
      ) : isCurrentSideways ? (
        <Card radius={radius.md} color={colors.primarySubdued} borderColor={colors.primaryBorder} style={styles.contentReviewBanner}>
          <View style={styles.contentReviewHeader}>
            <Icon name="rotate.right" size={18} color={colors.primaryText} />
            <Text numberOfLines={2} style={[typography.footnote, styles.reviewText, { color: colors.textPrimary, fontWeight: '600' }]}>
              {t.scan.sidewaysPageTitle}
            </Text>
          </View>
          <View style={styles.contentReviewActions}>
            <TouchableOpacity
              onPress={() => void handleRotateSidewaysPage()}
              style={styles.contentReviewButton}
              accessibilityRole="button"
              accessibilityLabel={t.scan.sidewaysPageActionRotate}
            >
              <Text style={[typography.footnote, { color: colors.primaryText, fontWeight: '700' }]}>{t.scan.sidewaysPageActionRotate}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => dismissSidewaysPage(currentPage.id)}
              style={styles.contentReviewButton}
              accessibilityRole="button"
              accessibilityLabel={t.scan.sidewaysPageActionIgnore}
            >
              <Text style={[typography.footnote, { color: colors.textSecondary, fontWeight: '700' }]}>{t.scan.sidewaysPageActionIgnore}</Text>
            </TouchableOpacity>
          </View>
        </Card>
      ) : reviewPages.length > 0 ? (
        <Card radius={radius.md} color={colors.primarySubdued} borderColor={colors.primaryBorder} style={styles.reviewBanner}>
          <Icon name="crop" size={18} color={colors.primaryText} />
          <Text numberOfLines={2} style={[typography.footnote, styles.reviewText, { color: colors.textPrimary }]}>
            {reviewPages.length === 1
              ? formatString(t.scan.reviewOne, { page: pages.indexOf(reviewPages[0]) + 1 })
              : formatString(t.scan.reviewMany, { count: reviewPages.length })}
          </Text>
          <TouchableOpacity onPress={handleReview} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Text style={[typography.footnote, { color: colors.primaryText, fontWeight: '700' }]}>{t.scan.reviewAction}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setReviewIds([])}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel={t.common.close}
            style={styles.reviewClose}
          >
            <Icon name="xmark" size={16} color={colors.textSecondary} />
          </TouchableOpacity>
        </Card>
      ) : null}

      {/* Page viewer */}
      <View style={styles.pageViewerContainer}>
        <View style={styles.pageArea} onLayout={onAreaLayout}>
          {/* Shadow on Card's wrapper, the page image is clipped inside */}
          <Card
            radius={radius.sm}
            elevated="raised"
            clip
            color="#FFFFFF"
            borderColor={colors.cardBorder}
            style={cardSize}
            contentStyle={styles.documentCard}
          >
            {showUri ? (
              <Image
                key={showUri}
                source={{ uri: showUri }}
                style={styles.documentImage}
                resizeMode="stretch"
                onLoad={(e) => {
                  const { width, height } = e.nativeEvent.source;
                  if (width > 0 && height > 0) setAspect(width / height);
                }}
              />
            ) : null}
            {!isRendering && showUri && highlightBoxes.length > 0 ? (
              <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                {highlightBoxes.map((b, idx) => (
                  <View
                    key={`${idx}-${b.x}-${b.y}`}
                    style={[
                      styles.ocrHighlightBox,
                      {
                        left: `${b.x * 100}%`,
                        top: `${b.y * 100}%`,
                        width: `${b.w * 100}%`,
                        height: `${b.h * 100}%`,
                      },
                    ]}
                  />
                ))}
              </View>
            ) : null}
            {isRendering || !showUri ? (
              <View style={styles.processingOverlay}>
                <ActivityIndicator size="large" color="#FFFFFF" />
                <Text style={[typography.footnote, { color: '#FFFFFF', marginTop: 8 }]}>
                  {t.filters.rendering}
                </Text>
              </View>
            ) : null}
          </Card>
        </View>

        {pages.length > 1 && (
          <View style={styles.paginationRow}>
            <TouchableOpacity
              disabled={currentPageIndex === 0}
              onPress={() => setCurrentPageIndex((prev) => Math.max(0, prev - 1))}
              hitSlop={{ top: 10, bottom: 10, left: 12, right: 12 }}
              style={[styles.arrowButton, { backgroundColor: colors.surfaceSubdued, opacity: currentPageIndex === 0 ? 0.35 : 1 }]}
              accessibilityRole="button"
            >
              <Icon name="chevron.left" size={18} color={colors.textPrimary} weight="semibold" />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={openPageEditor}
              hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
              style={[styles.pageCountPill, { backgroundColor: colors.surfaceSubdued }]}
              accessibilityRole="button"
            >
              <Text style={[typography.footnote, { color: colors.textPrimary, fontWeight: '600' }]}>
                {currentPageIndex + 1} / {pages.length}
              </Text>
              <Icon name="square.grid.2x2" size={13} color={colors.textSecondary} />
            </TouchableOpacity>
            <TouchableOpacity
              disabled={currentPageIndex === pages.length - 1}
              onPress={() => setCurrentPageIndex((prev) => Math.min(pages.length - 1, prev + 1))}
              hitSlop={{ top: 10, bottom: 10, left: 12, right: 12 }}
              style={[styles.arrowButton, { backgroundColor: colors.surfaceSubdued, opacity: currentPageIndex === pages.length - 1 ? 0.35 : 1 }]}
              accessibilityRole="button"
            >
              <Icon name="chevron.right" size={18} color={colors.textPrimary} weight="semibold" />
            </TouchableOpacity>
          </View>
        )}

        <View style={styles.quickActionRow}>
          {(canUndo || canRedo) ? (
            <TouchableOpacity
              activeOpacity={0.7}
              disabled={!canUndo}
              onPress={handleUndo}
              style={[styles.undoButton, { backgroundColor: colors.surfaceSubdued, opacity: canUndo ? 1 : 0.35 }]}
              accessibilityRole="button"
              accessibilityLabel={t.filters.undo}
              accessibilityState={{ disabled: !canUndo }}
            >
              <Icon name="arrow.uturn.backward" size={18} color={colors.textPrimary} />
            </TouchableOpacity>
          ) : (
            <View style={styles.undoPlaceholder} />
          )}
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => setIsAnnotationModalVisible(true)}
            style={styles.addMoreButton}
          >
            <Icon name="signature" size={18} color={colors.primary} />
            <Text style={[typography.subhead, styles.addMoreText, { color: colors.primary }]}>{t.annotations.insertSignature}</Text>
          </TouchableOpacity>
          {(canUndo || canRedo) ? (
            <TouchableOpacity
              activeOpacity={0.7}
              disabled={!canRedo}
              onPress={handleRedo}
              style={[styles.undoButton, { backgroundColor: colors.surfaceSubdued, opacity: canRedo ? 1 : 0.35 }]}
              accessibilityRole="button"
              accessibilityLabel={t.filters.redo}
              accessibilityState={{ disabled: !canRedo }}
            >
              <Icon name="arrow.uturn.forward" size={18} color={colors.textPrimary} />
            </TouchableOpacity>
          ) : (
            <View style={styles.undoPlaceholder} />
          )}
        </View>
      </View>

      {/* Filter strip with rendered thumbnails */}
      <FilterStrip
        activeFilter={currentPage.filter}
        thumbnails={thumbnails}
        fallbackUri={currentPage.proxyUri ?? currentPage.originalUri}
        onSelectFilter={handleSelectFilter}
      />

      <DocumentBottomBar
        onRotate={handleRotate}
        onCrop={handleCrop}
        onAdjust={() => {
          adjustSheetSession.publish({ owner: adjustOwner, value: currentPage.adjustments, onChange: handleAdjust, onApplyToAll: handleApplyToAll });
          router.push('/sheets/adjust');
        }}
        onDeletePage={() => deletePageAt(currentPageIndex)}
        onAddPage={handleAddPage}
      />

      <PageEditorModal
        visible={isPageEditorVisible}
        modalKey={pageEditorKey}
        pages={pages}
        onClose={() => setIsPageEditorVisible(false)}
        onMovePage={handleMovePage}
        onDeletePage={deletePageAt}
        onRetakePage={(idx) => {
          const page = pages[idx];
          if (page) closeEditorThen(() => scanPages(page.id));
        }}
        onAddPage={() => closeEditorThen(handleAddPage)}
        onDuplicatePage={(pageId) => void handleDuplicatePage(pageId)}
        onBatchRotatePages={(pageIds) => void handleBatchRotatePages(pageIds)}
        onBatchFilterPages={(pageIds, filter) => void handleBatchFilterPages(pageIds, filter)}
        onExtractPages={handleExtractPages}
        onSplitAtPage={handleSplitAtPage}
        onDismiss={runEditorAction}
      />

      <SignatureAnnotationModal
        visible={isAnnotationModalVisible}
        page={currentPage}
        onClose={() => setIsAnnotationModalVisible(false)}
        onSaveAnnotations={handleSaveAnnotations}
      />

      <PromptModal
        visible={promptState.visible}
        title={promptState.title}
        initialValue={promptState.initialValue}
        placeholder={t.library.documentNamePlaceholder}
        onClose={() => setPromptState((prev) => ({ ...prev, visible: false }))}
        onConfirm={promptState.onConfirm}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageViewerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  pageArea: {
    flex: 1,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
  },
  documentCard: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  documentImage: {
    width: '100%',
    height: '100%',
  },
  processingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.68)',
    zIndex: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  paginationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginTop: 10,
  },
  quickActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  arrowButton: {
    width: PAGINATION_PILL_HEIGHT,
    height: PAGINATION_PILL_HEIGHT,
    ...capsule(PAGINATION_PILL_HEIGHT),
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageCountPill: {
    height: PAGINATION_PILL_HEIGHT,
    ...capsule(PAGINATION_PILL_HEIGHT),
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 6,
  },
  addMoreButton: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  addMoreText: {
    fontWeight: '600',
    marginLeft: 6,
  },
  reviewBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginBottom: 4,
    paddingVertical: 8,
    paddingHorizontal: 12,
    gap: 10,
  },
  reviewText: {
    flex: 1,
  },
  reviewClose: {
    padding: 2,
  },
  contentReviewBanner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 16,
    marginBottom: 4,
    paddingVertical: 6,
    paddingHorizontal: 12,
    gap: 8,
  },
  contentReviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
    minWidth: 140,
  },
  contentReviewActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 4,
  },
  contentReviewButton: {
    minHeight: 44,
    paddingHorizontal: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  findBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 6,
    marginBottom: 4,
    paddingHorizontal: 12,
    minHeight: 44,
    borderWidth: hairline,
    gap: 8,
  },
  findInput: {
    flex: 1,
    minHeight: 36,
    fontSize: 15,
  },
  findCloseButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ocrHighlightBox: {
    position: 'absolute',
    backgroundColor: 'rgba(255, 214, 10, 0.42)',
    borderColor: 'rgba(255, 184, 0, 0.75)',
    borderWidth: hairline,
  },
  undoButton: {
    minWidth: 44,
    minHeight: 44,
    ...capsule(44),
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  undoPlaceholder: {
    width: 44,
    height: 44,
    marginTop: 8,
  },
});
