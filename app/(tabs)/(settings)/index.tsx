import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Switch,
  TouchableOpacity,
  ScrollView,
  Alert,
  ActivityIndicator,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { useFocusEffect } from 'expo-router';
import { Icon } from '../../../src/components/ui/Icon';
import { SegmentedControl } from '../../../src/components/ui/NativeSegmentedControl';
import { capsule, concentric, corner, hairline, radius, useTheme } from '../../../src/theme';
import { useTranslation } from '../../../src/i18n';
import {
  authService,
  type LockTimeoutOption,
  type ScannerMode,
  type UnlockCapabilities,
} from '../../../src/services/AuthService';
import { documentScanner, monetizationService } from '../../../src/services';
import { ExportDpi, ExportQuality } from '../../../src/types';
import { EXPORT_DPI_PRESETS } from '../../../src/imaging/pageFormat';
import { PinSetupModal, type PinFlow } from '../../../src/components/PinSetupModal';
import { PaywallModal } from '../../../src/components/PaywallModal';
import { safeWarn } from '../../../src/utils/safeLog';
import { LegalModal, type LegalDocType } from '../../../src/components/LegalModal';
import { OnboardingModal } from '../../../src/components/OnboardingModal';
import { useAppLock } from '../../../src/components/AppLockOverlay';
import { SettingsSectionOcr } from '../../../src/components/settings/SettingsSectionOcr';
import { SettingsSectionSecurity } from '../../../src/components/settings/SettingsSectionSecurity';
import { SettingsSectionBackup } from '../../../src/components/settings/SettingsSectionBackup';
import { SettingsSectionSmartNaming } from '../../../src/components/settings/SettingsSectionSmartNaming';

const LINK_HIT_SLOP = { top: 10, bottom: 10, left: 8, right: 8 };

