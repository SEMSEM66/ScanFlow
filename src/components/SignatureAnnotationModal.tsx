import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type GestureResponderEvent,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Icon } from './ui/Icon';
import { corner, hairline, radius, useTheme } from '../theme';
import { useTranslation } from '../i18n';
import type { DocumentPage, PageAnnotation, SavedSignature, StrokePoint } from '../types';
import { imagePipeline, signatureRepository } from '../services';
import { safeError, safeWarn } from '../utils/safeLog';
import {
  computePreviewBoxSize,
  createAnnotationHistory,
  createDateStampAnnotation,
  createHighlighterAnnotation,
  createPenAnnotation,
  createRedactionAnnotation,
  createSignatureAnnotation,
  createTextAnnotation,
  moveAnnotation,
  pushAnnotationHistory,
  redoAnnotationHistory,
  rotateAnnotation,
  scaleAnnotation,
  undoAnnotationHistory,
  type AnnotationHistoryState,
} from '../utils/annotationEditor';
import { AnnotationCanvas } from './annotations/AnnotationCanvas';
import { AnnotationToolbar } from './annotations/AnnotationToolbar';
import { INK_COLORS, SignaturePadPanel } from './annotations/SignaturePadPanel';

interface SignatureAnnotationModalProps {
  visible: boolean;
  /** When provided, opens the full Page Annotation & Signature editor for this page. */
  page?: DocumentPage | null;
  onClose: () => void;
  onSaveAnnotations?: (annotations: PageAnnotation[]) => Promise<void> | void;
}

