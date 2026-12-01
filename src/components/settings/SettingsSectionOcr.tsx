import React, { useCallback, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Switch,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Icon } from '../ui/Icon';
import { capsule, concentric, corner, hairline, radius, useTheme } from '../../theme';
import { useTranslation } from '../../i18n';
import { ocrService, type OcrStats } from '../../services';

interface OcrLanguageApi {
  getSupportedLanguages?: () => Promise<string[]>;
  getLanguages?: () => Promise<string[]>;
  setLanguages?: (langs: string[]) => Promise<string[]>;
}

const LANGUAGE_LABELS: Record<string, string> = {
  'de-DE': 'Deutsch',
  'en-US': 'English',
  'fr-FR': 'Français',
  'es-ES': 'Español',
  'it-IT': 'Italiano',
  'nl-NL': 'Nederlands',
  'pt-BR': 'Português',
};

function formatLanguageChipLabel(code: string): string {
  return LANGUAGE_LABELS[code] ?? code;
}

const CARD_RADIUS = radius.lg;
const CARD_PADDING = 14;
const NESTED_RADIUS = concentric(CARD_RADIUS, CARD_PADDING);
const CHIP_HEIGHT = 36;
const CHIP_HIT_SLOP = { top: 4, bottom: 4, left: 4, right: 4 };

