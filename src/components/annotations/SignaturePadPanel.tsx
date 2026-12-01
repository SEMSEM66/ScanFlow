import React from 'react';
import {
  ActivityIndicator,
  Image,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  type GestureResponderEvent,
} from 'react-native';
import { Icon } from '../ui/Icon';
import { Button } from '../ui/Button';
import { capsule, concentric, corner, hairline, radius, useTheme } from '../../theme';
import { useTranslation } from '../../i18n';
import type { SavedSignature, StrokePoint } from '../../types';
import { PolylinePreview } from './AnnotationCanvas';

export const INK_COLORS = ['#0B2E6B', '#111111', '#D91E2A', '#0D7A3E'] as const;

interface SignaturePadPanelProps {
  hasPage: boolean;
  signatures: SavedSignature[];
  drawingPadOpen: boolean;
  saving: boolean;
  sigName: string;
  sigColor: string;
  padStrokes: StrokePoint[][];
  padSize: { width: number; height: number };
  onToggleDrawingPad: () => void;
  onSelectSignature: (sig: SavedSignature) => void;
  onDeleteSignature: (id: string) => void;
  onChangeSigColor: (hex: string) => void;
  onChangeSigName: (name: string) => void;
  onPadLayout: (width: number, height: number) => void;
  onPadTouchStart: (evt: GestureResponderEvent) => void;
  onPadTouchMove: (evt: GestureResponderEvent) => void;
  onPadTouchEnd: () => void;
  onUndoStroke: () => void;
  onClearCanvas: () => void;
  onSaveDrawnSignature: () => void;
  onCapturePhotoSignature: () => void;
}

