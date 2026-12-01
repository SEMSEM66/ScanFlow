import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  Switch,
  TextInput,
  TouchableOpacity,
} from 'react-native';
import { Icon } from './ui/Icon';
import { SegmentedControl } from './ui/NativeSegmentedControl';
import { capsule, corner, hairline, radius, useTheme } from '../theme';
import { useTranslation } from '../i18n';
import { ExportDpi, ExportFormat, ExportQuality } from '../types';
import { sanitizeFileName, validatePdfPassword } from '../db/documentOperations';
import { isUnlocked } from '../entitlements';
import { exportService } from '../services/ExportService';
import { authService } from '../services/AuthService';
import { ocrService } from '../services/OcrService';
import { reviewService } from '../services/ReviewService';
import { EXPORT_DPI_PRESETS } from '../imaging/pageFormat';
import { parsePageRange, type MailSizePreset, type PdfPageNumberOptions } from '../imaging/pdf';
import { Button, Chip } from './ui';

const FORMAT_OPTIONS: ExportFormat[] = ['pdf', 'docx', 'jpg'];
const MAIL_PRESET_OPTIONS: MailSizePreset[] = ['none', '2mb', '5mb', '10mb'];
type PageScope = 'all' | 'current' | 'range';

interface ExportModalProps {
  documentTitle: string;
  pageCount: number;
  currentPageIndex?: number;
  pageFilters?: (string | undefined)[];
  onShare: (
    format: ExportFormat,
    quality: ExportQuality,
    dpi: ExportDpi,
    watermark?: string,
    password?: string,
    fileName?: string,
    pageIndices?: number[],
    mailPreset?: MailSizePreset,
    pageNumbers?: PdfPageNumberOptions
  ) => Promise<void>;
  /** True while the file is created and handed to the share sheet – the sheet cannot be closed then. */
  isGenerating?: boolean;
  /** Export progress (pages rendered). */
  progress?: { current: number; total: number } | null;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  documentTitle,
  pageCount,
  currentPageIndex = 0,
  pageFilters,
  onShare,
  isGenerating = false,
  progress = null,
}) => {
  const { colors, typography, spacing, isDark } = useTheme();
  const { t, formatString, language } = useTranslation();

  const [fileName, setFileName] = useState(documentTitle);
  const [format, setFormat] = useState<ExportFormat>('pdf');
  const [scope, setScope] = useState<PageScope>('all');
  const [rangeText, setRangeText] = useState('');
  const [mailPreset, setMailPreset] = useState<MailSizePreset>('none');
  const [quality, setQuality] = useState<ExportQuality>('medium');
  const [dpi, setDpi] = useState<ExportDpi>(200);
  const [includeWatermark, setIncludeWatermark] = useState(false);
  const [watermarkPresetIndex, setWatermarkPresetIndex] = useState(0);
  const [customWatermark, setCustomWatermark] = useState('');
  const [includePageNumbers, setIncludePageNumbers] = useState(false);
  const [pageNumberFormat, setPageNumberFormat] = useState<'short' | 'full'>('short');
  const [includePassword, setIncludePassword] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const canEncryptPdf = exportService.canEncryptPdf;
  const availableFormats: ExportFormat[] = isUnlocked('word_export') ? FORMAT_OPTIONS : ['pdf', 'jpg'];

  // Defaults from settings when the sheet opens.
  useEffect(() => {
    authService.getDefaultQuality().then(setQuality);
    authService.getDefaultDpi().then(setDpi);
  }, []);

  const parsedRange = parsePageRange(rangeText, pageCount);
  const rangeInvalid = scope === 'range' && (!parsedRange || parsedRange.length === 0);

  const targetIndices = React.useMemo(() => {
    if (scope === 'current') return [Math.max(0, Math.min(pageCount - 1, currentPageIndex))];
    if (scope === 'range') return parsedRange ?? [];
    return Array.from({ length: pageCount }, (_, i) => i);
  }, [scope, currentPageIndex, pageCount, parsedRange]);

  const effectivePageCount = Math.max(1, targetIndices.length);

  const filteredPageFilters = React.useMemo(() => {
    if (!pageFilters || pageFilters.length === 0) return undefined;
    return targetIndices.map((idx) => pageFilters[idx]);
  }, [pageFilters, targetIndices]);

  const estimatedSize = exportService.formatBytes(
    exportService.estimateBytes(
      effectivePageCount,
      format,
      dpi,
      quality,
      format === 'pdf' ? mailPreset : 'none',
      filteredPageFilters
    ),
    language
  );

  const passwordValidation = validatePdfPassword(password, confirmPassword);
  const passwordActive = format === 'pdf' && includePassword && canEncryptPdf;
  const passwordInvalid = passwordActive && !passwordValidation.valid;
  const canShare = !passwordInvalid && !rangeInvalid;

  const watermarkPresets = [
    t.export.watermarkPresetConfidential,
    t.export.watermarkPresetCopy,
    t.export.watermarkPresetDraft,
    t.export.watermarkPresetPaid,
  ];
  const activeWatermarkText =
    customWatermark.trim().length > 0
      ? customWatermark.trim()
      : (watermarkPresets[watermarkPresetIndex] ?? t.export.watermarkText);

  const handleSharePress = async () => {
    if (!canShare) return;
    const watermarkText = format === 'pdf' && includeWatermark ? activeWatermarkText : undefined;
    const pageNumbersOpt: PdfPageNumberOptions | undefined =
      format === 'pdf' && includePageNumbers
        ? {
            format: pageNumberFormat,
            labelPage: t.export.pageNumberLabelPage,
            labelOf: t.export.pageNumberLabelOf,
          }
        : undefined;
    const pdfPassword = passwordActive ? password : undefined;
    const sanitizedTitle = sanitizeFileName(fileName.trim() || documentTitle);
    await onShare(
      format,
      quality,
      dpi,
      watermarkText,
      pdfPassword,
      sanitizedTitle,
      targetIndices,
      format === 'pdf' ? mailPreset : 'none',
      pageNumbersOpt
    );
    void reviewService.recordSuccessfulExport();
  };

  const scopeValues = [
    formatString(t.export.scopeAll, { count: pageCount }),
    formatString(t.export.scopeCurrent, { page: currentPageIndex + 1 }),
    t.export.scopeRange,
  ];

  return (
    <View style={[styles.content, { paddingHorizontal: spacing.base }]}>
      {/* Editable Filename */}
      <Text style={[typography.subhead, styles.sectionHeader, { color: colors.textSecondary }]}>
        {t.export.filename}
      </Text>
      <View
        style={[
          styles.textInputRow,
          { backgroundColor: colors.surfaceSubdued, borderColor: colors.borderLight },
        ]}
      >
        <TextInput
          value={fileName}
          onChangeText={setFileName}
          placeholder={t.export.filenamePlaceholder}
          placeholderTextColor={colors.textMuted}
          autoCapitalize="sentences"
          autoCorrect={false}
          editable={!isGenerating}
          style={[typography.body, styles.textInput, { color: colors.textPrimary }]}
        />
      </View>

      {/* Section: Format */}
      <Text
        style={[
          typography.subhead,
          styles.sectionHeader,
          { color: colors.textSecondary, marginTop: spacing.md },
        ]}
      >
        {t.export.format}
      </Text>

      <SegmentedControl
        values={availableFormats.map((f) =>
          f === 'pdf' ? t.export.pdf : f === 'docx' ? t.export.docx : t.export.jpg
        )}
        selectedIndex={Math.max(0, availableFormats.indexOf(format))}
        appearance={isDark ? 'dark' : 'light'}
        enabled={!isGenerating}
        style={styles.segment}
        onChange={(event) => {
          const next = availableFormats[event.nativeEvent.selectedSegmentIndex];
          if (next) setFormat(next);
        }}
      />

      {/* Section: Page Scope (when more than 1 page) */}
      {pageCount > 1 && (
        <>
          <Text
            style={[
              typography.subhead,
              styles.sectionHeader,
              { color: colors.textSecondary, marginTop: spacing.md },
            ]}
          >
            {t.export.pageScope}
          </Text>
          <SegmentedControl
            values={scopeValues}
            selectedIndex={scope === 'all' ? 0 : scope === 'current' ? 1 : 2}
            appearance={isDark ? 'dark' : 'light'}
            enabled={!isGenerating}
            style={styles.segment}
            onChange={(event) => {
              const idx = event.nativeEvent.selectedSegmentIndex;
              setScope(idx === 0 ? 'all' : idx === 1 ? 'current' : 'range');
            }}
          />
          {scope === 'range' && (
            <View style={{ marginTop: 8 }}>
              <View
                style={[
                  styles.textInputRow,
                  { backgroundColor: colors.surfaceSubdued, borderColor: rangeInvalid ? colors.danger : colors.borderLight },
                ]}
              >
                <TextInput
                  value={rangeText}
                  onChangeText={setRangeText}
                  placeholder={t.export.rangePlaceholder}
                  placeholderTextColor={colors.textMuted}
                  keyboardType="numbers-and-punctuation"
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!isGenerating}
                  style={[typography.body, styles.textInput, { color: colors.textPrimary }]}
                />
              </View>
              {rangeInvalid && rangeText.trim().length > 0 && (
                <Text style={[typography.caption1, { color: colors.danger, marginTop: 4 }]}>
                  {t.export.invalidRange}
                </Text>
              )}
            </View>
          )}
        </>
      )}

      {format === 'jpg' && (
        <Text style={[typography.footnote, { color: colors.textSecondary, marginTop: 6 }]}>
          {effectivePageCount > 1 ? t.export.jpgMultiPageZip : t.export.jpgCurrentPage}
        </Text>
      )}

      {format === 'docx' && (
        <View style={{ marginTop: 8 }}>
          <Text style={[typography.footnote, { color: colors.textSecondary }]}>
            {t.export.docxHint}
          </Text>
          {!ocrService.available && (
            <Text style={[typography.footnote, { color: colors.textSecondary, marginTop: 4 }]}>
              {t.export.docxExpoGoHint}
            </Text>
          )}
        </View>
      )}

      {/* Section: Mail-Size Preset Chips (PDF only) */}
      {format === 'pdf' && (
        <>
          <Text
            style={[
              typography.subhead,
              styles.sectionHeader,
              { color: colors.textSecondary, marginTop: spacing.md },
            ]}
          >
            {t.export.mailPreset}
          </Text>
          <View style={styles.mailPresetChips} accessibilityRole="radiogroup">
            {MAIL_PRESET_OPTIONS.map((preset) => {
              const label =
                preset === 'none'
                  ? t.export.noLimit
                  : preset === '2mb'
                  ? t.export.limit2Mb
                  : preset === '5mb'
                  ? t.export.limit5Mb
                  : t.export.limit10Mb;
              const selected = mailPreset === preset;
              return (
                <Chip
                  key={preset}
                  label={label}
                  selected={selected}
                  disabled={isGenerating}
                  onPress={() => setMailPreset(preset)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected, disabled: isGenerating }}
                  style={styles.mailPresetChip}
                />
              );
            })}
          </View>
          {mailPreset !== 'none' && (
            <Text style={[typography.caption1, { color: colors.textSecondary, marginTop: 6 }]}>
              {t.export.mailPresetHint}
            </Text>
          )}
        </>
      )}

      {format !== 'docx' && mailPreset === 'none' && (
        <>
          {/* Section: Auflösung */}
          <Text
            style={[
              typography.subhead,
              styles.sectionHeader,
              { color: colors.textSecondary, marginTop: spacing.md },
            ]}
          >
            {t.export.resolution}
          </Text>
          <SegmentedControl
            values={EXPORT_DPI_PRESETS.map((d) => formatString(t.export.dpi, { dpi: d }))}
            selectedIndex={EXPORT_DPI_PRESETS.indexOf(dpi)}
            appearance={isDark ? 'dark' : 'light'}
            enabled={!isGenerating}
            style={styles.segment}
            onChange={(event) => {
              const value = EXPORT_DPI_PRESETS[event.nativeEvent.selectedSegmentIndex];
              if (value) setDpi(value);
            }}
          />

          {/* Section: Qualität */}
          <Text
            style={[
              typography.subhead,
              styles.sectionHeader,
              { color: colors.textSecondary, marginTop: spacing.md },
            ]}
          >
            {t.export.quality}
          </Text>

          <SegmentedControl
            values={[t.export.low, t.export.medium, t.export.high]}
            selectedIndex={(['low', 'medium', 'high'] as ExportQuality[]).indexOf(quality)}
            appearance={isDark ? 'dark' : 'light'}
            enabled={!isGenerating}
            style={styles.segment}
            onChange={(event) => {
              const value = (['low', 'medium', 'high'] as ExportQuality[])[
                event.nativeEvent.selectedSegmentIndex
              ];
              if (value) setQuality(value);
            }}
          />
        </>
      )}

      {/* Security Feature: Watermark Toggle + Presets + Custom Input (PDF only) */}
      {format === 'pdf' && (
        <View style={[styles.watermarkSection, { borderColor: colors.borderLight }]}>
          <View style={styles.watermarkToggleRow}>
            <View style={styles.watermarkTextWrap}>
              <Icon name="shield" size={18} color={colors.primary} style={{ marginRight: 8 }} />
              <Text style={[typography.body, { color: colors.textPrimary, flexShrink: 1 }]}>
                {t.export.watermark}
              </Text>
            </View>
            <Switch
              value={includeWatermark}
              onValueChange={setIncludeWatermark}
              disabled={isGenerating}
              trackColor={{ false: colors.border, true: colors.primary }}
            />
          </View>

          {includeWatermark && (
            <View style={styles.watermarkOptions}>
              <View style={styles.mailPresetChips} accessibilityRole="radiogroup">
                {watermarkPresets.map((preset, idx) => {
                  const selected = customWatermark.trim().length === 0 && watermarkPresetIndex === idx;
                  return (
                    <Chip
                      key={preset}
                      label={preset}
                      selected={selected}
                      disabled={isGenerating}
                      onPress={() => {
                        setWatermarkPresetIndex(idx);
                        setCustomWatermark('');
                      }}
                      accessibilityRole="radio"
                      accessibilityState={{ selected, disabled: isGenerating }}
                      style={styles.mailPresetChip}
                    />
                  );
                })}
              </View>
              <View
                style={[
                  styles.textInputRow,
                  { backgroundColor: colors.surfaceSubdued, borderColor: colors.borderLight },
                ]}
              >
                <TextInput
                  value={customWatermark}
                  onChangeText={setCustomWatermark}
                  placeholder={t.export.watermarkCustomPlaceholder}
                  placeholderTextColor={colors.textMuted}
                  maxLength={32}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  editable={!isGenerating}
                  style={[typography.body, styles.textInput, { color: colors.textPrimary }]}
                />
              </View>
            </View>
          )}
        </View>
      )}

      {/* Feature: Corner Page Numbers Toggle (PDF only) */}
      {format === 'pdf' && (
        <View style={[styles.watermarkSection, { borderColor: colors.borderLight }]}>
          <View style={styles.watermarkToggleRow}>
            <View style={styles.watermarkTextWrap}>
              <Icon name="number" size={18} color={colors.primary} style={{ marginRight: 8 }} />
              <Text style={[typography.body, { color: colors.textPrimary, flexShrink: 1 }]}>
                {t.export.pageNumbers}
              </Text>
            </View>
            <Switch
              value={includePageNumbers}
              onValueChange={setIncludePageNumbers}
              disabled={isGenerating}
              trackColor={{ false: colors.border, true: colors.primary }}
            />
          </View>

          {includePageNumbers && (
            <View style={[styles.mailPresetChips, { marginTop: 10 }]} accessibilityRole="radiogroup">
              {(['short', 'full'] as const).map((fmt) => {
                const label = fmt === 'short' ? t.export.pageNumberShort : t.export.pageNumberFull;
                const selected = pageNumberFormat === fmt;
                return (
                  <Chip
                    key={fmt}
                    label={label}
                    selected={selected}
                    disabled={isGenerating}
                    onPress={() => setPageNumberFormat(fmt)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected, disabled: isGenerating }}
                    style={styles.mailPresetChip}
                  />
                );
              })}
            </View>
          )}
        </View>
      )}

      {/* Security Feature: Password-Protected PDF Toggle (PDF only) */}
      {format === 'pdf' && isUnlocked('pdf_password') && (
        <View style={[styles.passwordSection, { borderColor: colors.borderLight }]}>
          <View style={styles.passwordToggleRow}>
            <View style={styles.watermarkTextWrap}>
              <Icon name="lock.fill" size={18} color={colors.primary} style={{ marginRight: 8 }} />
              <Text style={[typography.body, { color: colors.textPrimary, flexShrink: 1 }]}>
                {t.export.passwordProtection}
              </Text>
            </View>
            <Switch
              value={canEncryptPdf && includePassword}
              onValueChange={setIncludePassword}
              disabled={!canEncryptPdf || isGenerating}
              trackColor={{ false: colors.border, true: colors.primary }}
            />
          </View>

          {!canEncryptPdf && (
            <Text style={[typography.caption1, { color: colors.textSecondary, marginTop: 4 }]}>
              {t.export.passwordExpoGoHint}
            </Text>
          )}

          {canEncryptPdf && includePassword && (
            <View style={styles.passwordFields}>
              <View
                style={[
                  styles.textInputRow,
                  { backgroundColor: colors.surfaceSubdued, borderColor: colors.borderLight },
                ]}
              >
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  placeholder={t.export.passwordPlaceholder}
                  placeholderTextColor={colors.textMuted}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!isGenerating}
                  style={[typography.body, styles.textInput, { color: colors.textPrimary }]}
                />
                <TouchableOpacity
                  onPress={() => setShowPassword((prev) => !prev)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel={showPassword ? t.export.passwordHide : t.export.passwordShow}
                >
                  <Icon
                    name={showPassword ? 'eye.slash' : 'eye'}
                    size={18}
                    color={colors.textSecondary}
                  />
                </TouchableOpacity>
              </View>

              <View
                style={[
                  styles.textInputRow,
                  { backgroundColor: colors.surfaceSubdued, borderColor: colors.borderLight },
                ]}
              >
                <TextInput
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  placeholder={t.export.passwordConfirmPlaceholder}
                  placeholderTextColor={colors.textMuted}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!isGenerating}
                  style={[typography.body, styles.textInput, { color: colors.textPrimary }]}
                />
              </View>

              {!passwordValidation.valid &&
                (password.length > 0 || confirmPassword.length > 0) && (
                  <Text style={[typography.caption1, { color: colors.danger }]}>
                    {passwordValidation.reason === 'too_short'
                      ? t.export.passwordTooShort
                      : t.export.passwordMismatch}
                  </Text>
                )}

              <View
                style={[
                  styles.passwordWarningBox,
                  { backgroundColor: colors.surfaceSubdued },
                ]}
              >
                <Icon
                  name="exclamationmark.triangle"
                  size={16}
                  color={colors.warning}
                  style={{ marginRight: 8 }}
                />
                <Text style={[typography.caption2, { color: colors.textSecondary, flex: 1 }]}>
                  {t.export.passwordWarning}
                </Text>
              </View>
            </View>
          )}
        </View>
      )}

      {/* File size info row */}
      <View style={styles.sizeInfoRow}>
        <Icon name="doc" size={18} color={colors.textSecondary} style={{ marginRight: 8 }} />
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          {formatString(t.export.estimatedSize, { size: estimatedSize })}
        </Text>
      </View>

      {/* Primary CTA: "Teilen" */}
      <Button
        onPress={handleSharePress}
        loading={isGenerating}
        disabled={!canShare}
        title={t.export.share}
        icon="square.and.arrow.up"
        style={{ marginTop: spacing.lg, marginBottom: spacing.xxl }}
      >
        {isGenerating ? (
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <ActivityIndicator size="small" color="#FFFFFF" />
            {progress ? (
              <Text style={[typography.bodyMedium, { color: '#FFFFFF', marginLeft: 10 }]}>
                {formatString(t.export.progress, {
                  current: progress.current,
                  total: progress.total,
                })}
              </Text>
            ) : null}
          </View>
        ) : undefined}
      </Button>
    </View>
  );
};

const styles = StyleSheet.create({
  content: { paddingTop: 20 },
  sectionHeader: {
    marginBottom: 8,
    fontWeight: '500',
  },
  segment: { minHeight: 44 },
  mailPresetChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  mailPresetChip: {
    minHeight: 44,
    ...capsule(44),
  },
  textInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 44,
    borderWidth: hairline,
    ...corner(radius.sm),
  },
  textInput: {
    flex: 1,
    paddingRight: 8,
  },
  watermarkSection: {
    marginTop: 14,
    paddingVertical: 8,
    borderTopWidth: hairline,
  },
  watermarkToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  watermarkOptions: {
    marginTop: 10,
    gap: 8,
  },
  watermarkTextWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 12,
  },
  passwordSection: {
    marginTop: 8,
    paddingTop: 10,
    borderTopWidth: hairline,
  },
  passwordToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  passwordFields: {
    marginTop: 10,
    gap: 8,
  },
  passwordWarningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    ...corner(radius.xs),
  },
  sizeInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 14,
    paddingHorizontal: 4,
  },
});
