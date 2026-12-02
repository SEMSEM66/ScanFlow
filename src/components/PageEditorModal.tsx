import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { parsePageNumberInput } from '../db/documentOperations';
import { isUnlocked } from '../entitlements';
import { capsule, concentric, hairline, radius, useTheme } from '../theme';
import { Button, Card, Chip, Icon, Thumbnail } from './ui';
import { useNativeMenu } from './useNativeMenu';
import { useTranslation } from '../i18n';
import { DocumentPage, FilterType } from '../types';

const CARD_RADIUS = radius.lg;
/** Card padding = thumbnail inset → the thumbnail corner is concentric with the card corner. */
const CARD_PADDING = 12;

interface PageEditorModalProps {
  visible: boolean;
  modalKey?: number;
  pages: DocumentPage[];
  onClose: () => void;
  onMovePage: (fromIndex: number, toIndex: number) => void;
  onDeletePage: (pageIndex: number) => void;
  onRetakePage: (pageIndex: number) => void;
  onAddPage: () => void;
  /** Duplicates a single page in-place (PROD3-3). */
  onDuplicatePage?: (pageId: string) => void;
  /** Rotates selected pages by +90° (PROD3-3). */
  onBatchRotatePages?: (pageIds: string[]) => void;
  /** Applies a filter to selected pages (PROD3-3). */
  onBatchFilterPages?: (pageIds: string[], filter: FilterType) => void;
  /** Extracts selected page IDs into a new document (M1). */
  onExtractPages?: (pageIds: string[]) => void;
  /** Splits the document starting at 1-based `pageNumber` (>= 2) into a new document (M1). */
  onSplitAtPage?: (pageNumber: number) => void;
  /** iOS: called once the modal is fully dismissed. */
  onDismiss?: () => void;
}