export const SettingsSectionOcr: React.FC = () => {
  const { colors, typography, spacing } = useTheme();
  const { t, formatString } = useTranslation();

  const ocrAvailable = ocrService.available;
  const [ocrEnabled, setOcrEnabled] = useState(true);
  const [ocrStats, setOcrStats] = useState<OcrStats | null>(null);
  const [ocrRunning, setOcrRunning] = useState(false);
  const [supportedLanguages, setSupportedLanguages] = useState<string[]>([]);
  const [selectedLanguages, setSelectedLanguages] = useState<string[]>([]);
  const ocrRefreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadOcr = useCallback(async () => {
    try {
      const [on, stats] = await Promise.all([ocrService.isEnabled(), ocrService.stats()]);
      setOcrEnabled(on);
      setOcrStats(stats);
      setOcrRunning(ocrService.isRunning);

      const langApi = ocrService as OcrLanguageApi;
      if (
        ocrAvailable &&
        typeof langApi.getSupportedLanguages === 'function' &&
        typeof langApi.getLanguages === 'function'
      ) {
        const [supported, active] = await Promise.all([
          langApi.getSupportedLanguages(),
          langApi.getLanguages(),
        ]);
        setSupportedLanguages(supported);
        setSelectedLanguages(active);
      }
    } catch (err) {
      console.warn('[Settings] OCR status not readable:', err);
    }
  }, [ocrAvailable]);

  // Live progress while the settings are open (at most one refresh per 0.8 s)
  useFocusEffect(
    useCallback(() => {
      void loadOcr();
      if (!ocrAvailable) return undefined;
      const unsubscribe = ocrService.subscribe((e) => {
        if (e.type === 'state') setOcrRunning(e.running);
        if (ocrRefreshTimer.current) return;
        ocrRefreshTimer.current = setTimeout(() => {
          ocrRefreshTimer.current = null;
          void loadOcr();
        }, 800);
      });
      return () => {
        unsubscribe();
        if (ocrRefreshTimer.current) clearTimeout(ocrRefreshTimer.current);
        ocrRefreshTimer.current = null;
      };
    }, [loadOcr, ocrAvailable])
  );

  const handleToggleOcr = (value: boolean) => {
    const turnOff = async (deleteText: boolean) => {
      setOcrEnabled(false);
      await ocrService.setEnabled(false);
      if (deleteText) await ocrService.clearAll();
      await loadOcr();
    };
    if (value) {
      setOcrEnabled(true);
      void ocrService.setEnabled(true).then(loadOcr);
      return;
    }
    Alert.alert(t.ocr.disableTitle, t.ocr.disableMessage, [
      { text: t.common.cancel, style: 'cancel' },
      { text: t.ocr.keepText, onPress: () => void turnOff(false) },
      { text: t.ocr.deleteText, style: 'destructive', onPress: () => void turnOff(true) },
    ]);
  };

  const handleToggleLanguage = async (code: string) => {
    const langApi = ocrService as OcrLanguageApi;
    if (typeof langApi.setLanguages !== 'function') return;

    const isSelected = selectedLanguages.includes(code);
    if (isSelected && selectedLanguages.length <= 1) {
      Alert.alert(t.settings.ocrLanguagesTitle, t.settings.ocrLanguagesAtLeastOne);
      return;
    }

    const next = isSelected
      ? selectedLanguages.filter((l) => l !== code)
      : [...selectedLanguages, code];
    setSelectedLanguages(next);
    try {
      const saved = await langApi.setLanguages(next);
      setSelectedLanguages(saved);
    } catch (err) {
      console.warn('[Settings] Saving OCR languages failed:', err);
      await loadOcr();
    }
  };

  const ocrStatus = (() => {
    if (!ocrAvailable) return t.ocr.unavailable;
    if (!ocrStats) return ' ';
    if (ocrStats.total === 0) return t.ocr.statusEmpty;
    const counts = { done: ocrStats.recognized, total: ocrStats.total };
    if (!ocrEnabled) return formatString(t.ocr.statusOff, counts);
    return formatString(ocrRunning ? t.ocr.statusRunning : t.ocr.statusDone, counts);
  })();

  const langApi = ocrService as OcrLanguageApi;
  const showLanguagePicker =
    ocrAvailable &&
    ocrEnabled &&
    supportedLanguages.length > 0 &&
    typeof langApi.setLanguages === 'function';

  return (
    <>
      <Text style={[typography.subhead, styles.sectionHeader, { color: colors.textSecondary, marginTop: spacing.lg }]}>
        {t.ocr.section}
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <View style={styles.toggleRow}>
          <View style={styles.toggleRowLeft}>
            <View style={[styles.iconBox, { backgroundColor: colors.primarySubdued }]}>
              <Icon name="doc.text" size={20} color={colors.primary} />
            </View>
            <View style={styles.rowText}>
              <Text style={[typography.bodyBold, { color: colors.textPrimary }]}>{t.ocr.enable}</Text>
              <Text style={[typography.caption1, { color: colors.textSecondary, marginTop: 2 }]}>
                {t.ocr.enableSubtitle}
              </Text>
            </View>
          </View>
          <Switch
            value={ocrAvailable && ocrEnabled}
            onValueChange={handleToggleOcr}
            disabled={!ocrAvailable}
            trackColor={{ false: colors.border, true: colors.primary }}
          />
        </View>

        <View style={[styles.ocrStatusRow, styles.divided, { borderTopColor: colors.borderLight }]}>
          {ocrAvailable && ocrEnabled && ocrRunning ? (
            <ActivityIndicator size="small" color={colors.primary} style={{ marginRight: 8 }} />
          ) : null}
          <Text style={[typography.footnote, { color: colors.textSecondary, flex: 1 }]}>{ocrStatus}</Text>
        </View>

        {showLanguagePicker ? (
          <View style={[styles.divided, { borderTopColor: colors.borderLight }]}>
            <Text style={[typography.footnote, { color: colors.textSecondary, marginBottom: 8 }]}>
              {t.settings.ocrLanguagesTitle}
            </Text>
            <View style={styles.chipWrap}>
              {supportedLanguages.map((code) => {
                const active = selectedLanguages.includes(code);
                return (
                  <TouchableOpacity
                    key={code}
                    activeOpacity={0.7}
                    onPress={() => void handleToggleLanguage(code)}
                    hitSlop={CHIP_HIT_SLOP}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    style={[
                      styles.langChip,
                      {
                        backgroundColor: active ? colors.primarySubdued : colors.surfaceSubdued,
                        borderColor: active ? colors.primary : colors.borderLight,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        typography.caption1,
                        {
                          color: active ? colors.primary : colors.textPrimary,
                          fontWeight: active ? '700' : '500',
                        },
                      ]}
                    >
                      {formatLanguageChipLabel(code)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <Text style={[typography.caption2, { color: colors.textSecondary, marginTop: 8 }]}>
              {t.settings.ocrLanguagesHint}
            </Text>
          </View>
        ) : null}

        <View style={[styles.securityFeatureBadge, { backgroundColor: colors.surfaceSubdued, marginTop: 12 }]}>
          <Icon name="iphone" size={16} color={colors.success} style={{ marginRight: 8 }} />
          <Text style={[typography.caption2, { color: colors.textSecondary, flex: 1 }]}>{t.ocr.privacyNote}</Text>
        </View>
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
  toggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  toggleRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  iconBox: {
    width: 36,
    height: 36,
    ...corner(NESTED_RADIUS),
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  rowText: {
    flex: 1,
    paddingRight: 8,
  },
  divided: {
    borderTopWidth: hairline,
    marginTop: 12,
    paddingTop: 12,
  },
  ocrStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  langChip: {
    height: CHIP_HEIGHT,
    ...capsule(CHIP_HEIGHT),
    borderWidth: hairline,
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  securityFeatureBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    ...corner(radius.sm),
  },
});
