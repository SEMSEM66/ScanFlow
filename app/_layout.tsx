import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, ActivityIndicator, StyleSheet, Platform, Alert, AppState } from 'react-native';
import * as Linking from 'expo-linking';
import { Stack, ThemeProvider as NavigationThemeProvider, DefaultTheme, DarkTheme, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { ThemeProvider, useTheme } from '../src/theme';
import { I18nProvider, useTranslation } from '../src/i18n';
import { AppLockOverlay, useAppLock } from '../src/components/AppLockOverlay';
import {
  OnboardingModal,
  loadOnboardingPromptMode,
  markOnboardingVersionSeen,
} from '../src/components/OnboardingModal';
import { ScannerProvider, useScanner } from '../src/components/ScannerProvider';
import { getDatabase } from '../src/db/database';
import { storageService } from '../src/services/StorageService';
import { documentRepository } from '../src/services/DocumentRepository';
import { ocrService } from '../src/services/OcrService';
import { pdfToolkitService } from '../src/services/PdfToolkitService';
import { quickActionService, type QuickActionItem } from '../src/services/QuickActionService';
import { monetizationService } from '../src/services/MonetizationService';
import { setEntitlementMode } from '../src/entitlements';
import { isSafeIncomingFileUrl } from '../src/security/pathGuard';
import { imagePipeline } from '../src/services/ImagePipelineService';
import { shouldSuppressOnboardingOnLaunch } from '../src/utils/onboardingState';
import { safeError, safeWarn } from '../src/utils/safeLog';

function QuickActionsHandler() {
  const { scan } = useScanner();
  const router = useRouter();
  const { t } = useTranslation();
  const { isLocked } = useAppLock();
  const isLockedRef = useRef(isLocked);
  useEffect(() => {
    isLockedRef.current = isLocked;
  }, [isLocked]);
  const handledActionRef = useRef<string | null>(null);
  const bufferedActionRef = useRef<QuickActionItem | null>(null);
  const initialActionHandledRef = useRef(false);

  // Clear buffered quick action if app backgrounds while still locked
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background' && isLockedRef.current) {
        bufferedActionRef.current = null;
      }
    });
    return () => sub.remove();
  }, []);

  // Execute buffered action 1 animation frame after unlock
  useEffect(() => {
    if (!isLocked && bufferedActionRef.current) {
      const action = bufferedActionRef.current;
      bufferedActionRef.current = null;
      requestAnimationFrame(() => {
        if (action.id === 'scan') {
          void scan();
        } else if (action.id === 'search') {
          router.push('/search' as never);
        }
      });
    }
  }, [isLocked, scan, router]);

  useEffect(() => {
    void quickActionService.setActions([
      {
        id: 'scan',
        title: t.quickActions.scanDocument,
        icon: 'capturePhoto',
      },
      {
        id: 'search',
        title: t.quickActions.search,
        icon: 'search',
      },
    ]);

    const handleAction = (action: QuickActionItem) => {
      if (!action) return;
      const key = `${action.id}-${Date.now()}`;
      if (handledActionRef.current === key) return;
      handledActionRef.current = key;

      if (isLockedRef.current) {
        bufferedActionRef.current = action;
        return;
      }

      if (action.id === 'scan') {
        void scan();
      } else if (action.id === 'search') {
        router.push('/search' as never);
      }
    };

    if (!initialActionHandledRef.current) {
      initialActionHandledRef.current = true;
      const initial = quickActionService.getInitial();
      if (initial) {
        handleAction(initial);
      }
    }

    const sub = quickActionService.addListener(handleAction);
    return () => {
      sub.remove();
    };
  }, [scan, router, t]);

  return null;
}

