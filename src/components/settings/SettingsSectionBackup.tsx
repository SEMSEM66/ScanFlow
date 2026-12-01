import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
} from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { useFocusEffect } from 'expo-router';
import { Icon } from '../ui/Icon';
import { Button } from '../ui/Button';
import { capsule, concentric, corner, hairline, radius, useTheme } from '../../theme';
import { useTranslation } from '../../i18n';
import { authService, type UnlockCapabilities } from '../../services/AuthService';
import { backupService, documentRepository, storageService } from '../../services';
import {
  computeStorageBreakdown,
  daysSinceBackup,
  formatStorageBytes,
  needsBackupReminder,
  type StorageBreakdown,
} from '../../utils/storageBreakdown';
import { safeError, safeWarn } from '../../utils/safeLog';

export interface SettingsSectionBackupProps {
  appLockEnabled: boolean;
  caps: UnlockCapabilities | null;
  verifyOwner: (prompt: string, caps: UnlockCapabilities) => Promise<boolean>;
}

const CARD_RADIUS = radius.lg;
const CARD_PADDING = 14;
const NESTED_RADIUS = concentric(CARD_RADIUS, CARD_PADDING);
const BAR_HEIGHT = 8;

async function sumDirectoryBytes(dir: string): Promise<number> {
  try {
    const dirInfo = await FileSystem.getInfoAsync(dir);
    if (!dirInfo.exists || !dirInfo.isDirectory) return 0;
    const entries = await FileSystem.readDirectoryAsync(dir);
    let total = 0;
    for (const name of entries) {
      const info = await FileSystem.getInfoAsync(`${dir}${name}`);
      if (!info.exists) continue;
      if (info.isDirectory) total += await sumDirectoryBytes(`${dir}${name}/`);
      else total += info.size ?? 0;
    }
    return total;
  } catch {
    return 0;
  }
}

async function sumDocumentPagesBytes(docIds: string[]): Promise<number> {
  let total = 0;
  for (const id of docIds) {
    const data = await documentRepository.getById(id);
    if (!data) continue;
    const sizes = await Promise.all(data.pages.map((p) => storageService.fileSize(p.originalUri)));
    for (const s of sizes) total += s;
  }
  return total;
}

