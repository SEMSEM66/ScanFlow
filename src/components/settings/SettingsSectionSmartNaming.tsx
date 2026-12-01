import React, { useEffect, useState } from 'react';
import {
  Alert,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Icon } from '../ui/Icon';
import { Button } from '../ui/Button';
import { concentric, corner, hairline, radius, useTheme } from '../../theme';
import { useTranslation } from '../../i18n';
import { smartNamingService } from '../../services';
import {
  MAX_CUSTOM_TAG_RULES,
  MIN_CUSTOM_TAG_KEYWORD_LENGTH,
  SMART_NAMING_PRESETS,
  formatSmartDocumentTitle,
  normalizeCustomTagRule,
  type CustomTagRule,
} from '../../utils/organization';
import { safeWarn } from '../../utils/safeLog';

const CARD_RADIUS = radius.lg;
const CARD_PADDING = 14;
const NESTED_RADIUS = concentric(CARD_RADIUS, CARD_PADDING);

export const SettingsSectionSmartNaming: React.FC = () => {
  const { colors, typography, spacing, isDark } = useTheme();
  const { t, formatString } = useTranslation();

  const [smartNamingEnabled, setSmartNamingEnabled] = useState(true);
  const [smartNamingTemplate, setSmartNamingTemplate] = useState('Scan {date} {time}');
  const [customRules, setCustomRules] = useState<CustomTagRule[]>([]);
  const [newKeyword, setNewKeyword] = useState('');
  const [newTag, setNewTag] = useState('');

  const subduedPrimaryText = isDark ? colors.textPrimary : colors.primary;

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [enabled, template, rules] = await Promise.all([
          smartNamingService.isEnabled(),
          smartNamingService.getTemplate(),
          smartNamingService.getCustomTagRules(),
        ]);
        if (active) {
          setSmartNamingEnabled(enabled);
          setSmartNamingTemplate(template);
          setCustomRules(rules);
        }
      } catch (err) {
        safeWarn('[Settings] Smart naming settings not readable:', err);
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

  const handleChangeCustomTemplate = (val: string) => {
    setSmartNamingTemplate(val);
  };

  const handleCommitCustomTemplate = async () => {
    await smartNamingService.setTemplate(smartNamingTemplate);
  };

  const handleAddRule = async () => {
    const candidate = normalizeCustomTagRule({ keyword: newKeyword, tag: newTag });
    if (!candidate) {
      if (newKeyword.trim().length < MIN_CUSTOM_TAG_KEYWORD_LENGTH) {
        Alert.alert(t.smartNaming.customRulesTitle, t.smartNaming.ruleKeywordMinLength);
      }
      return;
    }
    const saved = await smartNamingService.setCustomTagRules([...customRules, candidate]);
    setCustomRules(saved);
    setNewKeyword('');
    setNewTag('');
  };

  const handleDeleteRule = async (index: number) => {
    const next = customRules.filter((_, idx) => idx !== index);
    const saved = await smartNamingService.setCustomTagRules(next);
    setCustomRules(saved);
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
                        color: isSelected ? subduedPrimaryText : colors.textPrimary,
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

            <Text style={[typography.footnote, { color: colors.textSecondary, marginTop: 12, marginBottom: 6 }]}>
              {t.smartNaming.customTemplate}
            </Text>
            <TextInput
              value={smartNamingTemplate}
              onChangeText={handleChangeCustomTemplate}
              onEndEditing={() => void handleCommitCustomTemplate()}
              placeholder={t.smartNaming.customTemplatePlaceholder}
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              accessibilityLabel={t.smartNaming.customTemplate}
              style={[
                styles.input,
                typography.body,
                {
                  backgroundColor: colors.surfaceSubdued,
                  borderColor: colors.borderLight,
                  color: colors.textPrimary,
                },
              ]}
            />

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

            <View style={[styles.divided, { borderTopColor: colors.borderLight }]}>
              <Text style={[typography.subhead, { color: colors.textPrimary, fontWeight: '600' }]}>
                {t.smartNaming.customRulesTitle}
              </Text>
              <Text style={[typography.caption1, { color: colors.textSecondary, marginTop: 2, marginBottom: 10 }]}>
                {t.smartNaming.customRulesHint}
              </Text>

              <View style={styles.ruleInputs}>
                <TextInput
                  value={newKeyword}
                  onChangeText={setNewKeyword}
                  placeholder={t.smartNaming.keywordPlaceholder}
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  accessibilityLabel={t.smartNaming.keywordPlaceholder}
                  style={[
                    styles.input,
                    typography.body,
                    {
                      backgroundColor: colors.surfaceSubdued,
                      borderColor: colors.borderLight,
                      color: colors.textPrimary,
                    },
                  ]}
                />
                <TextInput
                  value={newTag}
                  onChangeText={setNewTag}
                  placeholder={t.smartNaming.tagPlaceholder}
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="words"
                  autoCorrect={false}
                  accessibilityLabel={t.smartNaming.tagPlaceholder}
                  style={[
                    styles.input,
                    typography.body,
                    {
                      backgroundColor: colors.surfaceSubdued,
                      borderColor: colors.borderLight,
                      color: colors.textPrimary,
                    },
                  ]}
                />
                <Button
                  title={t.smartNaming.addRule}
                  variant="tinted"
                  size="medium"
                  disabled={
                    customRules.length >= MAX_CUSTOM_TAG_RULES ||
                    newKeyword.trim().length < MIN_CUSTOM_TAG_KEYWORD_LENGTH ||
                    newTag.trim().length === 0
                  }
                  onPress={() => void handleAddRule()}
                />
              </View>

              {customRules.map((rule, idx) => (
                <View
                  key={`${rule.keyword}-${rule.tag}-${idx}`}
                  style={[
                    styles.ruleRow,
                    { backgroundColor: colors.surfaceSubdued, borderColor: colors.borderLight },
                  ]}
                >
                  <Text style={[typography.footnote, { color: colors.textPrimary, flex: 1 }]}>
                    {rule.keyword} → #{rule.tag}
                  </Text>
                  <TouchableOpacity
                    onPress={() => void handleDeleteRule(idx)}
                    accessibilityRole="button"
                    accessibilityLabel={`${t.smartNaming.deleteRule}: ${rule.keyword}`}
                    style={styles.deleteRuleBtn}
                  >
                    <Icon name="trash" size={16} color={colors.dangerText} />
                  </TouchableOpacity>
                </View>
              ))}

              <Text style={[typography.caption2, { color: colors.textMuted, marginTop: 8 }]}>
                {formatString(t.smartNaming.ruleLimitHint, {
                  count: customRules.length,
                  max: MAX_CUSTOM_TAG_RULES,
                })}
              </Text>
            </View>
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
  input: {
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: hairline,
    ...corner(radius.sm),
  },
  ruleInputs: {
    gap: 8,
    marginBottom: 8,
  },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingLeft: 12,
    paddingRight: 4,
    borderWidth: hairline,
    ...corner(radius.sm),
    marginTop: 6,
  },
  deleteRuleBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
