import React from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from './ui/Icon';
import { Button } from './ui/Button';
import { capsule, concentric, corner, hairline, radius, useTheme } from '../theme';
import { useTranslation } from '../i18n';
import {
  CURRENT_ONBOARDING_VERSION,
  decideOnboardingMode,
  type OnboardingPromptMode,
} from '../utils/onboardingState';

const ONBOARDING_VERSION_KEY = 'scanflow_onboarding_seen_version';
const ONBOARDING_STORE_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

export async function loadOnboardingPromptMode(): Promise<OnboardingPromptMode> {
  try {
    const seen = await SecureStore.getItemAsync(ONBOARDING_VERSION_KEY, ONBOARDING_STORE_OPTS);
    return decideOnboardingMode(seen, CURRENT_ONBOARDING_VERSION);
  } catch {
    return 'none';
  }
}

export async function markOnboardingVersionSeen(
  version: string = CURRENT_ONBOARDING_VERSION
): Promise<void> {
  try {
    await SecureStore.setItemAsync(ONBOARDING_VERSION_KEY, version, ONBOARDING_STORE_OPTS);
  } catch {
    // Non-critical UI flag; ignore SecureStore write failures
  }
}

export interface OnboardingModalProps {
  visible: boolean;
  mode: 'onboarding' | 'whats_new';
  onClose: () => void;
  onDismiss?: () => void;
}

interface HighlightItem {
  icon: IconName;
  title: string;
  description: string;
}

const CARD_RADIUS = radius.lg;
const CARD_PADDING = 14;
const ICON_RADIUS = concentric(CARD_RADIUS, CARD_PADDING);

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  visible,
  mode,
  onClose,
  onDismiss,
}) => {
  const { colors, typography, spacing } = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();

  const items: HighlightItem[] =
    mode === 'onboarding'
      ? [
          {
            icon: 'iphone',
            title: t.onboarding.offlineTitle,
            description: t.onboarding.offlineDesc,
          },
          {
            icon: 'doc.text.viewfinder',
            title: t.onboarding.toolkitTitle,
            description: t.onboarding.toolkitDesc,
          },
          {
            icon: 'lock.shield',
            title: t.onboarding.privacyTitle,
            description: t.onboarding.privacyDesc,
          },
        ]
      : [
          {
            icon: 'eye.slash',
            title: t.onboarding.whatsNewRedactionTitle,
            description: t.onboarding.whatsNewRedactionDesc,
          },
          {
            icon: 'envelope',
            title: t.onboarding.whatsNewMailTitle,
            description: t.onboarding.whatsNewMailDesc,
          },
          {
            icon: 'globe',
            title: t.onboarding.whatsNewOcrTitle,
            description: t.onboarding.whatsNewOcrDesc,
          },
          {
            icon: 'person.text.rectangle',
            title: t.onboarding.whatsNewIdCardTitle,
            description: t.onboarding.whatsNewIdCardDesc,
          },
          {
            icon: 'magnifyingglass',
            title: t.onboarding.whatsNewSearchTitle,
            description: t.onboarding.whatsNewSearchDesc,
          },
        ];

  const title = mode === 'onboarding' ? t.onboarding.welcomeTitle : t.onboarding.whatsNewTitle;
  const subtitle = mode === 'onboarding' ? t.onboarding.welcomeSubtitle : t.onboarding.whatsNewSubtitle;
  const ctaLabel = mode === 'onboarding' ? t.onboarding.ctaStart : t.onboarding.ctaDone;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
      onDismiss={onDismiss}
    >
      <View
        style={[
          styles.root,
          { backgroundColor: colors.background, paddingBottom: Math.max(insets.bottom, 16) + 8 },
        ]}
      >
        <View style={styles.header}>
          <View style={styles.headerTextWrap}>
            <Text style={[typography.title2, { color: colors.textPrimary, fontWeight: '700' }]}>
              {title}
            </Text>
            <Text style={[typography.subhead, { color: colors.textSecondary, marginTop: 4 }]}>
              {subtitle}
            </Text>
          </View>
          <TouchableOpacity
            onPress={onClose}
            style={[styles.closeButton, { backgroundColor: colors.surfaceSubdued }]}
            accessibilityRole="button"
            accessibilityLabel={t.common.close}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          >
            <Icon name="xmark" size={16} color={colors.textSecondary} weight="bold" />
          </TouchableOpacity>
        </View>

        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.scrollContent, { paddingHorizontal: spacing.base }]}
        >
          <View style={styles.list}>
            {items.map((item) => (
              <View
                key={item.title}
                style={[
                  styles.itemCard,
                  { backgroundColor: colors.card, borderColor: colors.cardBorder },
                ]}
              >
                <View style={[styles.iconBox, { backgroundColor: colors.primarySubdued }]}>
                  <Icon name={item.icon} size={22} color={colors.primary} />
                </View>
                <View style={styles.itemText}>
                  <Text style={[typography.headline, { color: colors.textPrimary }]}>
                    {item.title}
                  </Text>
                  <Text style={[typography.subhead, { color: colors.textSecondary, marginTop: 3 }]}>
                    {item.description}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        </ScrollView>

        <View style={[styles.footer, { paddingHorizontal: spacing.base, borderTopColor: colors.borderLight }]}>
          <Button title={ctaLabel} size="large" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 14,
  },
  headerTextWrap: {
    flex: 1,
    paddingRight: 12,
  },
  closeButton: {
    width: 36,
    height: 36,
    ...capsule(36),
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingTop: 8,
    paddingBottom: 20,
  },
  list: {
    gap: 12,
  },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: CARD_PADDING,
    ...corner(CARD_RADIUS),
    borderWidth: hairline,
  },
  iconBox: {
    width: 44,
    height: 44,
    ...corner(ICON_RADIUS),
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  itemText: {
    flex: 1,
  },
  footer: {
    paddingTop: 12,
    borderTopWidth: hairline,
  },
});
