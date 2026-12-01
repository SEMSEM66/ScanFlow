import React from 'react';
import { View, Text, StyleSheet, Switch, TouchableOpacity, Alert } from 'react-native';
import { Icon } from '../ui/Icon';
import { SegmentedControl } from '../ui/NativeSegmentedControl';
import { capsule, concentric, corner, hairline, radius, useTheme } from '../../theme';
import { useTranslation } from '../../i18n';
import {
  authService,
  type LockTimeoutOption,
  type UnlockCapabilities,
} from '../../services/AuthService';
import { privacyService } from '../../services/PrivacyService';
import { type PinFlow } from '../PinSetupModal';

export interface SettingsSectionSecurityProps {
  appLockEnabled: boolean;
  onAppLockEnabledChange: (value: boolean) => void;
  lockTimeout: LockTimeoutOption;
  onLockTimeoutChange: (value: LockTimeoutOption) => void;
  hidePreview: boolean;
  onHidePreviewChange: (value: boolean) => void;
  screenCaptureProtection: boolean;
  onScreenCaptureProtectionChange: (value: boolean) => void;
  caps: UnlockCapabilities | null;
  onCapsChange: (caps: UnlockCapabilities) => void;
  securityBusy: boolean;
  onSecurityBusyChange: (busy: boolean) => void;
  runPinFlow: (flow: PinFlow, delayMs?: number) => Promise<boolean>;
  verifyOwner: (prompt: string, caps: UnlockCapabilities) => Promise<boolean>;
  reloadSecurity: () => Promise<void>;
}

const CARD_RADIUS = radius.lg;
const CARD_PADDING = 14;
const NESTED_RADIUS = concentric(CARD_RADIUS, CARD_PADDING);
const PILL_HEIGHT = 28;
const PILL_HIT_SLOP = { top: 8, bottom: 8, left: 6, right: 6 };