function RootNavigation() {
  const { colors, isDark } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const { isLocked } = useAppLock();
  const isLockedRef = useRef(isLocked);
  useEffect(() => {
    isLockedRef.current = isLocked;
  }, [isLocked]);
  const [isReady, setIsReady] = useState(false);
  const [onboardingMode, setOnboardingMode] = useState<'onboarding' | 'whats_new' | null>(null);
  const [onboardingVisible, setOnboardingVisible] = useState(false);
  const onboardingCheckedRef = useRef(false);
  const lastHandledUrlRef = useRef<string | null>(null);
  const bufferedUrlRef = useRef<string | null>(null);
  const initialUrlHandledRef = useRef(false);

  useEffect(() => {
    async function initApp() {
      try {
        // Parallelize cold startup I/O (getDatabase, storage directory, cache cleanup, monetization init)
        await Promise.all([
          getDatabase(),
          storageService.initStorageDirectory(),
          storageService.clearCaches(),
          monetizationService.init(),
        ]);
        setEntitlementMode(monetizationService.isProUnlocked() ? 'pro' : 'free');
        // Text recognition of new / changed pages in the background (installed app only)
        ocrService.start();
      } catch (err) {
        safeError('[ScanFlow] Initialization error:', err);
      } finally {
        setIsReady(true);
        // Purge expired documents from 30-day Trash in background off the critical path
        void documentRepository.purgeExpiredTrash().catch((err) => {
          safeWarn('[ScanFlow] Purge trash error:', err);
        });
        // Prune orphaned preview renders in background off the critical path
        void (async () => {
          try {
            const db = await getDatabase();
            const [pageRows, docRows] = await Promise.all([
              db.getAllAsync<{ preview_uri: string | null }>(
                'SELECT preview_uri FROM pages WHERE preview_uri IS NOT NULL'
              ),
              db.getAllAsync<{ thumbnail_uri: string | null }>(
                'SELECT thumbnail_uri FROM documents WHERE thumbnail_uri IS NOT NULL'
              ),
            ]);
            const activeUris = new Set<string>();
            for (const row of pageRows) {
              if (row.preview_uri) activeUris.add(row.preview_uri);
            }
            for (const row of docRows) {
              if (row.thumbnail_uri) activeUris.add(row.thumbnail_uri);
            }
            await storageService.pruneOrphanRenders(activeUris);
          } catch (err) {
            safeWarn('[ScanFlow] Prune orphan renders error:', err);
          }
        })();
      }
    }
    initApp();

    const unsub = monetizationService.subscribe((isPro) => {
      setEntitlementMode(isPro ? 'pro' : 'free');
    });
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        void imagePipeline.releaseMemory();
      }
    });
    return () => {
      unsub();
      appStateSub.remove();
    };
  }, []);

  const processIncomingUrl = useCallback(
    async (url: string | null) => {
      if (!url || !isSafeIncomingFileUrl(url)) return;
      if (lastHandledUrlRef.current === url) return;

      if (isLockedRef.current) {
        bufferedUrlRef.current = url;
        return;
      }

      lastHandledUrlRef.current = url;
      try {
        const outcome = await pdfToolkitService.handleIncomingUrl(url, {
          defaultTitle: t.library.title,
        });
        if (!outcome) return;
        if (outcome.status === 'saved') {
          router.push(`/document/${outcome.documentId}` as any);
        } else if (outcome.status === 'unavailable') {
          Alert.alert(t.library.importPdfUnavailableTitle, t.library.importPdfUnavailableMessage);
        } else if (outcome.status === 'locked') {
          Alert.alert(t.library.importPdfLockedTitle, t.library.importPdfLockedMessage);
        } else if (outcome.status === 'failed') {
          Alert.alert(t.common.error, t.library.importPdfFailed);
        }
      } finally {
        lastHandledUrlRef.current = null;
      }
    },
    [router, t]
  );

  // Handle "Open in ScanFlow" incoming file:// URLs (PDFs and images from Files / Share Sheet)
  useEffect(() => {
    if (!isReady) return;

    if (!initialUrlHandledRef.current) {
      initialUrlHandledRef.current = true;
      void Linking.getInitialURL().then(processIncomingUrl);
    }
    const sub = Linking.addEventListener('url', (event) => {
      void processIncomingUrl(event.url);
    });
    return () => {
      sub.remove();
    };
  }, [isReady, processIncomingUrl]);

  // Execute buffered URL 1 animation frame after unlock
  useEffect(() => {
    if (!isLocked && bufferedUrlRef.current) {
      const url = bufferedUrlRef.current;
      bufferedUrlRef.current = null;
      requestAnimationFrame(() => {
        void processIncomingUrl(url);
      });
    }
  }, [isLocked, processIncomingUrl]);

  // Present First-Run Onboarding / What's New only after initialization settles AND App Lock is unlocked
  useEffect(() => {
    if (!isReady || isLocked || onboardingCheckedRef.current) return;
    onboardingCheckedRef.current = true;
    let active = true;
    void (async () => {
      const [initialUrl, mode] = await Promise.all([
        Linking.getInitialURL().catch(() => null),
        loadOnboardingPromptMode(),
      ]);
      if (!active) return;
      const hasPendingUrl =
        Boolean(bufferedUrlRef.current) ||
        Boolean(initialUrl && isSafeIncomingFileUrl(initialUrl));
      const hasPendingQuickAction = Boolean(quickActionService.getInitial());
      if (shouldSuppressOnboardingOnLaunch({ hasPendingUrl, hasPendingQuickAction })) {
        return;
      }
      if (mode !== 'none') {
        setOnboardingMode(mode);
        setOnboardingVisible(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [isReady, isLocked]);

  const handleCloseOnboarding = useCallback(() => {
    setOnboardingVisible(false);
    void markOnboardingVersionSeen();
  }, []);

  if (!isReady) {
    return (
      <View style={[styles.loadingContainer, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  const sheetBackground =
    Platform.OS === 'ios' && parseInt(String(Platform.Version), 10) >= 26
      ? 'transparent'
      : colors.surface;
  const sheetOptions = {
    presentation: 'formSheet' as const,
    sheetGrabberVisible: true,
    sheetExpandsWhenScrolledToEdge: true,
    contentStyle: { backgroundColor: sheetBackground },
  };

  return (
    <>
      <QuickActionsHandler />
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <NavigationThemeProvider
        value={{
          ...(isDark ? DarkTheme : DefaultTheme),
          colors: {
            ...(isDark ? DarkTheme : DefaultTheme).colors,
            background: colors.background,
            card: colors.surface,
            text: colors.textPrimary,
            border: colors.border,
            primary: colors.primary,
          },
        }}
      >
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.background },
            animation: 'slide_from_right',
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false, title: t.library.title }} />
          <Stack.Screen
            name="search"
            options={{
              headerShown: true,
              title: t.search.title,
              headerTransparent: false,
              headerTintColor: colors.primary,
              headerStyle: { backgroundColor: colors.background },
              headerTitleStyle: { color: colors.textPrimary },
            }}
          />
          <Stack.Screen
            name="sheets/adjust"
            options={{ ...sheetOptions, sheetAllowedDetents: [0.75, 1] }}
          />
          <Stack.Screen
            name="sheets/export"
            options={{ ...sheetOptions, sheetAllowedDetents: [0.85, 1] }}
          />
          <Stack.Screen
            name="sheets/move"
            options={{ ...sheetOptions, sheetAllowedDetents: [0.5, 1] }}
          />
          <Stack.Screen
            name="sheets/text"
            options={{ ...sheetOptions, sheetAllowedDetents: [0.5, 1] }}
          />
          <Stack.Screen
            name="scan"
            options={{
              presentation: 'fullScreenModal',
              headerShown: true,
              title: t.scan.title,
              headerTransparent: false,
              headerStyle: { backgroundColor: '#000000' },
              headerTintColor: '#FFFFFF',
              headerTitleStyle: { color: '#FFFFFF' },
            }}
          />
          <Stack.Screen
            name="crop"
            options={{
              presentation: 'fullScreenModal',
              headerShown: true,
              title: t.crop.title,
              headerTransparent: false,
              headerStyle: { backgroundColor: '#101114' },
              headerTintColor: '#FFFFFF',
              headerTitleStyle: { color: '#FFFFFF' },
            }}
          />
          <Stack.Screen
            name="document/[id]"
            options={{
              headerShown: true,
              title: t.filters.title,
              headerTransparent: false,
              headerTintColor: colors.primary,
              headerStyle: { backgroundColor: colors.background },
              headerTitleStyle: { color: colors.textPrimary },
            }}
          />
        </Stack>
      </NavigationThemeProvider>
      {onboardingMode && !isLocked ? (
        <OnboardingModal
          visible={onboardingVisible}
          mode={onboardingMode}
          onClose={handleCloseOnboarding}
        />
      ) : null}
    </>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <I18nProvider>
            <AppLockOverlay>
              <ScannerProvider>
                <RootNavigation />
              </ScannerProvider>
            </AppLockOverlay>
          </I18nProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
