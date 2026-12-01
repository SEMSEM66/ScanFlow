import React from 'react';
import {
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type GestureResponderEvent,
  type ImageLoadEvent,
} from 'react-native';
import { Icon } from '../ui/Icon';
import { capsule, corner, hairline, radius, useTheme } from '../../theme';
import { useTranslation } from '../../i18n';
import type { PageAnnotation, StrokePoint } from '../../types';
import type { PreviewBoxSize } from '../../utils/annotationEditor';

/** Renders vector polylines inside a box using positioned segment views (works in both Expo Go & IPA). */
export const PolylinePreview: React.FC<{
  strokes: StrokePoint[][];
  color: string;
  width: number;
  height: number;
  strokeWidth?: number;
}> = ({ strokes, color, width, height, strokeWidth = 2.4 }) => {
  return (
    <View style={{ width, height, position: 'relative' }} pointerEvents="none">
      {strokes.map((poly, pIdx) =>
        poly.map((pt, i) => {
          if (i === 0) return null;
          const prev = poly[i - 1];
          const x1 = prev.x * width;
          const y1 = prev.y * height;
          const x2 = pt.x * width;
          const y2 = pt.y * height;
          const len = Math.max(2, Math.hypot(x2 - x1, y2 - y1));
          const angleDeg = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
          const cx = (x1 + x2) / 2;
          const cy = (y1 + y2) / 2;
          return (
            <View
              key={`${pIdx}_${i}`}
              style={{
                position: 'absolute',
                left: cx - len / 2,
                top: cy - strokeWidth / 2,
                width: len,
                height: strokeWidth,
                backgroundColor: color,
                ...capsule(strokeWidth),
                transform: [{ rotate: `${angleDeg}deg` }],
              }}
            />
          );
        })
      )}
    </View>
  );
};

interface AnnotationCanvasProps {
  imageUri: string;
  boxSize: PreviewBoxSize;
  previewLayout: { width: number; height: number };
  annotations: PageAnnotation[];
  selectedId: string | null;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onClearAll: () => void;
  onPreviewLayout: (width: number, height: number) => void;
  onImageDimensions: (width: number, height: number) => void;
  onAnnotationTouchStart: (ann: PageAnnotation, evt: GestureResponderEvent) => void;
  onAnnotationTouchMove: (evt: GestureResponderEvent) => void;
  onAnnotationTouchEnd: () => void;
  onDeleteAnnotation?: (id: string) => void;
}