export const SettingsSectionSecurity: React.FC<SettingsSectionSecurityProps> = ({
  appLockEnabled,
  onAppLockEnabledChange,
  lockTimeout,
  onLockTimeoutChange,
  hidePreview,
  onHidePreviewChange,
  screenCaptureProtection,
  onScreenCaptureProtectionChange,
  caps,
  onCapsChange,
  securityBusy,
  onSecurityBusyChange,
  runPinFlow,
  verifyOwner,
  reloadSecurity,
}) => {
  const { colors, typography, spacing, isDark } = useTheme();
  const { t, formatString } = useTranslation();

  const refreshCaps = async () => {
    onCapsChange(await authService.getCapabilities());
  };

  const enableLockWithNewPin = async () => {
    const created = await runPinFlow('create');
    if (!created) return;
    try {
      await authService.setAppLockEnabled(true);
      onAppLockEnabledChange(true);
      await reloadSecurity();
    } catch (err) {
      console.error('[Settings] Enabling the app lock failed:', err);
      Alert.alert(t.common.error, t.security.saveFailed);
    }
    await refreshCaps();
  };

  const handleToggleAppLock = async (value: boolean) => {
    if (securityBusy) return;
    onSecurityBusyChange(true);
    try {
      const c = await authService.getCapabilities();
      onCapsChange(c);
      if (value && c.pinLength === null) {
        await enableLockWithNewPin();
        return;
      }
      // Turning the lock on proves the unlock method works; turning it off needs the owner.
      const ok = await verifyOwner(value ? t.security.promptEnable : t.security.promptDisable, c);
      if (!ok) return;
      await authService.setAppLockEnabled(value);
      onAppLockEnabledChange(value);
      await reloadSecurity();
    } catch (err) {
      console.error('[Settings] Changing the app lock failed:', err);
      Alert.alert(t.common.error, t.security.saveFailed);
    } finally {
      onSecurityBusyChange(false);
    }
  };

  const handleSetupPin = async () => {
    if (await runPinFlow('create')) await refreshCaps();
  };

  const handleChangePin = async () => {
    if (await runPinFlow('change')) await refreshCaps();
  };

  const handleRemovePin = async () => {
    const c = await authService.getCapabilities();
    onCapsChange(c);
    Alert.alert(t.security.pinRemoveTitle, t.security.pinRemoveMessage, [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: t.security.pinRemove,
        style: 'destructive',
        onPress: async () => {
          // Wait briefly for the native alert to finish dismissing before presenting the PIN sheet
          if (!(await runPinFlow('verify', 300))) return;
          try {
            if (appLockEnabled) {
              await authService.setAppLockEnabled(false);
              onAppLockEnabledChange(false);
            }
            await authService.removePinCode();
            await reloadSecurity();
          } catch (err) {
            console.error('[Settings] Removing the PIN failed:', err);
            Alert.alert(t.common.error, t.security.saveFailed);
          }
          await refreshCaps();
        },
      },
    ]);
  };

  const handleSetTimeout = async (timeout: LockTimeoutOption) => {
    if (appLockEnabled && timeout > lockTimeout) {
      const c = caps ?? (await authService.getCapabilities());
      const verified = await verifyOwner(t.security.promptConfirm, c);
      if (!verified) return;
    }
    try {
      await authService.setLockTimeout(timeout);
      onLockTimeoutChange(timeout);
      await reloadSecurity();
    } catch (err) {
      console.error('[Settings] Saving the lock timeout failed:', err);
      Alert.alert(t.common.error, t.security.saveFailed);
    }
  };

  const handleToggleHidePreview = async (value: boolean) => {
    if (appLockEnabled && !value) {
      const c = caps ?? (await authService.getCapabilities());
      const verified = await verifyOwner(t.security.promptConfirm, c);
      if (!verified) return;
    }
    try {
      await authService.setHidePreview(value);
      onHidePreviewChange(value);
      await reloadSecurity();
    } catch (err) {
      console.error('[Settings] Saving the app preview setting failed:', err);
      Alert.alert(t.common.error, t.security.saveFailed);
    }
  };

  const handleToggleScreenCapture = async (value: boolean) => {
    if (appLockEnabled && !value) {
      const c = caps ?? (await authService.getCapabilities());
      const verified = await verifyOwner(t.security.promptConfirm, c);
      if (!verified) return;
    }
    if (!(await privacyService.setScreenCaptureProtection(value))) {
      Alert.alert(t.common.error, t.security.screenCaptureFailed);
      return;
    }
    try {
      await authService.setScreenCaptureProtection(value);
    } catch (err) {
      console.error('[Settings] Saving the screenshot setting failed:', err);
      await privacyService.setScreenCaptureProtection(!value);
      Alert.alert(t.common.error, t.security.saveFailed);
      return;
    }
    onScreenCaptureProtectionChange(value);
    await reloadSecurity();
    if (value) Alert.alert(t.security.screenCaptureOnTitle, t.security.screenCaptureOnMessage);
  };

  const lockSubtitle = (() => {
    if (!caps) return t.settings.appLockSubtitle;
    const methods: string[] = [];
    if (caps.biometry === 'faceId') methods.push('Face ID');
    else if (caps.biometry === 'touchId') methods.push('Touch ID');
    methods.push(t.security.methodPin);
    return formatString(t.security.lockMethods, { methods: methods.join(t.security.or) });
  })();

  const pinLength = caps?.pinLength ?? null;

  return (
    <>
      <Text style={[typography.subhead, styles.sectionHeader, { color: colors.textSecondary, marginTop: spacing.lg }]}>
        {t.security.section}
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        {/* App lock */}
        <View style={styles.toggleRow}>
          <View style={styles.toggleRowLeft}>
            <View style={[styles.iconBox, { backgroundColor: colors.primarySubdued }]}>
              <Icon name="lock.fill" size={20} color={colors.primary} />
            </View>
            <View style={styles.rowText}>
              <Text style={[typography.bodyBold, { color: colors.textPrimary }]}>{t.settings.appLock}</Text>
              <Text style={[typography.caption1, { color: colors.textSecondary, marginTop: 2 }]}>{lockSubtitle}</Text>
            </View>
          </View>
          <Switch
            value={appLockEnabled}
            disabled={securityBusy}
            onValueChange={(val) => void handleToggleAppLock(val)}
            trackColor={{ false: colors.border, true: colors.primary }}
          />
        </View>

        {/* Lock after … */}
        {appLockEnabled && (
          <View style={[styles.divided, { borderTopColor: colors.borderLight }]}>
            <Text style={[typography.footnote, { color: colors.textSecondary, marginBottom: 8 }]}>
              {t.security.lockTimeout}
            </Text>
            <SegmentedControl
              values={[
                t.security.timeoutImmediately,
                t.security.timeoutOneMinute,
                t.security.timeoutFiveMinutes,
              ]}
              selectedIndex={([0, 60, 300] as LockTimeoutOption[]).indexOf(lockTimeout)}
              appearance={isDark ? 'dark' : 'light'}
              style={styles.nativeSegment}
              onChange={(event) => {
                const value = ([0, 60, 300] as LockTimeoutOption[])[event.nativeEvent.selectedSegmentIndex];
                if (value !== undefined) void handleSetTimeout(value);
              }}
            />
            <Text style={[typography.caption2, styles.hint, { color: colors.textSecondary }]}>
              {t.security.timeoutHint}
            </Text>
          </View>
        )}

        {/* ScanFlow PIN */}
        <View style={[styles.divided, { borderTopColor: colors.borderLight }]}>
          <View style={styles.actionRow}>
            <View style={styles.toggleRowLeft}>
              <View style={[styles.iconBox, { backgroundColor: colors.surfaceSubdued }]}>
                <Icon name="keyboard" size={20} color={colors.textPrimary} />
              </View>
              <View style={styles.rowText}>
                <Text style={[typography.bodyBold, { color: colors.textPrimary }]}>{t.security.pinTitle}</Text>
                <Text style={[typography.caption1, { color: colors.textSecondary, marginTop: 2 }]}>
                  {pinLength !== null
                    ? formatString(t.security.pinIsSet, { digits: pinLength })
                    : t.security.pinNotSet}
                </Text>
              </View>
            </View>
            {pinLength !== null ? (
              <View style={styles.pillRow}>
                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={() => void handleChangePin()}
                  hitSlop={PILL_HIT_SLOP}
                  style={[styles.smallPillBtn, { backgroundColor: colors.surfaceSubdued }]}
                  accessibilityRole="button"
                >
                  <Text style={[typography.caption1, { color: colors.primary, fontWeight: '700' }]}>
                    {t.security.pinChange}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={() => void handleRemovePin()}
                  hitSlop={PILL_HIT_SLOP}
                  style={[styles.smallPillBtn, { backgroundColor: colors.surfaceSubdued }]}
                  accessibilityRole="button"
                >
                  <Text style={[typography.caption1, { color: colors.danger, fontWeight: '700' }]}>
                    {t.security.pinRemove}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => void handleSetupPin()}
                hitSlop={PILL_HIT_SLOP}
                style={[styles.smallPillBtn, { backgroundColor: colors.surfaceSubdued }]}
                accessibilityRole="button"
              >
                <Text style={[typography.caption1, { color: colors.primary, fontWeight: '700' }]}>
                  {t.security.pinSetup}
                </Text>
              </TouchableOpacity>
            )}
          </View>
          <Text style={[typography.caption2, styles.hint, { color: colors.textSecondary }]}>{t.security.pinHint}</Text>
        </View>

        {/* Hide the app preview (app switcher) */}
        <View style={[styles.toggleRow, styles.divided, { borderTopColor: colors.borderLight }]}>
          <View style={styles.toggleRowLeft}>
            <View style={[styles.iconBox, { backgroundColor: colors.surfaceSubdued }]}>
              <Icon name="square.stack" size={20} color={colors.textPrimary} />
            </View>
            <View style={styles.rowText}>
              <Text style={[typography.bodyBold, { color: colors.textPrimary }]}>{t.security.hidePreview}</Text>
              <Text style={[typography.caption1, { color: colors.textSecondary, marginTop: 2 }]}>
                {t.security.hidePreviewSubtitle}
              </Text>
            </View>
          </View>
          <Switch
            value={hidePreview}
            onValueChange={(val) => void handleToggleHidePreview(val)}
            trackColor={{ false: colors.border, true: colors.primary }}
          />
        </View>

        {/* Screenshot & recording protection */}
        <View style={[styles.toggleRow, styles.divided, { borderTopColor: colors.borderLight }]}>
          <View style={styles.toggleRowLeft}>
            <View style={[styles.iconBox, { backgroundColor: colors.surfaceSubdued }]}>
              <Icon name="eye.slash" size={20} color={colors.textPrimary} />
            </View>
            <View style={styles.rowText}>
              <Text style={[typography.bodyBold, { color: colors.textPrimary }]}>{t.security.screenCapture}</Text>
              <Text style={[typography.caption1, { color: colors.textSecondary, marginTop: 2 }]}>
                {t.security.screenCaptureSubtitle}
              </Text>
            </View>
          </View>
          <Switch
            value={screenCaptureProtection}
            onValueChange={(val) => void handleToggleScreenCapture(val)}
            trackColor={{ false: colors.border, true: colors.primary }}
          />
        </View>

        {/* What deleting and local storage really mean */}
        <View style={[styles.securityFeatureBadge, { backgroundColor: colors.surfaceSubdued, marginTop: 14 }]}>
          <Icon name="iphone" size={16} color={colors.success} style={{ marginRight: 8 }} />
          <Text style={[typography.caption2, { color: colors.textSecondary, flex: 1 }]}>
            {t.security.storageNote}
          </Text>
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
  nativeSegment: { minHeight: 44 },
  toggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  actionRow: {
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
  smallPillBtn: {
    height: PILL_HEIGHT,
    ...capsule(PILL_HEIGHT),
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  pillRow: {
    flexDirection: 'row',
    gap: 6,
    marginLeft: 8,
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
  hint: {
    marginTop: 8,
    paddingHorizontal: 2,
  },
  securityFeatureBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    ...corner(radius.sm),
  },
});
