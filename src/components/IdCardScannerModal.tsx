import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Icon } from './ui/Icon';
import { Button } from './ui/Button';
import { capsule, concentric, corner, hairline, radius, useTheme } from '../theme';
import { useTranslation } from '../i18n';
import { formatIdCardWatermark, ID1_ASPECT } from '../imaging/idCard';
import { safeError } from '../utils/safeLog';
import type { PageAnnotation, Quad } from '../types';
import {
  documentRepository,
  documentScanner,
  imagePipeline,
  ocrService,
  saveScan,
  storageService,
} from '../services';

interface CapturedSide {
  originalUri: string;
  proxyUri: string;
  corners: Quad | null;
}

interface IdCardScannerModalProps {
  visible: boolean;
  onClose: () => void;
  onCreated: (documentId: string) => void;
  onDismiss?: () => void;
}

const cleanupSideFiles = async (side: CapturedSide | null) => {
  if (!side) return;
  try {
    if (side.originalUri) await storageService.deleteFile(side.originalUri);
  } catch {
    // ignore
  }
  try {
    if (side.proxyUri && side.proxyUri !== side.originalUri) {
      await storageService.deleteFile(side.proxyUri);
    }
  } catch {
    // ignore
  }
};

export const IdCardScannerModal: React.FC<IdCardScannerModalProps> = ({
  visible,
  onClose,
  onCreated,
  onDismiss,
}) => {
  const { colors, typography, spacing } = useTheme();
  const { t, language, formatString } = useTranslation();

  const [front, setFront] = useState<CapturedSide | null>(null);
  const [back, setBack] = useState<CapturedSide | null>(null);
  const [watermarkEnabled, setWatermarkEnabled] = useState(true);
  const [purpose, setPurpose] = useState('');
  const [busy, setBusy] = useState(false);

  const frontRef = useRef<CapturedSide | null>(null);
  const backRef = useRef<CapturedSide | null>(null);
  const busyRef = useRef(false);
  const committedRef = useRef(false);

  useEffect(() => {
    frontRef.current = front;
  }, [front]);

  useEffect(() => {
    backRef.current = back;
  }, [back]);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    if (!visible && !committedRef.current && !busyRef.current) {
      const f = frontRef.current;
      const b = backRef.current;
      frontRef.current = null;
      backRef.current = null;
      setFront(null);
      setBack(null);
      void Promise.all([cleanupSideFiles(f), cleanupSideFiles(b)]);
    }
    if (visible) {
      committedRef.current = false;
    }
  }, [visible]);

  useEffect(() => {
    return () => {
      if (!committedRef.current) {
        const f = frontRef.current;
        const b = backRef.current;
        void Promise.all([cleanupSideFiles(f), cleanupSideFiles(b)]);
      }
    };
  }, []);

  const dateStr = new Date().toLocaleDateString(language === 'de' ? 'de-DE' : 'en-US', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const watermarkText = formatIdCardWatermark(purpose, dateStr, language);

  const purposePresets = [
    { key: 'presetBank', label: t.idCard.presetBank },
    { key: 'presetLease', label: t.idCard.presetLease },
    { key: 'presetMobile', label: t.idCard.presetMobile },
    { key: 'presetEmployer', label: t.idCard.presetEmployer },
    { key: 'presetAuthority', label: t.idCard.presetAuthority },
  ];

  const handleClose = async () => {
    if (busy) return;
    const f = front;
    const b = back;
    setFront(null);
    setBack(null);
    await Promise.all([cleanupSideFiles(f), cleanupSideFiles(b)]);
    onClose();
  };

  const importSideUri = async (uri: string, detect: boolean): Promise<CapturedSide> => {
    const imported = await imagePipeline.importImage(uri, { detect });
    return {
      originalUri: imported.originalUri,
      proxyUri: imported.proxyUri,
      corners: imported.detection?.corners ?? null,
    };
  };

  const handleCaptureCamera = async (targetSide: 'front' | 'back') => {
    if (busy) return;
    setBusy(true);
    let scannedPages: string[] | null = null;
    let cameraTempUri: string | null = null;
    try {
      const access = await documentScanner.ensureCameraAccess();
      if (access !== 'granted') {
        Alert.alert(
          t.scan.cameraPermissionTitle,
          t.scan.cameraPermissionMessage,
          access === 'blocked'
            ? [
                { text: t.common.cancel, style: 'cancel' },
                { text: t.scan.openSettings, onPress: () => void Linking.openSettings() },
              ]
            : [{ text: t.common.ok }]
        );
        return;
      }

      if (documentScanner.isSystemScannerAvailable()) {
        scannedPages = await documentScanner.scan();
        if (!scannedPages || scannedPages.length === 0) return;
        const firstSide = await importSideUri(scannedPages[0], false);
        if (targetSide === 'front') {
          if (front) void cleanupSideFiles(front);
          setFront(firstSide);
          if (scannedPages.length >= 2 && !back) {
            const secondSide = await importSideUri(scannedPages[1], false);
            setBack(secondSide);
          }
        } else {
          if (back) void cleanupSideFiles(back);
          setBack(firstSide);
        }
        return;
      }

      const shot = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 0.95,
      });
      if (shot.canceled || !shot.assets?.[0]?.uri) return;
      cameraTempUri = shot.assets[0].uri;
      const side = await importSideUri(cameraTempUri, true);
      if (targetSide === 'front') {
        if (front) void cleanupSideFiles(front);
        setFront(side);
      } else {
        if (back) void cleanupSideFiles(back);
        setBack(side);
      }
    } catch (err) {
      safeError('[IdCardScannerModal] capture failed:', err);
      Alert.alert(t.common.error, t.scan.captureFailed);
    } finally {
      if (scannedPages) {
        for (const p of scannedPages) {
          await storageService.deleteTempFile(p).catch(() => {});
        }
      }
      if (cameraTempUri) {
        await storageService.deleteTempFile(cameraTempUri).catch(() => {});
      }
      setBusy(false);
    }
  };

  const handlePickPhoto = async (targetSide: 'front' | 'back') => {
    if (busy) return;
    setBusy(true);
    let photoTempUri: string | null = null;
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(t.scan.photoPermissionTitle, t.scan.photoPermissionMessage);
        return;
      }
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: false,
        quality: 0.95,
      });
      if (picked.canceled || !picked.assets?.[0]?.uri) return;
      photoTempUri = picked.assets[0].uri;
      const side = await importSideUri(photoTempUri, true);
      if (targetSide === 'front') {
        if (front) void cleanupSideFiles(front);
        setFront(side);
      } else {
        if (back) void cleanupSideFiles(back);
        setBack(side);
      }
    } catch (err) {
      safeError('[IdCardScannerModal] photo pick failed:', err);
      Alert.alert(t.common.error, t.scan.importFailed);
    } finally {
      if (photoTempUri) {
        await storageService.deleteTempFile(photoTempUri).catch(() => {});
      }
      setBusy(false);
    }
  };

  const handleCreateIdCardDocument = async () => {
    if (!front || !back || busy) {
      Alert.alert(t.idCard.title, t.idCard.needBothSides);
      return;
    }
    setBusy(true);
    let composedTempUri: string | null = null;
    const f = front;
    const b = back;
    try {
      composedTempUri = await imagePipeline.composeIdCardSheet(
        f.originalUri,
        f.corners,
        b.originalUri,
        b.corners,
        300
      );

      const docTitle = formatString(t.idCard.defaultDocTitle, { date: dateStr });
      const saved = await saveScan({
        uris: [composedTempUri],
        detect: false,
        defaultFilter: 'original',
        title: docTitle,
      });

      if (saved.pageIds.length > 0) {
        const pageId = saved.pageIds[0];
        const annotations: PageAnnotation[] = watermarkEnabled
          ? [
              {
                id: 'wm_idcard',
                type: 'text',
                x: 0.14,
                y: 0.46,
                width: 0.72,
                height: 0.08,
                rotation: -28,
                color: '#C81E2B',
                opacity: 0.32,
                text: watermarkText,
              },
            ]
          : [];
        await documentRepository.updatePage(pageId, {
          pageFormat: 'a4',
          annotations,
        });
      }

      ocrService.kick(400);

      committedRef.current = true;
      // Clean up temporary side images from disk only after successful creation
      await Promise.all([cleanupSideFiles(f), cleanupSideFiles(b)]);

      setFront(null);
      setBack(null);
      setPurpose('');
      onCreated(saved.documentId);
    } catch (err) {
      safeError('[IdCardScannerModal] create failed:', err);
      Alert.alert(t.common.error, t.scan.saveFailed);
    } finally {
      if (composedTempUri) {
        await storageService.deleteTempFile(composedTempUri);
      }
      setBusy(false);
    }
  };

  const renderSideCard = (label: string, side: CapturedSide | null, target: 'front' | 'back') => (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.card,
          borderColor: side ? colors.primary : colors.cardBorder,
          marginBottom: spacing.base,
        },
      ]}
    >
      <View style={styles.sideHeader}>
        <Text style={[typography.headline, { color: colors.textPrimary, flex: 1 }]}>{label}</Text>
        <View
          style={[
            styles.badge,
            { backgroundColor: side ? colors.primarySubdued : colors.surfaceSubdued },
          ]}
        >
          <Icon
            name={side ? 'checkmark.circle.fill' : 'creditcard'}
            size={13}
            color={side ? colors.primary : colors.textMuted}
          />
          <Text
            style={[
              typography.caption2,
              {
                color: side ? colors.primary : colors.textMuted,
                fontWeight: '600',
                marginLeft: 5,
              },
            ]}
          >
            {side ? t.idCard.readyBadge : t.idCard.missingBadge}
          </Text>
        </View>
      </View>

      {side ? (
        <View style={[styles.previewWrap, { borderColor: colors.borderLight }]}>
          <Image source={{ uri: side.proxyUri }} style={styles.previewImage} resizeMode="cover" />
          {watermarkEnabled ? (
            <View style={styles.watermarkOverlay} pointerEvents="none">
              <Text numberOfLines={1} style={styles.watermarkOverlayText}>
                {watermarkText}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={styles.sideActions}>
        <TouchableOpacity
          activeOpacity={0.75}
          disabled={busy}
          onPress={() => void handleCaptureCamera(target)}
          style={[styles.sideBtn, { backgroundColor: colors.primary }]}
        >
          <Icon name="camera" size={16} color="#FFFFFF" />
          <Text style={[typography.footnote, { color: '#FFFFFF', fontWeight: '600', marginLeft: 6 }]}>
            {side ? t.idCard.replaceSide : t.idCard.captureCamera}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          activeOpacity={0.75}
          disabled={busy}
          onPress={() => void handlePickPhoto(target)}
          style={[
            styles.sideBtn,
            { backgroundColor: colors.surfaceSubdued, borderColor: colors.borderLight, borderWidth: hairline },
          ]}
        >
          <Icon name="photo.on.rectangle" size={16} color={colors.textPrimary} />
          <Text style={[typography.footnote, { color: colors.textPrimary, fontWeight: '600', marginLeft: 6 }]}>
            {t.idCard.pickPhoto}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onDismiss={onDismiss}
      onRequestClose={() => {
        if (!busy) void handleClose();
      }}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.container, { backgroundColor: colors.background }]}
      >
        <View style={[styles.header, { borderBottomColor: colors.borderLight }]}>
          <TouchableOpacity disabled={busy} onPress={() => void handleClose()} style={styles.headerBtn}>
            <Text style={[typography.body, { color: colors.primary }]}>{t.common.cancel}</Text>
          </TouchableOpacity>
          <Text style={[typography.headline, styles.headerTitle, { color: colors.textPrimary }]}>
            {t.idCard.title}
          </Text>
          <View style={styles.headerBtn} />
        </View>

        <ScrollView contentContainerStyle={{ padding: spacing.base, paddingBottom: 48 }}>
          <Text style={[typography.footnote, { color: colors.textSecondary, marginBottom: spacing.base }]}>
            {t.idCard.subtitle}
          </Text>

          {renderSideCard(t.idCard.frontSide, front, 'front')}
          {renderSideCard(t.idCard.backSide, back, 'back')}

          {/* Optional Purpose Watermark */}
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={styles.watermarkRow}>
              <Text style={[typography.bodyBold, { color: colors.textPrimary, flex: 1 }]}>
                {t.idCard.watermarkToggle}
              </Text>
              <Switch
                value={watermarkEnabled}
                onValueChange={setWatermarkEnabled}
                trackColor={{ false: colors.border, true: colors.primary }}
              />
            </View>
            {watermarkEnabled ? (
              <View style={{ marginTop: 12 }}>
                <Text style={[typography.caption1, { color: colors.textSecondary, marginBottom: 6 }]}>
                  {t.idCard.watermarkPurposeLabel}
                </Text>

                {/* Purpose Presets */}
                <View style={styles.presetWrap}>
                  {purposePresets.map((p) => {
                    const isSelected = purpose === p.label;
                    return (
                      <TouchableOpacity
                        key={p.key}
                        activeOpacity={0.75}
                        hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
                        onPress={() => setPurpose(isSelected ? '' : p.label)}
                        style={[
                          styles.presetChip,
                          {
                            backgroundColor: isSelected ? colors.primarySubdued : colors.surfaceSubdued,
                            borderColor: isSelected ? colors.primary : colors.borderLight,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            typography.caption1,
                            {
                              color: isSelected ? colors.primary : colors.textPrimary,
                              fontWeight: isSelected ? '700' : '500',
                            },
                          ]}
                        >
                          {p.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <TextInput
                  value={purpose}
                  onChangeText={setPurpose}
                  placeholder={t.idCard.watermarkPurposePlaceholder}
                  placeholderTextColor={colors.textMuted}
                  style={[
                    typography.body,
                    styles.input,
                    {
                      color: colors.textPrimary,
                      backgroundColor: colors.surfaceSubdued,
                      borderColor: colors.borderLight,
                      marginTop: 8,
                    },
                  ]}
                />
                <Text style={[typography.caption2, { color: colors.textSecondary, marginTop: 8 }]}>
                  {formatString(t.idCard.watermarkPreview, { text: watermarkText })}
                </Text>
              </View>
            ) : null}
          </View>

          <Button
            icon="doc.badge.plus"
            title={busy ? t.idCard.creating : t.idCard.createDocumentButton}
            disabled={!front || !back || busy}
            onPress={() => void handleCreateIdCardDocument()}
            style={{ marginTop: spacing.lg }}
          />
          {busy ? (
            <ActivityIndicator size="small" color={colors.primary} style={{ marginTop: 12 }} />
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const CARD_RADIUS = radius.lg;
const CARD_PADDING = 14;
const INNER_RADIUS = concentric(CARD_RADIUS, CARD_PADDING);

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: hairline,
  },
  headerBtn: {
    width: 84,
    minHeight: 36,
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
  },
  card: {
    ...corner(CARD_RADIUS),
    borderWidth: hairline,
    padding: CARD_PADDING,
  },
  sideHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 9,
    paddingVertical: 4,
    ...capsule(24),
  },
  previewWrap: {
    width: '100%',
    aspectRatio: ID1_ASPECT,
    ...corner(INNER_RADIUS),
    overflow: 'hidden',
    borderWidth: hairline,
    marginBottom: 10,
  },
  previewImage: {
    width: '100%',
    height: '100%',
  },
  watermarkOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  watermarkOverlayText: {
    transform: [{ rotate: '-25deg' }],
    color: 'rgba(200, 30, 43, 0.45)',
    fontWeight: '700',
    fontSize: 14,
    textAlign: 'center',
    letterSpacing: 0.5,
  },
  sideActions: {
    flexDirection: 'row',
    gap: 10,
  },
  sideBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 10,
    ...corner(INNER_RADIUS),
  },
  watermarkRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  presetWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
    marginBottom: 4,
  },
  presetChip: {
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 12,
    borderWidth: hairline,
    ...capsule(44),
  },
  input: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: hairline,
    ...corner(radius.sm),
  },
});