export const AnnotationCanvas: React.FC<AnnotationCanvasProps> = ({
  imageUri,
  boxSize,
  previewLayout,
  annotations,
  selectedId,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onClearAll,
  onPreviewLayout,
  onImageDimensions,
  onAnnotationTouchStart,
  onAnnotationTouchMove,
  onAnnotationTouchEnd,
  onDeleteAnnotation,
}) => {
  const { colors, typography } = useTheme();
  const { t } = useTranslation();

  const handleImageLoad = (e: ImageLoadEvent) => {
    const source = e.nativeEvent?.source;
    if (source && source.width > 0 && source.height > 0) {
      onImageDimensions(source.width, source.height);
    }
  };

  return (
    <View style={styles.wrapper}>
      <View style={styles.undoRedoRow}>
        <TouchableOpacity
          disabled={!canUndo}
          onPress={onUndo}
          style={[styles.undoBtn, { opacity: canUndo ? 1 : 0.3 }]}
          accessibilityRole="button"
          accessibilityLabel={t.annotations.undo}
        >
          <Icon name="arrow.uturn.backward" size={20} color={colors.textPrimary} />
        </TouchableOpacity>
        <TouchableOpacity
          disabled={!canRedo}
          onPress={onRedo}
          style={[styles.undoBtn, { opacity: canRedo ? 1 : 0.3 }]}
          accessibilityRole="button"
          accessibilityLabel={t.annotations.redo}
        >
          <Icon name="arrow.uturn.forward" size={20} color={colors.textPrimary} />
        </TouchableOpacity>
        <View style={{ flex: 1 }} />
        {annotations.length > 0 ? (
          <TouchableOpacity
            onPress={onClearAll}
            style={styles.clearAllBtn}
            accessibilityRole="button"
            accessibilityLabel={t.annotations.clearAll}
          >
            <Icon name="trash" size={16} color={colors.danger} />
            <Text style={[typography.caption1, { color: colors.danger, marginLeft: 4 }]}>
              {t.annotations.clearAll}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <View
        style={[
          styles.pagePreviewBox,
          {
            width: boxSize.width,
            height: boxSize.height,
            borderColor: colors.cardBorder,
            backgroundColor: colors.surface,
          },
        ]}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          if (width > 0 && height > 0) {
            onPreviewLayout(width, height);
          }
        }}
      >
        <Image
          source={{ uri: imageUri }}
          style={StyleSheet.absoluteFill}
          resizeMode="stretch"
          onLoad={handleImageLoad}
        />
        {annotations.map((ann) => {
          const isSel = ann.id === selectedId;
          const isUnselectedRedaction = !isSel && ann.type === 'redaction';
          const pw = previewLayout.width > 0 ? previewLayout.width : boxSize.width;
          const ph = previewLayout.height > 0 ? previewLayout.height : boxSize.height;
          const boxW = ann.width * pw;
          const boxH = ann.height * ph;
          return (
            <View
              key={ann.id}
              onTouchStart={(e) => onAnnotationTouchStart(ann, e)}
              onTouchMove={onAnnotationTouchMove}
              onTouchEnd={onAnnotationTouchEnd}
              style={[
                styles.annotationOverlayBox,
                {
                  left: `${ann.x * 100}%`,
                  top: `${ann.y * 100}%`,
                  width: `${ann.width * 100}%`,
                  height: `${ann.height * 100}%`,
                  borderColor: isSel
                    ? colors.primary
                    : isUnselectedRedaction
                    ? 'rgba(255, 255, 255, 0.35)'
                    : 'transparent',
                  borderWidth: isSel ? 1.5 : isUnselectedRedaction ? hairline : 1.5,
                  borderStyle: isUnselectedRedaction ? 'solid' : 'dashed',
                  backgroundColor:
                    ann.type === 'redaction'
                      ? '#000000'
                      : ann.type === 'highlighter'
                      ? 'rgba(255, 223, 0, 0.36)'
                      : 'transparent',
                  transform: [{ rotate: `${ann.rotation}deg` }],
                },
              ]}
              accessible
              accessibilityRole="button"
              accessibilityState={{ selected: isSel }}
              accessibilityActions={[{ name: 'delete', label: t.annotations.removeSelected }]}
              onAccessibilityAction={(event) => {
                if (event.nativeEvent.actionName === 'delete') {
                  onDeleteAnnotation?.(ann.id);
                }
              }}
              accessibilityLabel={
                ann.type === 'redaction'
                  ? t.annotations.redaction
                  : ann.type === 'highlighter'
                  ? t.annotations.addHighlighter
                  : ann.type === 'pen'
                  ? t.annotations.addPen
                  : ann.type === 'signature'
                  ? t.annotations.defaultSignatureName
                  : ann.type === 'date_stamp'
                  ? ann.text || t.annotations.addDateStamp
                  : ann.text || t.annotations.addText
              }
            >
              {ann.imagePngBase64 ? (
                <Image
                  source={{ uri: `data:image/png;base64,${ann.imagePngBase64}` }}
                  style={{ width: '100%', height: '100%' }}
                  resizeMode="contain"
                />
              ) : ann.strokes && ann.type !== 'highlighter' ? (
                <PolylinePreview
                  strokes={ann.strokes}
                  color={ann.color}
                  width={boxW}
                  height={boxH}
                />
              ) : ann.text ? (
                <View
                  style={[
                    styles.textStampPreview,
                    ann.type === 'date_stamp' && { borderWidth: 1.5, borderColor: ann.color },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={{ color: ann.color, fontWeight: '700', fontSize: 13 }}
                  >
                    {ann.text}
                  </Text>
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    width: '100%',
  },
  undoRedoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    paddingHorizontal: 4,
    marginBottom: 8,
  },
  undoBtn: {
    minWidth: 44,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 6,
  },
  clearAllBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  pagePreviewBox: {
    borderWidth: hairline,
    ...corner(radius.sm),
    overflow: 'hidden',
    position: 'relative',
  },
  annotationOverlayBox: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  textStampPreview: {
    paddingHorizontal: 4,
    paddingVertical: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