export const PageEditorModal: React.FC<PageEditorModalProps> = ({
  visible,
  modalKey,
  pages,
  onClose,
  onMovePage,
  onDeletePage,
  onRetakePage,
  onAddPage,
  onDuplicatePage,
  onBatchRotatePages,
  onBatchFilterPages,
  onExtractPages,
  onSplitAtPage,
  onDismiss,
}) => {
  const { colors, typography, isDark } = useTheme();
  const { t, formatString } = useTranslation();
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [actionPageIndex, setActionPageIndex] = useState<number | null>(null);
  const [movePageIndex, setMovePageIndex] = useState<number | null>(null);
  const [batchFilterOpen, setBatchFilterOpen] = useState(false);

  const canMergeSplit = isUnlocked('pdf_merge_split');
  const canSelectPages = Boolean((canMergeSplit && onExtractPages) || onBatchRotatePages || onBatchFilterPages);

  const toggleSelectPage = (pageId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(pageId)) next.delete(pageId);
      else next.add(pageId);
      return next;
    });
  };

  const toggleSelectMode = () => {
    setSelectMode((prev) => {
      if (prev) setSelectedIds(new Set());
      return !prev;
    });
  };

  const filterLabel = (f: DocumentPage['filter']) =>
    ({
      original: t.filters.original,
      auto: t.filters.auto,
      magicColor: t.filters.magicColor,
      removeShadows: t.filters.removeShadows,
      lighten: t.filters.lighten,
      grayscale: t.filters.grayscale,
      blackAndWhite: t.filters.blackAndWhite,
    })[f];

  const openMoveToPagePrompt = (fromIndex: number) => {
    Alert.prompt(
      t.filters.moveToPosition,
      formatString(t.filters.moveToPagePlaceholder, { count: pages.length }),
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: t.common.ok,
          onPress: (raw?: string) => {
            const parsed = parsePageNumberInput(raw, pages.length);
            if (parsed === null) {
              Alert.alert(t.common.hint, formatString(t.filters.moveToPageInvalid, { count: pages.length }));
              return;
            }
            if (parsed - 1 !== fromIndex) {
              onMovePage(fromIndex, parsed - 1);
            }
          },
        },
      ],
      'plain-text',
      String(fromIndex + 1),
      'number-pad'
    );
  };

  const actionPage = actionPageIndex !== null ? pages[actionPageIndex] ?? null : null;
  useNativeMenu(
    actionPage !== null,
    actionPage && actionPageIndex !== null
      ? {
          title: `${t.common.page} ${actionPageIndex + 1}`,
          cancel: t.common.cancel,
          isDark,
          onClose: () => setActionPageIndex(null),
          actions: [
            ...(onDuplicatePage
              ? [{ label: t.filters.duplicatePage, run: () => onDuplicatePage(actionPage.id) }]
              : []),
            ...(pages.length > 1
              ? [{ label: t.filters.moveToPosition, run: () => setMovePageIndex(actionPageIndex) }]
              : []),
          ],
        }
      : null
  );

  useNativeMenu(
    movePageIndex !== null && pages.length > 1,
    movePageIndex !== null && pages.length > 1
      ? {
          title: t.filters.moveToPosition,
          cancel: t.common.cancel,
          isDark,
          onClose: () => setMovePageIndex(null),
          actions: [
            ...(movePageIndex > 0
              ? [{ label: t.filters.moveToStart, run: () => onMovePage(movePageIndex, 0) }]
              : []),
            ...(movePageIndex < pages.length - 1
              ? [{ label: formatString(t.filters.moveToEnd, { count: pages.length }), run: () => onMovePage(movePageIndex, pages.length - 1) }]
              : []),
            ...(pages.length > 2
              ? [{ label: t.filters.moveToSpecificPage, run: () => openMoveToPagePrompt(movePageIndex) }]
              : []),
          ],
        }
      : null
  );

  useNativeMenu(
    batchFilterOpen && selectedIds.size > 0 && Boolean(onBatchFilterPages),
    {
      title: formatString(t.filters.batchFilterTitle, { count: selectedIds.size }),
      cancel: t.common.cancel,
      isDark,
      onClose: () => setBatchFilterOpen(false),
      actions: (['original', 'auto', 'magicColor', 'grayscale', 'blackAndWhite'] as FilterType[]).map((f) => ({
        label: filterLabel(f),
        run: () => onBatchFilterPages?.(Array.from(selectedIds), f),
      })),
    }
  );

  return (
    <Modal
      key={modalKey}
      visible={visible}
      presentationStyle="pageSheet"
      allowSwipeDismissal
      animationType="slide"
      onRequestClose={onClose}
      onDismiss={onDismiss}
    >
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
        {/* Top Header */}
        <View style={[styles.header, { borderBottomColor: colors.borderLight }]}>
          {canSelectPages ? (
            <TouchableOpacity
              onPress={toggleSelectMode}
              style={[styles.headerButton, { alignItems: 'flex-start' }]}
              accessibilityRole="button"
            >
              <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={[typography.body, { color: colors.primary }]}>
                {selectMode ? t.common.cancel : t.library.select}
              </Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.headerButton} />
          )}
          <Text numberOfLines={1} style={[typography.headline, styles.headerTitle, { color: colors.textPrimary }]}>
            {selectMode
              ? formatString(t.filters.selectedPagesCount, { count: selectedIds.size })
              : pages.length === 1
                ? t.filters.managePagesOne
                : formatString(t.filters.managePages, { count: pages.length })}
          </Text>
          <TouchableOpacity onPress={onClose} style={styles.headerButton} accessibilityRole="button">
            <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={[typography.bodyBold, { color: colors.primary }]}>{t.common.done}</Text>
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.scrollContent}>
          {pages.map((page, index) => {
            const isSelected = selectedIds.has(page.id);
            return (
              <TouchableOpacity
                key={page.id}
                activeOpacity={selectMode ? 0.75 : 1}
                disabled={!selectMode}
                onPress={() => toggleSelectPage(page.id)}
              >
                <Card
                  radius={CARD_RADIUS}
                  borderColor={selectMode && isSelected ? colors.primary : undefined}
                  contentStyle={styles.pageCard}
                >
                  <Thumbnail
                    uri={page.previewUri}
                    width={65}
                    height={85}
                    radius={concentric(CARD_RADIUS, CARD_PADDING)}
                    style={styles.pageThumb}
                  />

                  <View style={styles.pageInfo}>
                    <View style={styles.pageTitleRow}>
                      <Text style={[typography.headline, { color: colors.textPrimary }]}>
                        {t.common.page} {index + 1}
                      </Text>
                      {selectMode && (
                        <Icon
                          name={isSelected ? 'checkmark.circle.fill' : 'circle'}
                          size={22}
                          color={isSelected ? colors.primary : colors.textMuted}
                        />
                      )}
                    </View>
                    <Text style={[typography.caption1, { color: colors.textSecondary, marginTop: 2 }]}>
                      {formatString(t.filters.pageInfo, { filter: filterLabel(page.filter), rotation: page.rotation })}
                    </Text>

                    {/* Move & Page Actions */}
                    {!selectMode && (
                      <View style={styles.controlsRow}>
                        {/* Move Up */}
                        <TouchableOpacity
                          disabled={index === 0}
                          onPress={() => onMovePage(index, index - 1)}
                          style={[
                            styles.iconBtn,
                            { backgroundColor: colors.surfaceSubdued, opacity: index === 0 ? 0.3 : 1 },
                          ]}
                        >
                          <Icon name="arrow.up" size={18} color={colors.textPrimary} />
                        </TouchableOpacity>

                        {/* Move Down */}
                        <TouchableOpacity
                          disabled={index === pages.length - 1}
                          onPress={() => onMovePage(index, index + 1)}
                          style={[
                            styles.iconBtn,
                            {
                              backgroundColor: colors.surfaceSubdued,
                              opacity: index === pages.length - 1 ? 0.3 : 1,
                            },
                          ]}
                        >
                          <Icon name="arrow.down" size={18} color={colors.textPrimary} />
                        </TouchableOpacity>

                        {/* Retake */}
                        <TouchableOpacity
                          onPress={() => onRetakePage(index)}
                          style={[styles.iconBtn, { backgroundColor: colors.surfaceSubdued }]}
                        >
                          <Icon name="camera.rotate" size={18} color={colors.primary} />
                        </TouchableOpacity>

                        {/* Split at Page N (available on page 2..N) */}
                        {canMergeSplit && onSplitAtPage && index >= 1 && (
                          <TouchableOpacity
                            onPress={() => onSplitAtPage(index + 1)}
                            accessibilityRole="button"
                            accessibilityLabel={formatString(t.filters.splitHere, { page: index + 1 })}
                            style={[styles.iconBtn, { backgroundColor: colors.surfaceSubdued }]}
                          >
                            <Icon name="scissors" size={18} color={colors.primary} />
                          </TouchableOpacity>
                        )}

                        {/* More actions: Duplicate & Move to Position */}
                        {(onDuplicatePage || pages.length > 1) && (
                          <TouchableOpacity
                            onPress={() => setActionPageIndex(index)}
                            accessibilityRole="button"
                            accessibilityLabel={t.filters.pageActions}
                            style={[styles.iconBtn, { backgroundColor: colors.surfaceSubdued }]}
                          >
                            <Icon name="ellipsis.circle" size={18} color={colors.primary} />
                          </TouchableOpacity>
                        )}

                        {/* Delete */}
                        <TouchableOpacity
                          onPress={() => {
                            if (pages.length <= 1) {
                              Alert.alert(t.common.hint, t.filters.minOnePage);
                              return;
                            }
                            onDeletePage(index);
                          }}
                          style={[styles.iconBtn, { backgroundColor: colors.surfaceSubdued }]}
                        >
                          <Icon name="trash" size={18} color={colors.danger} />
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                </Card>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
        <View style={styles.footer}>
          {selectMode ? (
            <View style={styles.batchFooter}>
              {(onBatchRotatePages || onBatchFilterPages) && (
                <View style={styles.batchChipRow}>
                  {onBatchRotatePages && (
                    <Chip
                      icon="rotate.right"
                      label={t.filters.batchRotate90}
                      disabled={selectedIds.size === 0}
                      onPress={() => onBatchRotatePages(Array.from(selectedIds))}
                    />
                  )}
                  {onBatchFilterPages && (
                    <Chip
                      icon="camera.filters"
                      label={t.filters.batchFilter}
                      disabled={selectedIds.size === 0}
                      onPress={() => setBatchFilterOpen(true)}
                    />
                  )}
                </View>
              )}
              {canMergeSplit && onExtractPages ? (
                <Button
                  variant="filled"
                  title={t.filters.extractPages}
                  icon="doc.badge.plus"
                  disabled={selectedIds.size === 0}
                  onPress={() => onExtractPages(Array.from(selectedIds))}
                />
              ) : null}
            </View>
          ) : (
            <Button variant="tinted" title={t.filters.addPage} icon="plus" onPress={onAddPage} />
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: hairline,
  },
  headerButton: {
    minWidth: 84,
    minHeight: 44,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  headerTitle: { flex: 1, textAlign: 'center' },
  footer: { paddingHorizontal: 16, paddingVertical: 8 },
  batchFooter: { gap: 10 },
  batchChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    minHeight: 44,
    alignItems: 'center',
  },
  scrollContent: {
    padding: 16,
    gap: 12,
  },
  pageCard: {
    flexDirection: 'row',
    padding: CARD_PADDING,
    alignItems: 'center',
  },
  pageThumb: {
    marginRight: 16,
  },
  pageInfo: {
    flex: 1,
  },
  pageTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  controlsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },
  iconBtn: {
    width: 44,
    height: 44,
    ...capsule(44),
    alignItems: 'center',
    justifyContent: 'center',
  },
});