export const SignaturePadPanel: React.FC<SignaturePadPanelProps> = ({
  hasPage,
  signatures,
  drawingPadOpen,
  saving,
  sigName,
  sigColor,
  padStrokes,
  padSize,
  onToggleDrawingPad,
  onSelectSignature,
  onDeleteSignature,
  onChangeSigColor,
  onChangeSigName,
  onPadLayout,
  onPadTouchStart,
  onPadTouchMove,
  onPadTouchEnd,
  onUndoStroke,
  onClearCanvas,
  onSaveDrawnSignature,
  onCapturePhotoSignature,
}) => {
  const { colors, typography, spacing } = useTheme();
  const { t } = useTranslation();

  return (
    <>
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <View style={styles.sectionRow}>
          <Text style={[typography.headline, { color: colors.textPrimary, flex: 1 }]}>
            {t.annotations.manageSignatures}
          </Text>
          <TouchableOpacity
            onPress={onToggleDrawingPad}
            style={styles.newSigBtn}
            accessibilityRole="button"
            accessibilityLabel={t.annotations.newSignature}
          >
            <Text style={[typography.subhead, { color: colors.primary, fontWeight: '600' }]}>
              + {t.annotations.newSignature}
            </Text>
          </TouchableOpacity>
        </View>

        {signatures.length === 0 ? (
          <Text style={[typography.footnote, { color: colors.textSecondary, marginTop: 8 }]}>
            {t.annotations.noSignaturesYet}
          </Text>
        ) : (
          signatures.map((sig) => (
            <View key={sig.id} style={[styles.sigRow, { borderTopColor: colors.borderLight }]}>
              <TouchableOpacity
                activeOpacity={0.75}
                disabled={!hasPage}
                onPress={() => onSelectSignature(sig)}
                style={styles.sigSelectBtn}
              >
                <View style={[styles.sigThumb, { backgroundColor: colors.surfaceSubdued }]}>
                  {sig.imagePngBase64 ? (
                    <Image
                      source={{ uri: `data:image/png;base64,${sig.imagePngBase64}` }}
                      style={{ width: 96, height: 40 }}
                      resizeMode="contain"
                    />
                  ) : (
                    <PolylinePreview strokes={sig.strokes} color={sig.color} width={96} height={40} />
                  )}
                </View>
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text style={[typography.bodyBold, { color: colors.textPrimary }]}>{sig.name}</Text>
                  {hasPage ? (
                    <Text style={[typography.caption2, { color: colors.primary, marginTop: 2 }]}>
                      {t.annotations.insertSignature}
                    </Text>
                  ) : null}
                </View>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => onDeleteSignature(sig.id)}
                style={styles.deleteSigBtn}
                accessibilityRole="button"
                accessibilityLabel={t.annotations.deleteSignature}
              >
                <Icon name="trash" size={18} color={colors.danger} />
              </TouchableOpacity>
            </View>
          ))
        )}
      </View>

      {drawingPadOpen ? (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.cardBorder, marginTop: spacing.base },
          ]}
        >
          <Text style={[typography.subhead, { color: colors.textPrimary, fontWeight: '600', marginBottom: 8 }]}>
            {t.annotations.drawInstruction}
          </Text>

          <View style={styles.colorRow}>
            <Text style={[typography.caption1, { color: colors.textSecondary, marginRight: 4 }]}>
              {t.annotations.colorLabel}:
            </Text>
            {INK_COLORS.map((hex) => (
              <TouchableOpacity
                key={hex}
                onPress={() => onChangeSigColor(hex)}
                style={styles.colorDotHitTarget}
                accessibilityRole="radio"
                accessibilityState={{ selected: sigColor === hex }}
                accessibilityLabel={hex}
              >
                <View
                  style={[
                    styles.colorDot,
                    {
                      backgroundColor: hex,
                      borderColor: sigColor === hex ? colors.primary : 'transparent',
                    },
                  ]}
                />
              </TouchableOpacity>
            ))}
          </View>

          <View
            onTouchStart={onPadTouchStart}
            onTouchMove={onPadTouchMove}
            onTouchEnd={onPadTouchEnd}
            onLayout={(e) => {
              const { width, height } = e.nativeEvent.layout;
              if (width > 0 && height > 0) {
                onPadLayout(width, height);
              }
            }}
            style={[styles.padBox, { backgroundColor: '#FFFFFF', borderColor: colors.borderLight }]}
          >
            <PolylinePreview
              strokes={padStrokes}
              color={sigColor}
              width={padSize.width}
              height={padSize.height}
              strokeWidth={3}
            />
            <View style={styles.baseline} pointerEvents="none" />
          </View>

          <View style={styles.padActionsRow}>
            <TouchableOpacity
              onPress={onUndoStroke}
              disabled={padStrokes.length === 0}
              style={[styles.smallBtn, { backgroundColor: colors.surfaceSubdued }]}
            >
              <Text style={[typography.caption1, { color: colors.textPrimary }]}>
                {t.annotations.undoStroke}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={onClearCanvas}
              disabled={padStrokes.length === 0}
              style={[styles.smallBtn, { backgroundColor: colors.surfaceSubdued }]}
            >
              <Text style={[typography.caption1, { color: colors.textPrimary }]}>
                {t.annotations.clearCanvas}
              </Text>
            </TouchableOpacity>
          </View>

          <TextInput
            value={sigName}
            onChangeText={onChangeSigName}
            placeholder={t.annotations.signatureNamePlaceholder}
            placeholderTextColor={colors.textMuted}
            style={[
              typography.body,
              styles.input,
              {
                color: colors.textPrimary,
                backgroundColor: colors.surfaceSubdued,
                borderColor: colors.borderLight,
                marginTop: 10,
              },
            ]}
          />

          <Button
            icon="checkmark"
            title={t.annotations.saveSignature}
            disabled={padStrokes.length === 0 || saving}
            onPress={onSaveDrawnSignature}
            style={{ marginTop: 10 }}
          />

          <Button
            variant="tinted"
            size="medium"
            icon="camera.viewfinder"
            title={t.annotations.fromPhoto}
            disabled={saving}
            onPress={onCapturePhotoSignature}
            style={{ marginTop: 8 }}
          />

          {saving ? (
            <ActivityIndicator size="small" color={colors.primary} style={{ marginTop: 8 }} />
          ) : null}
        </View>
      ) : null}
    </>
  );
};

const CARD_RADIUS = radius.lg;
const CARD_PADDING = 14;
const INNER_RADIUS = concentric(CARD_RADIUS, CARD_PADDING);

const styles = StyleSheet.create({
  card: {
    ...corner(CARD_RADIUS),
    borderWidth: hairline,
    padding: CARD_PADDING,
  },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  newSigBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  sigRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    marginTop: 8,
    borderTopWidth: hairline,
  },
  sigSelectBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
  },
  sigThumb: {
    width: 104,
    height: 46,
    ...corner(radius.xs),
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteSigBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 8,
  },
  colorDotHitTarget: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorDot: {
    width: 26,
    height: 26,
    ...capsule(26),
    borderWidth: 2,
  },
  padBox: {
    width: '100%',
    height: 150,
    borderWidth: hairline,
    ...corner(INNER_RADIUS),
    overflow: 'hidden',
    position: 'relative',
  },
  baseline: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: 34,
    height: 1,
    backgroundColor: '#D5D5DC',
  },
  padActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 10,
  },
  smallBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    ...corner(radius.xs),
  },
  input: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: hairline,
    ...corner(radius.sm),
  },
});
