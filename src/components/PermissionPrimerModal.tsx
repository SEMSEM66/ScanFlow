import React from 'react';
import {
  Modal,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from './ui/Icon';
import { Button } from './ui/Button';
import { capsule, corner, hairline, radius, useTheme } from '../theme';
import { useTranslation } from '../i18n';

export type PermissionPrimerKind = 'camera' | 'photos';

export interface PermissionPrimerModalProps {
  visible: boolean;
  kind: PermissionPrimerKind;
  onContinue: () => void;
  onCancel: () => void;
  onDismiss?: () => void;
}

export const PermissionPrimerModal: React.FC<PermissionPrimerModalProps> = ({
  visible,
  kind,
  onContinue,
  onCancel,
  onDismiss,
}) => {
  const { colors, typography, spacing } = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();

  const isCamera = kind === 'camera';
  const iconName = isCamera ? 'camera' : 'photo.on.rectangle';
  const title = isCamera ? t.onboarding.primerCameraTitle : t.onboarding.primerPhotosTitle;
  const description = isCamera ? t.onboarding.primerCameraDesc : t.onboarding.primerPhotosDesc;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onDismiss={onDismiss}
      onRequestClose={onCancel}
    >
      <View
        style={[
          styles.root,
          {
            backgroundColor: colors.background,
            paddingHorizontal: spacing.lg,
            paddingBottom: Math.max(insets.bottom, 16) + 12,
          },
        ]}
      >
        <View style={styles.content}>
          <View style={[styles.iconCircle, { backgroundColor: colors.primarySubdued }]}>
            <Icon name={iconName} size={32} color={colors.primary} />
          </View>
          <Text style={[typography.title2, styles.title, { color: colors.textPrimary }]}>
            {title}
          </Text>
          <Text style={[typography.body, styles.description, { color: colors.textSecondary }]}>
            {description}
          </Text>
          <View style={[styles.privacyBadge, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <Icon name="checkmark.shield" size={18} color={colors.success} style={{ marginRight: 8 }} />
            <Text style={[typography.footnote, { color: colors.textSecondary, flex: 1 }]}>
              {t.onboarding.primerPrivacyNote}
            </Text>
          </View>
        </View>

        <View style={styles.actions}>
          <Button title={t.onboarding.primerContinue} size="large" onPress={onContinue} />
          <Button title={t.common.cancel} variant="tinted" size="large" onPress={onCancel} />
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'space-between',
    paddingTop: 32,
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  iconCircle: {
    width: 72,
    height: 72,
    ...capsule(72),
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  title: {
    textAlign: 'center',
    fontWeight: '700',
    marginBottom: 10,
  },
  description: {
    textAlign: 'center',
    marginBottom: 20,
  },
  privacyBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    ...corner(radius.md),
    borderWidth: hairline,
    width: '100%',
  },
  actions: {
    gap: 10,
  },
});