export const SignatureAnnotationModal: React.FC<SignatureAnnotationModalProps> = ({
  visible,
  page,
  onClose,
  onSaveAnnotations,
}) => {
  const { colors, typography, spacing } = useTheme();
  const { t, language } = useTranslation();

  const [signatures, setSignatures] = useState<SavedSignature[]>([]);
  const [history, setHistory] = useState<AnnotationHistoryState>(() => createAnnotationHistory([]));
  const [annotations, setAnnotations] = useState<PageAnnotation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawingPadOpen, setDrawingPadOpen] = useState(false);
  const [textModalOpen, setTextModalOpen] = useState(false);
  const [customText, setCustomText] = useState('');
  const [saving, setSaving] = useState(false);

  const [sigName, setSigName] = useState('');
  const [sigColor, setSigColor] = useState<string>(INK_COLORS[0]);
  const [padStrokes, setPadStrokes] = useState<StrokePoint[][]>([]);
  const activeStrokeRef = useRef<StrokePoint[]>([]);
  const [padSize, setPadSize] = useState({ width: 300, height: 150 });
  const [, setStrokeTick] = useState(0);

  const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 });
  const [previewLayout, setPreviewLayout] = useState({ width: 0, height: 0 });
  const dragOriginRef = useRef<{
    id: string;
    startPageX: number;
    startPageY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const [isDraggingAnnotation, setIsDraggingAnnotation] = useState(false);
  const annotationsRef = useRef<PageAnnotation[]>([]);

  useEffect(() => {
    annotationsRef.current = annotations;
  }, [annotations]);

  const pageImageUri = page ? page.previewUri || page.proxyUri || page.originalUri : '';

  useEffect(() => {
    if (!visible || !pageImageUri) return;
    let cancelled = false;
    Image.getSize(
      pageImageUri,
      (width, height) => {
        if (!cancelled && width > 0 && height > 0) setNaturalSize({ width, height });
      },
      () => {
        // Fallback handled by computePreviewBoxSize (3:4) and Image.onLoad
      }
    );
    return () => {
      cancelled = true;
    };
  }, [visible, pageImageUri]);

  const previewBoxSize = useMemo(
    () => computePreviewBoxSize(naturalSize.width, naturalSize.height),
    [naturalSize.width, naturalSize.height]
  );

  const pushAnnotations = useCallback((next: PageAnnotation[]) => {
    setHistory((prev) => pushAnnotationHistory(prev, next));
    setAnnotations(next);
  }, []);

  const addAnnotation = useCallback(
    (ann: PageAnnotation) => {
      pushAnnotations([...annotationsRef.current, ann]);
      setSelectedId(ann.id);
    },
    [pushAnnotations]
  );

  const handleUndo = useCallback(() => {
    setHistory((prev) => {
      const next = undoAnnotationHistory(prev);
      if (next !== prev) {
        setAnnotations(next.present);
        setSelectedId(next.present[next.present.length - 1]?.id ?? null);
      }
      return next;
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistory((prev) => {
      const next = redoAnnotationHistory(prev);
      if (next !== prev) {
        setAnnotations(next.present);
        setSelectedId(next.present[next.present.length - 1]?.id ?? null);
      }
      return next;
    });
  }, []);

  const loadSignatures = useCallback(async () => {
    try {
      setSignatures(await signatureRepository.getAll());
    } catch (err) {
      safeWarn('[SignatureAnnotationModal] Could not load signatures:', err);
    }
  }, []);

  const handleModalShow = useCallback(() => {
    void loadSignatures();
    const initial = page?.annotations ? [...page.annotations] : [];
    setHistory(createAnnotationHistory(initial));
    setAnnotations(initial);
    setSelectedId(initial[initial.length - 1]?.id ?? null);
    setDrawingPadOpen(!page);
    setNaturalSize({ width: 0, height: 0 });
    setPreviewLayout({ width: 0, height: 0 });
  }, [page, loadSignatures]);

  const selectedAnn = annotations.find((a) => a.id === selectedId) ?? null;

  const toPadPoint = (evt: GestureResponderEvent): StrokePoint => ({
    x: Math.max(0, Math.min(1, evt.nativeEvent.locationX / Math.max(1, padSize.width))),
    y: Math.max(0, Math.min(1, evt.nativeEvent.locationY / Math.max(1, padSize.height))),
  });

  const handlePadTouchStart = (evt: GestureResponderEvent) => {
    activeStrokeRef.current = [toPadPoint(evt)];
    setPadStrokes((prev) => [...prev, activeStrokeRef.current]);
  };

  const handlePadTouchMove = (evt: GestureResponderEvent) => {
    activeStrokeRef.current.push(toPadPoint(evt));
    setStrokeTick((n) => n + 1);
  };

  const handleAnnotationTouchStart = (ann: PageAnnotation, evt: GestureResponderEvent) => {
    setSelectedId(ann.id);
    if (previewLayout.width <= 0 || previewLayout.height <= 0) {
      dragOriginRef.current = null;
      return;
    }
    setIsDraggingAnnotation(true);
    dragOriginRef.current = {
      id: ann.id,
      startPageX: evt.nativeEvent.pageX,
      startPageY: evt.nativeEvent.pageY,
      origX: ann.x,
      origY: ann.y,
    };
  };

  const handleAnnotationTouchMove = (evt: GestureResponderEvent) => {
    const drag = dragOriginRef.current;
    if (!drag || previewLayout.width <= 0 || previewLayout.height <= 0) return;
    const dxPx = evt.nativeEvent.pageX - drag.startPageX;
    const dyPx = evt.nativeEvent.pageY - drag.startPageY;
    setAnnotations((curr) =>
      curr.map((a) =>
        a.id !== drag.id
          ? a
          : moveAnnotation({ ...a, x: drag.origX, y: drag.origY }, dxPx, dyPx, previewLayout.width, previewLayout.height)
      )
    );
  };

  const handleAnnotationTouchEnd = () => {
    const hadDrag = dragOriginRef.current !== null;
    dragOriginRef.current = null;
    setIsDraggingAnnotation(false);
    if (hadDrag) pushAnnotations(annotationsRef.current);
  };

  const currentIds = () => annotationsRef.current.map((a) => a.id);

  const insertSignatureAnnotation = (sig: SavedSignature) => {
    if (!page) return;
    addAnnotation(createSignatureAnnotation(sig, currentIds()));
    setDrawingPadOpen(false);
  };

  const handleSaveDrawnSignature = async () => {
    if (padStrokes.length === 0) return;
    setSaving(true);
    try {
      const created = await signatureRepository.createFromStrokes({
        name: sigName.trim() || t.annotations.defaultSignatureName,
        strokes: padStrokes,
        color: sigColor,
      });
      await loadSignatures();
      setPadStrokes([]);
      setSigName('');
      if (page) insertSignatureAnnotation(created);
      else setDrawingPadOpen(false);
    } catch (err) {
      safeError('[SignatureAnnotationModal] Save signature failed:', err);
    } finally {
      setSaving(false);
    }
  };

  const handleCapturePhotoSignature = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(t.scan.photoPermissionTitle, t.scan.photoPermissionMessage);
        return;
      }
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        quality: 0.9,
      });
      if (picked.canceled || !picked.assets?.[0]?.uri) return;
      const extracted = await imagePipeline.extractSignatureFromPhoto(picked.assets[0].uri, sigColor);
      const created = await signatureRepository.createFromPhoto({
        name: sigName.trim() || t.annotations.defaultSignatureName,
        imagePngBase64: extracted.imagePngBase64,
        aspectRatio: extracted.aspectRatio,
        color: sigColor,
      });
      await loadSignatures();
      if (page) insertSignatureAnnotation(created);
    } catch (err) {
      safeError('[SignatureAnnotationModal] Photo signature extraction failed:', err);
    } finally {
      setSaving(false);
    }
  };

  const handleAddDateStamp = () => {
    const dateStr = new Date().toLocaleDateString(language === 'de' ? 'de-DE' : 'en-US', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    addAnnotation(createDateStampAnnotation(dateStr, currentIds()));
  };

  const handleAddCustomText = () => {
    const clean = customText.trim();
    if (!clean) return;
    addAnnotation(createTextAnnotation(clean, sigColor, currentIds()));
    setCustomText('');
    setTextModalOpen(false);
  };

  const updateSelected = (updater: (a: PageAnnotation) => PageAnnotation) => {
    if (!selectedId) return;
    pushAnnotations(annotationsRef.current.map((a) => (a.id === selectedId ? updater(a) : a)));
  };

  const handleFinishPageAnnotations = async () => {
    if (!onSaveAnnotations || saving) {
      onClose();
      return;
    }
    setSaving(true);
    try {
      await onSaveAnnotations(annotations);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onShow={handleModalShow}
      onRequestClose={() => {
        if (!saving) onClose();
      }}
    >
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <View style={[styles.container, { backgroundColor: colors.background }]}>
          <View style={[styles.header, { borderBottomColor: colors.borderLight }]}>
            <TouchableOpacity
              disabled={saving}
              onPress={onClose}
              style={styles.headerBtn}
              accessibilityRole="button"
            >
              <Text maxFontSizeMultiplier={1.3} style={[typography.body, { color: colors.primary }]}>
                {t.common.cancel}
              </Text>
            </TouchableOpacity>
            <Text style={[typography.headline, styles.headerTitle, { color: colors.textPrimary }]}>
              {page ? t.annotations.title : t.annotations.manageSignatures}
            </Text>
            <View style={[styles.headerBtn, { alignItems: 'flex-end' }]}>
              {page ? (
                <TouchableOpacity
                  disabled={saving}
                  onPress={() => void handleFinishPageAnnotations()}
                  style={styles.headerSaveBtn}
                  accessibilityRole="button"
                >
                  <Text maxFontSizeMultiplier={1.3} style={[typography.bodyBold, { color: colors.primary }]}>
                    {t.common.save}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>

          <ScrollView contentContainerStyle={{ padding: spacing.base, paddingBottom: 48 }} scrollEnabled={!isDraggingAnnotation}>
            <View style={[styles.disclaimerBanner, { backgroundColor: colors.surfaceSubdued }]}>
              <Icon name="info.circle" size={16} color={colors.textSecondary} />
              <Text style={[typography.caption2, { color: colors.textSecondary, marginLeft: 8, flex: 1 }]}>
                {t.annotations.visualDisclaimer}
              </Text>
            </View>

            {page ? (
              <View style={{ alignItems: 'center', marginVertical: 12 }}>
                <AnnotationCanvas
                  imageUri={pageImageUri}
                  boxSize={previewBoxSize}
                  previewLayout={previewLayout}
                  annotations={annotations}
                  selectedId={selectedId}
                  canUndo={history.past.length > 0}
                  canRedo={history.future.length > 0}
                  onUndo={handleUndo}
                  onRedo={handleRedo}
                  onClearAll={() => {
                    if (annotationsRef.current.length === 0) return;
                    pushAnnotations([]);
                    setSelectedId(null);
                  }}
                  onPreviewLayout={(width, height) => setPreviewLayout({ width, height })}
                  onImageDimensions={(width, height) => {
                    setNaturalSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
                  }}
                  onAnnotationTouchStart={handleAnnotationTouchStart}
                  onAnnotationTouchMove={handleAnnotationTouchMove}
                  onAnnotationTouchEnd={handleAnnotationTouchEnd}
                  onDeleteAnnotation={(id) => {
                    pushAnnotations(annotationsRef.current.filter((a) => a.id !== id));
                    if (selectedId === id) setSelectedId(null);
                  }}
                />

                <AnnotationToolbar
                  selectedAnn={selectedAnn}
                  hasRedaction={annotations.some((a) => a.type === 'redaction')}
                  textModalOpen={textModalOpen}
                  customText={customText}
                  onChangeCustomText={setCustomText}
                  onCancelTextModal={() => setTextModalOpen(false)}
                  onConfirmTextModal={handleAddCustomText}
                  onOpenSignaturePad={() => setDrawingPadOpen(true)}
                  onAddRedaction={() => addAnnotation(createRedactionAnnotation(currentIds()))}
                  onAddPen={() => addAnnotation(createPenAnnotation(sigColor, currentIds()))}
                  onAddHighlighter={() => addAnnotation(createHighlighterAnnotation(currentIds()))}
                  onAddDateStamp={handleAddDateStamp}
                  onOpenTextModal={() => setTextModalOpen(true)}
                  onScaleDown={() => updateSelected((a) => scaleAnnotation(a, 0.88))}
                  onScaleUp={() => updateSelected((a) => scaleAnnotation(a, 1.12))}
                  onRotateLeft={() => updateSelected((a) => rotateAnnotation(a, -15))}
                  onRotateRight={() => updateSelected((a) => rotateAnnotation(a, 15))}
                  onDeleteSelected={() => {
                    if (!selectedAnn) return;
                    pushAnnotations(annotationsRef.current.filter((a) => a.id !== selectedAnn.id));
                    setSelectedId(null);
                  }}
                />
              </View>
            ) : null}

            <SignaturePadPanel
              hasPage={!!page}
              signatures={signatures}
              drawingPadOpen={drawingPadOpen}
              saving={saving}
              sigName={sigName}
              sigColor={sigColor}
              padStrokes={padStrokes}
              padSize={padSize}
              onToggleDrawingPad={() => setDrawingPadOpen((v) => !v)}
              onSelectSignature={insertSignatureAnnotation}
              onDeleteSignature={(id) => {
                void signatureRepository.delete(id).then(loadSignatures);
              }}
              onChangeSigColor={setSigColor}
              onChangeSigName={setSigName}
              onPadLayout={(width, height) => setPadSize({ width, height })}
              onPadTouchStart={handlePadTouchStart}
              onPadTouchMove={handlePadTouchMove}
              onPadTouchEnd={() => setStrokeTick((n) => n + 1)}
              onUndoStroke={() => setPadStrokes((prev) => prev.slice(0, -1))}
              onClearCanvas={() => setPadStrokes([])}
              onSaveDrawnSignature={() => void handleSaveDrawnSignature()}
              onCapturePhotoSignature={() => void handleCapturePhotoSignature()}
            />
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: hairline,
  },
  headerBtn: { width: 84, minHeight: 44, justifyContent: 'center' },
  headerSaveBtn: { minHeight: 44, justifyContent: 'center' },
  headerTitle: { flex: 1, textAlign: 'center' },
  disclaimerBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 9,
    ...corner(radius.sm),
  },
});