export default function SettingsScreen() {
  const { colors, typography, spacing, mode, setMode, isDark } = useTheme();
  const { t, language, setLanguage, formatString } = useTranslation();
  const { reload: reloadSecurity } = useAppLock();

  // Security state (shared with Backup for owner verification before export/restore)
  const [appLockEnabled, setAppLockEnabled] = useState(false);
  const [lockTimeout, setLockTimeout] = useState<LockTimeoutOption>(0);
  const [hidePreview, setHidePreview] = useState(true);
  const [screenCaptureProtection, setScreenCaptureProtection] = useState(false);
  const [caps, setCaps] = useState<UnlockCapabilities | null>(null);
  const [securityBusy, setSecurityBusy] = useState(false);
  const [pinModal, setPinModal] = useState<{ visible: boolean; flow: PinFlow; key: number }>({
    visible: false,
    flow: 'create',
    key: 0,
  });
  const pinFlowDone = useRef<((ok: boolean) => void) | null>(null);

  // Scanner & Export defaults
  const [systemScannerAvailable] = useState(() => documentScanner.isSystemScannerAvailable());
  const [scannerMode, setScannerModeState] = useState<ScannerMode>('system');
  const effectiveScannerMode: ScannerMode = systemScannerAvailable ? scannerMode : 'camera';
  const [defaultQuality, setDefaultQuality] = useState<ExportQuality>('medium');
  const [defaultDpi, setDefaultDpiState] = useState<ExportDpi>(200);

  // ScanFlow Pro & Legal modals
  const [isPro, setIsPro] = useState(monetizationService.isProUnlocked());
  const [paywallVisible, setPaywallVisible] = useState(false);
  const [restoringPurchases, setRestoringPurchases] = useState(false);
  const [legalModal, setLegalModal] = useState<{ visible: boolean; type: LegalDocType }>({
    visible: false,
    type: 'privacy',
  });
  const [whatsNewVisible, setWhatsNewVisible] = useState(false);

  useEffect(() => {
    const unsub = monetizationService.subscribe((val) => {
      setIsPro(val);
    });
    return () => unsub();
  }, []);

  const loadSecurity = useCallback(async () => {
    try {
      const cfg = await authService.getSecurityConfig();
      setAppLockEnabled(cfg.lockEnabled);
      setLockTimeout(cfg.lockTimeout);
      setHidePreview(cfg.hidePreview);
      setScreenCaptureProtection(cfg.screenCaptureProtection);
    } catch (err) {
      safeWarn('[Settings] Security settings not readable:', err);
    }
    setCaps(await authService.getCapabilities());
  }, []);

  useEffect(() => {
    async function loadDefaults() {
      const [qual, dpi, sMode] = await Promise.all([
        authService.getDefaultQuality(),
        authService.getDefaultDpi(),
        authService.getScannerMode(),
      ]);
      setDefaultQuality(qual);
      setDefaultDpiState(dpi);
      setScannerModeState(sMode);
    }
    void loadDefaults();
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadSecurity();
    }, [loadSecurity])
  );

  /** Opens the PIN dialog; resolves true when the flow completed. */
  const runPinFlow = (flow: PinFlow, delayMs = 0) =>
    new Promise<boolean>((resolve) => {
      pinFlowDone.current = resolve;
      const open = () => setPinModal((m) => ({ visible: true, flow, key: m.key + 1 }));
      if (delayMs > 0) setTimeout(open, delayMs);
      else open();
    });

  const endPinFlow = (ok: boolean) => {
    setPinModal((m) => ({ ...m, visible: false }));
    const done = pinFlowDone.current;
    pinFlowDone.current = null;
    done?.(ok);
  };

  /** Face ID / Touch ID, device passcode or ScanFlow PIN – same rules as the lock screen. */
  const verifyOwner = async (prompt: string, c: UnlockCapabilities): Promise<boolean> => {
    const result = await authService.authenticateOwner(c, {
      prompt,
      usePin: t.security.usePin,
      cancel: t.common.cancel,
    });
    if (result === 'success') return true;
    if (result === 'use-pin') return runPinFlow('verify', 250);
    if (result === 'unavailable') Alert.alert(t.security.noMethodTitle, t.security.noMethodMessage);
    return false;
  };

  const handleSetQuality = async (q: ExportQuality) => {
    setDefaultQuality(q);
    await authService.setDefaultQuality(q);
  };

  const handleSetDpi = async (d: ExportDpi) => {
    setDefaultDpiState(d);
    await authService.setDefaultDpi(d);
  };

  const handleSetScannerMode = async (m: ScannerMode) => {
    setScannerModeState(m);
    await authService.setScannerMode(m);
  };

  const handleRestorePurchases = async () => {
    setRestoringPurchases(true);
    try {
      const outcome = await monetizationService.restorePurchases();
      if (outcome.unlocked) {
        Alert.alert(t.monetization.restoreSuccessTitle, t.monetization.restoreSuccessMessage);
      } else {
        Alert.alert(t.monetization.restoreNoneTitle, t.monetization.restoreNoneMessage);
      }
    } catch {
      Alert.alert(t.common.error, t.monetization.restoreNoneMessage);
    } finally {
      setRestoringPurchases(false);
    }
  };

  const handleManageSubscriptions = () => {
    void Linking.openURL('https://apps.apple.com/account/subscriptions');
  };

  const handleToggleDevMockPro = async (val: boolean) => {
    await monetizationService.setDevMockPro(val);
    setIsPro(val);
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['left', 'right']}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.scrollContent, { paddingHorizontal: spacing.base }]}
      >
        {/* ScanFlow Pro Banner */}
        <View
          style={[
            styles.card,
            {
              backgroundColor: isPro ? colors.card : colors.primarySubdued,
              borderColor: isPro ? colors.cardBorder : colors.primary,
              borderWidth: isPro ? hairline : 1.5,
              marginTop: spacing.sm,
            },
          ]}
        >
          <View style={styles.proRow}>
            <View style={[styles.iconBox, { backgroundColor: isPro ? colors.primarySubdued : colors.primary }]}>
              <Icon name="sparkles" size={20} color={isPro ? colors.primary : colors.onPrimary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[typography.headline, { color: colors.textPrimary, fontWeight: '700' }]}>
                {isPro ? t.monetization.proActive : t.monetization.proTitle}
              </Text>
              <Text style={[typography.caption1, { color: colors.textSecondary, marginTop: 2 }]}>
                {isPro ? t.monetization.proSubtitle : t.monetization.subscribeTrial}
              </Text>
            </View>
            {!isPro && (
              <TouchableOpacity
                onPress={() => setPaywallVisible(true)}
                hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                style={[styles.proPill, { backgroundColor: colors.primary }]}
                accessibilityRole="button"
              >
                <Text style={[typography.caption1, { color: colors.onPrimary, fontWeight: '700' }]}>
                  {t.monetization.subscribeNow}
                </Text>
              </TouchableOpacity>
            )}
          </View>
          <View style={[styles.proFooter, { borderTopWidth: hairline, borderTopColor: colors.borderLight }]}>
            <TouchableOpacity
              onPress={() => void handleRestorePurchases()}
              disabled={restoringPurchases}
              hitSlop={LINK_HIT_SLOP}
              accessibilityRole="button"
            >
              {restoringPurchases ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Text style={[typography.footnote, { color: colors.primary, fontWeight: '600' }]}>
                  {t.monetization.restorePurchases}
                </Text>
              )}
            </TouchableOpacity>
            {isPro && (
              <TouchableOpacity
                onPress={handleManageSubscriptions}
                hitSlop={LINK_HIT_SLOP}
                accessibilityRole="button"
              >
                <Text style={[typography.footnote, { color: colors.textSecondary }]}>
                  {t.monetization.manageSubscription}
                </Text>
              </TouchableOpacity>
            )}
          </View>
          {__DEV__ && !monetizationService.isStoreKitAvailable && (
            <View style={[styles.toggleRow, styles.divided, { borderTopColor: colors.borderLight, marginTop: 8, paddingTop: 8 }]}>
              <Text style={[typography.caption1, { color: colors.textSecondary, flex: 1 }]}>
                {t.monetization.devMockToggle}
              </Text>
              <Switch
                value={isPro}
                onValueChange={(val) => void handleToggleDevMockPro(val)}
                trackColor={{ false: colors.border, true: colors.primary }}
              />
            </View>
          )}
        </View>

        {/* Scanner Mode */}
        <Text style={[typography.subhead, styles.sectionHeader, { color: colors.textSecondary, marginTop: spacing.lg }]}>
          {t.settings.scanner}
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <SegmentedControl
            values={[t.settings.scannerSystem, t.settings.scannerCamera]}
            selectedIndex={effectiveScannerMode === 'system' ? 0 : 1}
            enabled={systemScannerAvailable}
            appearance={isDark ? 'dark' : 'light'}
            style={styles.nativeSegment}
            onChange={(event) => {
              const nextMode: ScannerMode = event.nativeEvent.selectedSegmentIndex === 0 ? 'system' : 'camera';
              void handleSetScannerMode(nextMode);
            }}
          />
          <Text style={[typography.footnote, styles.scannerHint, { color: colors.textSecondary }]}>
            {!systemScannerAvailable
              ? t.settings.scannerUnavailable
              : effectiveScannerMode === 'system'
              ? t.settings.scannerSystemHint
              : t.settings.scannerCameraHint}
          </Text>
        </View>

        <SettingsSectionOcr />

        <SettingsSectionSecurity
          appLockEnabled={appLockEnabled}
          onAppLockEnabledChange={setAppLockEnabled}
          lockTimeout={lockTimeout}
          onLockTimeoutChange={setLockTimeout}
          hidePreview={hidePreview}
          onHidePreviewChange={setHidePreview}
          screenCaptureProtection={screenCaptureProtection}
          onScreenCaptureProtectionChange={setScreenCaptureProtection}
          caps={caps}
          onCapsChange={setCaps}
          securityBusy={securityBusy}
          onSecurityBusyChange={setSecurityBusy}
          runPinFlow={runPinFlow}
          verifyOwner={verifyOwner}
          reloadSecurity={reloadSecurity}
        />

        {/* Appearance & Language */}
        <Text style={[typography.subhead, styles.sectionHeader, { color: colors.textSecondary, marginTop: spacing.lg }]}>
          {t.settings.appearance} & {t.settings.language}
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <Text style={[typography.footnote, { color: colors.textSecondary, marginBottom: 8 }]}>
            {t.settings.appearance}
          </Text>
          <SegmentedControl
            values={[t.settings.appearanceSystem, t.settings.appearanceLight, t.settings.appearanceDark]}
            selectedIndex={(['system', 'light', 'dark'] as const).indexOf(mode)}
            appearance={isDark ? 'dark' : 'light'}
            style={styles.nativeSegment}
            onChange={(event) => {
              const value = (['system', 'light', 'dark'] as const)[event.nativeEvent.selectedSegmentIndex];
              if (value) setMode(value);
            }}
          />
          <View style={[styles.divided, { borderTopColor: colors.borderLight }]}>
            <Text style={[typography.footnote, { color: colors.textSecondary, marginBottom: 8 }]}>
              {t.settings.language}
            </Text>
            <SegmentedControl
              values={['Deutsch (Standard)', 'English']}
              selectedIndex={language === 'de' ? 0 : 1}
              appearance={isDark ? 'dark' : 'light'}
              style={styles.nativeSegment}
              onChange={(event) => setLanguage(event.nativeEvent.selectedSegmentIndex === 0 ? 'de' : 'en')}
            />
          </View>
        </View>

        {/* Default PDF Quality & Resolution */}
        <Text style={[typography.subhead, styles.sectionHeader, { color: colors.textSecondary, marginTop: spacing.lg }]}>
          {t.settings.defaultQuality} & {t.settings.defaultResolution}
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <Text style={[typography.footnote, { color: colors.textSecondary, marginBottom: 8 }]}>
            {t.settings.defaultQuality}
          </Text>
          <SegmentedControl
            values={[t.export.low, t.export.medium, t.export.high]}
            selectedIndex={(['low', 'medium', 'high'] as ExportQuality[]).indexOf(defaultQuality)}
            appearance={isDark ? 'dark' : 'light'}
            style={styles.nativeSegment}
            onChange={(event) => {
              const value = (['low', 'medium', 'high'] as ExportQuality[])[event.nativeEvent.selectedSegmentIndex];
              if (value) void handleSetQuality(value);
            }}
          />
          <View style={[styles.divided, { borderTopColor: colors.borderLight }]}>
            <Text style={[typography.footnote, { color: colors.textSecondary, marginBottom: 8 }]}>
              {t.settings.defaultResolution}
            </Text>
            <SegmentedControl
              values={EXPORT_DPI_PRESETS.map((d) => formatString(t.export.dpi, { dpi: d }))}
              selectedIndex={EXPORT_DPI_PRESETS.indexOf(defaultDpi)}
              appearance={isDark ? 'dark' : 'light'}
              style={styles.nativeSegment}
              onChange={(event) => {
                const value = EXPORT_DPI_PRESETS[event.nativeEvent.selectedSegmentIndex];
                if (value) void handleSetDpi(value);
              }}
            />
          </View>
        </View>

        <SettingsSectionBackup
          appLockEnabled={appLockEnabled}
          caps={caps}
          verifyOwner={verifyOwner}
        />

        <SettingsSectionSmartNaming />

        {/* Privacy Guarantee */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder, marginTop: spacing.lg }]}>
          <View style={styles.proRow}>
            <Icon name="checkmark.shield" size={24} color={colors.success} style={{ marginRight: 12 }} />
            <View style={{ flex: 1 }}>
              <Text style={[typography.bodyBold, { color: colors.textPrimary }]}>{t.settings.privacy}</Text>
              <Text style={[typography.caption1, { color: colors.textSecondary, marginTop: 2 }]}>
                {t.settings.privacySubtitle}
              </Text>
            </View>
          </View>
        </View>

        {/* About ("Über") */}
        <Text style={[typography.subhead, styles.sectionHeader, { color: colors.textSecondary, marginTop: spacing.lg }]}>
          {t.settings.about}
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder, marginBottom: 40 }]}>
          <View style={styles.infoRow}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>{t.settings.version}</Text>
            <Text style={[typography.bodyBold, { color: colors.textSecondary }]}>
              {Constants.expoConfig?.version ?? '2.1.0'}
            </Text>
          </View>
          <View style={[styles.infoRow, styles.rowDivided, { borderTopColor: colors.borderLight }]}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>{t.settings.developer}</Text>
            <Text style={[typography.bodyBold, { color: colors.textSecondary }]}>
              {t.settings.developerName}
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => setWhatsNewVisible(true)}
            style={[styles.linkRow, styles.rowDivided, { borderTopColor: colors.borderLight }]}
            accessibilityRole="button"
          >
            <Text style={[typography.body, { color: colors.textPrimary }]}>{t.settings.whatsNew}</Text>
            <Icon name="chevron.right" size={16} color={colors.textMuted} />
          </TouchableOpacity>
          {(
            [
              ['privacy', t.settings.privacyPolicy],
              ['terms', t.settings.termsOfService],
              ['licenses', t.settings.licenses],
            ] as const
          ).map(([docType, label]) => (
            <TouchableOpacity
              key={docType}
              onPress={() => setLegalModal({ visible: true, type: docType })}
              style={[styles.linkRow, styles.rowDivided, { borderTopColor: colors.borderLight }]}
              accessibilityRole="button"
            >
              <Text style={[typography.body, { color: colors.textPrimary }]}>{label}</Text>
              <Icon name="chevron.right" size={16} color={colors.textMuted} />
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>

      <PinSetupModal
        visible={pinModal.visible}
        modalKey={pinModal.key}
        flow={pinModal.flow}
        onClose={() => endPinFlow(false)}
        onSuccess={() => endPinFlow(true)}
      />

      <PaywallModal
        visible={paywallVisible}
        onClose={() => setPaywallVisible(false)}
        onSuccess={() => setIsPro(monetizationService.isProUnlocked())}
      />

      <LegalModal
        visible={legalModal.visible}
        type={legalModal.type}
        onClose={() => setLegalModal((prev) => ({ ...prev, visible: false }))}
      />

      <OnboardingModal
        visible={whatsNewVisible}
        mode="whats_new"
        onClose={() => setWhatsNewVisible(false)}
      />
    </SafeAreaView>
  );
}

const CARD_RADIUS = radius.lg;
const CARD_PADDING = 14;
const NESTED_RADIUS = concentric(CARD_RADIUS, CARD_PADDING);

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { paddingTop: 8 },
  sectionHeader: { marginBottom: 8, paddingLeft: 4, fontWeight: '500' },
  card: { ...corner(CARD_RADIUS), borderWidth: hairline, padding: CARD_PADDING },
  nativeSegment: { minHeight: 44 },
  scannerHint: { marginTop: 10, paddingHorizontal: 2 },
  toggleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  proRow: { flexDirection: 'row', alignItems: 'center' },
  proPill: { height: 32, ...capsule(32), paddingHorizontal: 12, justifyContent: 'center', alignItems: 'center' },
  proFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, paddingTop: 10 },
  iconBox: { width: 36, height: 36, ...corner(NESTED_RADIUS), alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  divided: { borderTopWidth: hairline, marginTop: 12, paddingTop: 12 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  linkRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 },
  rowDivided: { borderTopWidth: hairline, marginTop: 10, paddingTop: 10 },
});
