import React from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Icon } from '../ui/Icon';
import { Button } from '../ui/Button';
import { capsule, corner, hairline, radius, useTheme } from '../../theme';
import { useTranslation } from '../../i18n';
import type { PageAnnotation } from '../../types';

interface AnnotationToolbarProps {
  selectedAnn: PageAnnotation | null;
  hasRedaction: boolean;
  textModalOpen: boolean;
  customText: string;
  onChangeCustomText: (text: string) => void;
  onCancelTextModal: () => void;
  onConfirmTextModal: () => void;
  onOpenSignaturePad: () => void;
  onAddRedaction: () => void;
  onAddPen: () => void;
  onAddHighlighter: () => void;
  onAddDateStamp: () => void;
  onOpenTextModal: () => void;
  onScaleDown: () => void;
  onScaleUp: () => void;
  onRotateLeft: () => void;
  onRotateRight: () => void;
  onDeleteSelected: () => void;
}

export const AnnotationToolbar: React.FC<AnnotationToolbarProps> = ({
  selectedAnn,
  hasRedaction,
  textModalOpen,
  customText,
  onChangeCustomText,
  onCancelTextModal,
  onConfirmTextModal,
  onOpenSignaturePad,
  onAddRedaction,
  onAddPen,
  onAddHighlighter,
  onAddDateStamp,
  onOpenTextModal,
  onScaleDown,
  onScaleUp,
  onRotateLeft,
  onRotateRight,
  onDeleteSelected,
}) => {
  const { colors, typography } = useTheme();
  const { t } = useTranslation();

  return (
    <View style={styles.wrapper}>
      <View style={styles.toolStrip}>
        <TouchableOpacity
          onPress={onOpenSignaturePad}
          style={[styles.toolChip, { backgroundColor: colors.primarySubdued }]}
          accessibilityRole="button"
          accessibilityLabel={t.annotations.insertSignature}
        >
          <Icon name="signature" size={16} color={colors.primaryText} />
          <Text style={[typography.caption1, styles.chipLabel, { color: colors.primaryText, fontWeight: '600' }]}>
            {t.annotations.insertSignature}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={onAddRedaction}
          style={[styles.toolChip, { backgroundColor: colors.surfaceSubdued }]}
          accessibilityRole="button"
          accessibilityLabel={t.annotations.addRedaction}
        >
          <Icon name="eye.slash" size={15} color={colors.textPrimary} />
          <Text style={[typography.caption1, styles.chipLabel, { color: colors.textPrimary }]}>
            {t.annotations.addRedaction}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={onAddPen}
          style={[styles.toolChip, { backgroundColor: colors.surfaceSubdued }]}
          accessibilityRole="button"
          accessibilityLabel={t.annotations.addPen}
        >
          <Icon name="pencil" size={15} color={colors.textPrimary} />
          <Text style={[typography.caption1, styles.chipLabel, { color: colors.textPrimary }]}>
            {t.annotations.addPen}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={onAddHighlighter}
          style={[styles.toolChip, { backgroundColor: colors.surfaceSubdued }]}
          accessibilityRole="button"
          accessibilityLabel={t.annotations.addHighlighter}
        >
          <Icon name="highlighter" size={15} color={colors.textPrimary} />
          <Text style={[typography.caption1, styles.chipLabel, { color: colors.textPrimary }]}>
            {t.annotations.addHighlighter}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={onAddDateStamp}
          style={[styles.toolChip, { backgroundColor: colors.surfaceSubdued }]}
          accessibilityRole="button"
          accessibilityLabel={t.annotations.addDateStamp}
        >
          <Icon name="calendar" size={15} color={colors.textPrimary} />
          <Text style={[typography.caption1, styles.chipLabel, { color: colors.textPrimary }]}>
            {t.annotations.addDateStamp}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={onOpenTextModal}
          style={[styles.toolChip, { backgroundColor: colors.surfaceSubdued }]}
          accessibilityRole="button"
          accessibilityLabel={t.annotations.addText}
        >
          <Icon name="textformat" size={15} color={colors.textPrimary} />
          <Text style={[typography.caption1, styles.chipLabel, { color: colors.textPrimary }]}>
            {t.annotations.addText}
          </Text>
        </TouchableOpacity>
      </View>

      {hasRedaction ? (
        <View style={[styles.redactionNotice, { backgroundColor: colors.surfaceSubdued }]}>
          <Icon name="lock.shield" size={15} color={colors.textSecondary} />
          <Text style={[typography.caption2, { color: colors.textSecondary, marginLeft: 6, flex: 1 }]}>
            {t.annotations.redactionNotice}
          </Text>
        </View>
      ) : null}

      {selectedAnn ? (
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder, width: '100%', marginTop: 10 }]}>
          <View style={styles.transformRow}>
            <TouchableOpacity
              onPress={onScaleDown}
              style={[styles.iconPill, { backgroundColor: colors.surfaceSubdued }]}
              accessibilityRole="button"
              accessibilityLabel="-"
            >
              <Icon name="minus.magnifyingglass" size={16} color={colors.textPrimary} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={onScaleUp}
              style={[styles.iconPill, { backgroundColor: colors.surfaceSubdued }]}
              accessibilityRole="button"
              accessibilityLabel="+"
            >
              <Icon name="plus.magnifyingglass" size={16} color={colors.textPrimary} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={onRotateLeft}
              style={[styles.iconPill, { backgroundColor: colors.surfaceSubdued }]}
              accessibilityRole="button"
              accessibilityLabel="Rotate left"
            >
              <Icon name="rotate.left" size={16} color={colors.textPrimary} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={onRotateRight}
              style={[styles.iconPill, { backgroundColor: colors.surfaceSubdued }]}
              accessibilityRole="button"
              accessibilityLabel="Rotate right"
            >
              <Icon name="rotate.right" size={16} color={colors.textPrimary} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={onDeleteSelected}
              style={[styles.iconPill, { backgroundColor: colors.surfaceSubdued }]}
              accessibilityRole="button"
              accessibilityLabel={t.annotations.removeSelected}
            >
              <Icon name="trash" size={16} color={colors.danger} />
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {textModalOpen ? (
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder, width: '100%', marginTop: 10 }]}>
          <Text style={[typography.subhead, { color: colors.textPrimary, fontWeight: '600', marginBottom: 8 }]}>
            {t.annotations.textPromptTitle}
          </Text>
          <TextInput
            value={customText}
            onChangeText={onChangeCustomText}
            placeholder={t.annotations.textPromptPlaceholder}
            placeholderTextColor={colors.textMuted}
            style={[
              typography.body,
              styles.input,
              { color: colors.textPrimary, backgroundColor: colors.surfaceSubdued, borderColor: colors.borderLight },
            ]}
          />
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
            <Button variant="gray" size="medium" title={t.common.cancel} onPress={onCancelTextModal} style={{ flex: 1 }} />
            <Button size="medium" title={t.common.confirm} onPress={onConfirmTextModal} style={{ flex: 1 }} />
          </View>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
    alignItems: 'center',
  },
  toolStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
    justifyContent: 'center',
  },
  toolChip: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 10,
    ...capsule(44),
  },
  chipLabel: {
    marginLeft: 6,
    flexShrink: 1,
  },
  transformRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
  },
  iconPill: {
    width: 44,
    height: 44,
    ...capsule(44),
    alignItems: 'center',
    justifyContent: 'center',
  },
  redactionNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    ...corner(radius.sm),
    marginTop: 10,
    width: '100%',
  },
  card: {
    ...corner(radius.lg),
    borderWidth: hairline,
    padding: 14,
  },
  input: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: hairline,
    ...corner(radius.sm),
  },
});
