import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Switch, TouchableOpacity } from 'react-native';
import { Icon } from '../ui/Icon';
import { concentric, corner, hairline, radius, useTheme } from '../../theme';
import { useTranslation } from '../../i18n';
import { smartNamingService } from '../../services';
import { SMART_NAMING_PRESETS, formatSmartDocumentTitle } from '../../utils/organization';

const CARD_RADIUS = radius.lg;
const CARD_PADDING = 14;
const NESTED_RADIUS = concentric(CARD_RADIUS, CARD_PADDING);

export const SettingsSectionSmartNaming: React.FC = () => {
  const { colors, typography, spacing } = useTheme();
  const { t } = useTranslation();

  const [smartNamingEnabled, setSmartNamingEnabled] = useState(true);
  const [smartNamingTemplate, setSmartNamingTemplate] = useState('Scan {date} {time}');

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [enabled, template] = await Promise.all([
          smartNamingService.isEnabled(),
          smartNamingService.getTemplate(),
        ]);
        if (active) {
          setSmartNamingEnabled(enabled);
          setSmartNamingTemplate(template);
        }
      } catch (err) {
        console.warn('[Settings] Smart naming settings not readable:', err);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const handleToggleSmartNaming = async (val: boolean) => {
    setSmartNamingEnabled(val);
    await smartNamingService.setEnabled(val);
  };

  const handleSelectTemplate = async (tmpl: string) => {
    setSmartNamingTemplate(tmpl);
    await smartNamingService.setTemplate(tmpl);
  };

  return (
    <>
      <Text style={[typography.subhead, styles.sectionHeader, { color: colors.textSecondary, marginTop: spacing.lg }]}>
        {t.smartNaming.title}
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <View style={styles.toggleRow}>
          <View style={styles.toggleRowLeft}>
            <View style={[styles.iconBox, { backgroundColor: colors.primarySubdued }]}>
              <Icon name="pencil.and.ellipsis.rectangle" size={20} color={colors.primary} />
            </View>
            <View style={styles.rowText}>
              <Text style={[typography.bodyBold, { color: colors.textPrimary }]}>
                {t.smartNaming.autoNamingToggle}
              </Text>
              <Text style={[typography.caption1, { color: colors.textSecondary, marginTop: 2 }]}>
                {t.smartNaming.autoNamingDescription}
              </Text>
            </View>
          </View>
          <Switch
            value={smartNamingEnabled}
            onValueChange={(val) => void handleToggleSmartNaming(val)}
            trackColor={{ false: colors.border, true: colors.primary }}
          />
        </View>

        {smartNamingEnabled ? (
          <View style={[styles.divided, { borderTopColor: colors.borderLight }]}>
            <Text style={[typography.subhead, { color: colors.textPrimary, fontWeight: '600', marginBottom: 8 }]}>
              {t.smartNaming.templateLabel}
            </Text>
            {SMART_NAMING_PRESETS.map((preset) => {
              const isSelected = smartNamingTemplate === preset;
              return (
                <TouchableOpacity
                  key={preset}
                  onPress={() => void handleSelectTemplate(preset)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  style={[
                    styles.templateRow,
                    {
                      backgroundColor: isSelected ? colors.primarySubdued : colors.surfaceSubdued,
                      borderColor: isSelected ? colors.primary : colors.borderLight,
                    },
                  ]}
                >
                  <Icon
                    name={isSelected ? 'checkmark.circle.fill' : 'circle'}
                    size={18}
                    color={isSelected ? colors.primary : colors.textMuted}
                  />
                  <Text
                    style={[
                      typography.body,
                      {
                        color: isSelected ? colors.primary : colors.textPrimary,
                        fontWeight: isSelected ? '600' : '400',
                        marginLeft: 10,
                        flex: 1,
                      },
                    ]}
                  >
                    {preset}
                  </Text>
                </TouchableOpacity>
              );
            })}

            <View style={[styles.previewBox, { backgroundColor: colors.surfaceSubdued, marginTop: 10 }]}>
              <Text style={[typography.caption2, { color: colors.textSecondary }]}>
                {t.smartNaming.preview}:
              </Text>
              <Text style={[typography.footnote, { color: colors.textPrimary, fontWeight: '600', marginTop: 2 }]}>
                {formatSmartDocumentTitle(smartNamingTemplate, {
                  folderName: 'Rechnungen',
                  ocrText: 'Deutsche Telekom GmbH\nRechnung 14.03.2026',
                  counter: 1,
                })}
              </Text>
            </View>

            <Text style={[typography.caption2, { color: colors.textMuted, marginTop: 8 }]}>
              {t.smartNaming.tokensHint}
            </Text>
          </View>
        ) : null}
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
  templateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: hairline,
    ...corner(radius.sm),
    marginTop: 6,
  },
  previewBox: {
    padding: 10,
    ...corner(radius.sm),
  },
});