export const SettingsSectionBackup: React.FC<SettingsSectionBackupProps> = ({
  appLockEnabled,
  caps,
  verifyOwner,
}) => {
  const { colors, typography, spacing, isDark } = useTheme();
  const { t, language, formatString } = useTranslation();
  const subduedPrimaryText = isDark ? colors.textPrimary : colors.primary;

  const [docCount, setDocCount] = useState(0);
  const [breakdown, setBreakdown] = useState<StorageBreakdown>(() =>
    computeStorageBreakdown({ originalsBytes: 0, previewsAndCacheBytes: 0, trashBytes: 0 })
  );
  const [lastBackupAt, setLastBackupAt] = useState<number | null>(null);
  const [backupBusy, setBackupBusy] = useState<string | null>(null);

  const loadStorageAndBackup = useCallback(async () => {
    try {
      const [totalBaseBytes, activeDocs, trashedDocs, backupTs, cacheSizes] = await Promise.all([
        storageService.getStorageSize(),
        documentRepository.getAll(),
        documentRepository.getTrashed(),
        backupService.getLastBackupAt(),
        Promise.all([
          sumDirectoryBytes(storageService.exportDir),
          sumDirectoryBytes(storageService.ocrTempDir),
          sumDirectoryBytes(storageService.backupTempDir),
        ]),
      ]);

      const [originalsBytes, trashBytes] = await Promise.all([
        sumDocumentPagesBytes(activeDocs.map((d) => d.id)),
        sumDocumentPagesBytes(trashedDocs.map((d) => d.id)),
      ]);

      const tempCacheBytes = cacheSizes.reduce((acc, s) => acc + s, 0);
      const previewsInBase = Math.max(0, totalBaseBytes - originalsBytes - trashBytes);

      setDocCount(activeDocs.length);
      setLastBackupAt(backupTs);
      setBreakdown(
        computeStorageBreakdown({
          originalsBytes,
          previewsAndCacheBytes: previewsInBase + tempCacheBytes,
          trashBytes,
        })
      );
    } catch (err) {
      safeWarn('[Settings] Storage info not readable:', err);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadStorageAndBackup();
    }, [loadStorageAndBackup])
  );

  const handleClearCache = () => {
    Alert.alert(t.settings.clearCacheTitle, t.settings.clearCacheMessage, [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: t.settings.clearCacheConfirm,
        onPress: async () => {
          // Temporary export files only – scans and previews are kept
          await storageService.clearCaches();
          await loadStorageAndBackup();
          Alert.alert(t.settings.success, t.settings.clearCacheDone);
        },
      },
    ]);
  };

  const handleCreateBackup = async () => {
    if (backupBusy) return;
    if (appLockEnabled) {
      const c = caps ?? (await authService.getCapabilities());
      const verified = await verifyOwner(t.security.promptConfirm, c);
      if (!verified) return;
      await new Promise((r) => setTimeout(r, 300));
    }
    try {
      const estimate = await backupService.estimateBackup();
      if (estimate.documentCount === 0) {
        Alert.alert(t.backup.title, t.common.noItems);
        return;
      }
      if (estimate.exceedsWarning) {
        const proceed = await new Promise<boolean>((resolve) => {
          Alert.alert(
            t.backup.sizeWarningTitle,
            formatString(t.backup.sizeWarningMessage, {
              size: formatStorageBytes(estimate.totalBytes, language),
            }),
            [
              { text: t.common.cancel, style: 'cancel', onPress: () => resolve(false) },
              { text: t.common.confirm, onPress: () => resolve(true) },
            ]
          );
        });
        if (!proceed) return;
      }

      setBackupBusy(t.common.loading);
      const result = await backupService.createBackupZip((current, total) => {
        setBackupBusy(formatString(t.backup.creatingBackup, { current, total }));
      });
      setBackupBusy(null);
      await backupService.shareBackup(result.zipUri);
      setLastBackupAt(await backupService.getLastBackupAt());
    } catch (err) {
      safeError('[Settings] Backup creation failed:', err);
      Alert.alert(t.common.error, t.backup.createFailed);
    } finally {
      setBackupBusy(null);
    }
  };

  const handleRestoreBackup = async () => {
    if (backupBusy) return;
    if (appLockEnabled) {
      const c = caps ?? (await authService.getCapabilities());
      const verified = await verifyOwner(t.security.promptConfirm, c);
      if (!verified) return;
      await new Promise((r) => setTimeout(r, 300));
    }

    let pickedUri: string | null = null;
    try {
      const inspection = await backupService.pickAndInspectBackup();
      pickedUri = inspection.fileUri;

      // Wait briefly for DocumentPicker dismissal animation before presenting native Alert
      await new Promise((r) => setTimeout(r, 300));

      const backupDate = new Intl.DateTimeFormat(language === 'de' ? 'de-DE' : 'en-US', {
        dateStyle: 'medium',
      }).format(new Date(inspection.manifest.exportedAt));

      const confirmed = await new Promise<boolean>((resolve) => {
        Alert.alert(
          t.backup.confirmRestoreTitle,
          formatString(t.backup.confirmRestoreMessage, {
            docs: inspection.documentCount,
            folders: inspection.manifest.folders.length,
            sigs: inspection.manifest.signatures.length,
            date: backupDate,
          }),
          [
            { text: t.common.cancel, style: 'cancel', onPress: () => resolve(false) },
            { text: t.backup.restoreBackup, onPress: () => resolve(true) },
          ]
        );
      });

      if (!confirmed) return;

      setBackupBusy(t.common.loading);
      const summary = await backupService.restoreBackupZip(inspection.fileUri, (current, total) => {
        setBackupBusy(formatString(t.backup.restoringBackup, { current, total }));
      });
      setBackupBusy(null);
      await loadStorageAndBackup();
      Alert.alert(
        t.backup.restoreSuccessTitle,
        formatString(t.backup.restoreSuccessMessage, {
          docs: summary.documentsRestored,
          pages: summary.pagesRestored,
        })
      );
    } catch (err: unknown) {
      setBackupBusy(null);
      const msg = err instanceof Error ? err.message : '';
      if (msg !== 'cancelled') {
        safeError('[Settings] Backup restore failed:', err);
        Alert.alert(t.common.error, pickedUri ? t.backup.restoreFailed : t.backup.inspectFailed);
      }
    } finally {
      setBackupBusy(null);
      if (pickedUri) {
        await backupService.discardPickedBackup(pickedUri);
      }
    }
  };

  const formattedLastBackup = lastBackupAt
    ? new Intl.DateTimeFormat(language === 'de' ? 'de-DE' : 'en-US', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(lastBackupAt))
    : t.backup.lastBackupNever;

  const showReminder = needsBackupReminder(lastBackupAt, docCount);
  const elapsedDays = daysSinceBackup(lastBackupAt);

  return (
    <>
      {/* Storage Info & Breakdown */}
      <Text style={[typography.subhead, styles.sectionHeader, { color: colors.textSecondary, marginTop: spacing.lg }]}>
        {t.settings.storage}
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <View style={styles.infoRow}>
          <Text style={[typography.body, { color: colors.textPrimary }]}>{t.settings.storedDocuments}</Text>
          <Text style={[typography.bodyBold, { color: colors.textSecondary }]}>{docCount}</Text>
        </View>
        <View style={[styles.infoRow, styles.rowDivided, { borderTopColor: colors.borderLight }]}>
          <Text style={[typography.body, { color: colors.textPrimary }]}>{t.settings.storageUsed}</Text>
          <Text style={[typography.bodyBold, { color: colors.textSecondary }]}>
            {formatStorageBytes(breakdown.totalBytes, language)}
          </Text>
        </View>

        {breakdown.totalBytes > 0 ? (
          <View style={[styles.breakdownBox, { borderTopColor: colors.borderLight }]}>
            <View style={[styles.barTrack, { backgroundColor: colors.surfaceSubdued }]}>
              {breakdown.originalsBytes > 0 ? (
                <View style={{ flex: breakdown.originalsBytes, backgroundColor: colors.primary }} />
              ) : null}
              {breakdown.previewsAndCacheBytes > 0 ? (
                <View style={{ flex: breakdown.previewsAndCacheBytes, backgroundColor: colors.warning }} />
              ) : null}
              {breakdown.trashBytes > 0 ? (
                <View style={{ flex: breakdown.trashBytes, backgroundColor: colors.danger }} />
              ) : null}
            </View>
            <View style={styles.legendList}>
              <View style={styles.legendRow}>
                <View style={styles.legendLeft}>
                  <View style={[styles.dot, { backgroundColor: colors.primary }]} />
                  <Text style={[typography.caption1, { color: colors.textSecondary }]}>
                    {t.settings.storageOriginals}
                  </Text>
                </View>
                <Text style={[typography.caption1, { color: colors.textPrimary, fontWeight: '600' }]}>
                  {formatStorageBytes(breakdown.originalsBytes, language)}
                </Text>
              </View>
              <View style={styles.legendRow}>
                <View style={styles.legendLeft}>
                  <View style={[styles.dot, { backgroundColor: colors.warning }]} />
                  <Text style={[typography.caption1, { color: colors.textSecondary }]}>
                    {t.settings.storagePreviewsCache}
                  </Text>
                </View>
                <Text style={[typography.caption1, { color: colors.textPrimary, fontWeight: '600' }]}>
                  {formatStorageBytes(breakdown.previewsAndCacheBytes, language)}
                </Text>
              </View>
              <View style={styles.legendRow}>
                <View style={styles.legendLeft}>
                  <View style={[styles.dot, { backgroundColor: colors.danger }]} />
                  <Text style={[typography.caption1, { color: colors.textSecondary }]}>
                    {t.settings.storageTrash}
                  </Text>
                </View>
                <Text style={[typography.caption1, { color: colors.textPrimary, fontWeight: '600' }]}>
                  {formatStorageBytes(breakdown.trashBytes, language)}
                </Text>
              </View>
            </View>
          </View>
        ) : null}

        <TouchableOpacity
          onPress={handleClearCache}
          accessibilityRole="button"
          style={[styles.clearCacheBtn, styles.rowDivided, { borderTopColor: colors.borderLight }]}
        >
          <Text style={[typography.bodyMedium, { color: colors.primary }]}>{t.settings.clearCache}</Text>
        </TouchableOpacity>
      </View>

      {/* Backup & Transfer */}
      <Text style={[typography.subhead, styles.sectionHeader, { color: colors.textSecondary, marginTop: spacing.lg }]}>
        {t.backup.title}
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <View style={styles.headerRow}>
          <View style={[styles.iconBox, { backgroundColor: colors.primarySubdued }]}>
            <Icon name="archivebox" size={20} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[typography.bodyBold, { color: colors.textPrimary }]}>
              {t.backup.sectionHeader}
            </Text>
            <Text style={[typography.caption1, { color: colors.textSecondary, marginTop: 2 }]}>
              {t.backup.description}
            </Text>
          </View>
        </View>

        <View style={[styles.lastBackupRow, { backgroundColor: colors.surfaceSubdued }]}>
          <Text style={[typography.caption1, { color: colors.textSecondary }]}>
            {t.backup.lastBackupLabel}
          </Text>
          <Text
            style={[
              typography.caption1,
              { color: lastBackupAt ? colors.textPrimary : colors.textMuted, fontWeight: '600' },
            ]}
          >
            {formattedLastBackup}
          </Text>
        </View>

        {showReminder ? (
          <View style={[styles.reminderBanner, { backgroundColor: colors.primarySubdued, borderColor: colors.primaryBorder }]}>
            <Icon name="exclamationmark.circle" size={16} color={subduedPrimaryText} style={{ marginRight: 8 }} />
            <Text style={[typography.caption2, { color: subduedPrimaryText, flex: 1, fontWeight: '600' }]}>
              {elapsedDays === null
                ? formatString(t.backup.reminderNever, { count: docCount })
                : formatString(t.backup.reminderStale, { days: elapsedDays })}
            </Text>
          </View>
        ) : null}

        {backupBusy ? (
          <View style={[styles.busyBox, { backgroundColor: colors.primarySubdued, marginTop: 14 }]}>
            <ActivityIndicator size="small" color={subduedPrimaryText} />
            <Text style={[typography.footnote, { color: subduedPrimaryText, fontWeight: '600', marginLeft: 8 }]}>
              {backupBusy}
            </Text>
          </View>
        ) : (
          <View style={styles.buttonRow}>
            <Button
              title={t.backup.createBackup}
              size="medium"
              onPress={() => void handleCreateBackup()}
            />
            <Button
              variant="tinted"
              title={t.backup.restoreBackup}
              size="medium"
              onPress={() => void handleRestoreBackup()}
            />
          </View>
        )}
      </View>
    </>
  );
};

const styles = StyleSheet.create({
  sectionHeader: {
    marginBottom: 8,
    paddingLeft: 4,
    fontWeight: '500',
  },
  card: {
    ...corner(CARD_RADIUS),
    borderWidth: hairline,
    padding: CARD_PADDING,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconBox: {
    width: 36,
    height: 36,
    ...corner(NESTED_RADIUS),
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  rowDivided: {
    borderTopWidth: hairline,
    marginTop: 10,
    paddingTop: 10,
  },
  breakdownBox: {
    borderTopWidth: hairline,
    marginTop: 10,
    paddingTop: 12,
  },
  barTrack: {
    height: BAR_HEIGHT,
    ...capsule(BAR_HEIGHT),
    flexDirection: 'row',
    overflow: 'hidden',
  },
  legendList: {
    marginTop: 10,
    gap: 6,
  },
  legendRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  legendLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dot: {
    width: 8,
    height: 8,
    ...capsule(8),
  },
  clearCacheBtn: {
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  lastBackupRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 12,
    ...corner(radius.sm),
  },
  reminderBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 8,
    borderWidth: hairline,
    ...corner(radius.sm),
  },
  busyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
    ...corner(radius.sm),
  },
  buttonRow: {
    flexDirection: 'column',
    gap: 10,
    marginTop: 14,
  },
});
