import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { ExportModal } from '../../src/components/ExportModal';
import { useTranslation } from '../../src/i18n';
import { documentRepository, exportService, ocrService } from '../../src/services';
import { useTheme } from '../../src/theme';
import type { Document, DocumentPage, ExportDpi, ExportFormat, ExportQuality } from '../../src/types';
import type { MailSizePreset, PdfPageNumberOptions } from '../../src/imaging/pdf';
import { safeError } from '../../src/utils/safeLog';

/** Generates a file while the native sheet remains visible, then presents iOS sharing above it. */
export default function ExportSheet() {
  const { documentId, pageIndex } = useLocalSearchParams<{ documentId: string; pageIndex: string }>();
  const router = useRouter();
  const navigation = useNavigation();
  const { colors, typography } = useTheme();
  const { t } = useTranslation();
  const [data, setData] = useState<{ document: Document; pages: DocumentPage[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const running = useRef(false);
  const mounted = useRef(true);

  useLayoutEffect(() => { navigation.setOptions({ gestureEnabled: !busy }); }, [busy, navigation]);

  useEffect(() => {
    mounted.current = true;
    (async () => {
      try {
        const result = await documentRepository.getById(documentId);
        if (!mounted.current) return;
        if (!result || result.pages.length === 0) {
          Alert.alert(
            t.common.error,
            t.common.notFound,
            [{ text: t.common.ok, onPress: () => { if (mounted.current) router.back(); } }],
            { cancelable: false }
          );
          return;
        }
        setData(result);
      } catch (error) {
        safeError('[ExportSheet] load failed:', error);
        if (mounted.current) {
          Alert.alert(
            t.common.error,
            t.export.failed,
            [{ text: t.common.ok, onPress: () => { if (mounted.current) router.back(); } }],
            { cancelable: false }
          );
        }
      }
    })();
    return () => { mounted.current = false; };
  }, [documentId, router, t]);

  const share = async (
    format: ExportFormat,
    quality: ExportQuality,
    dpi: ExportDpi,
    watermark?: string,
    password?: string,
    fileName?: string,
    pageIndices?: number[],
    mailPreset?: MailSizePreset,
    pageNumbers?: PdfPageNumberOptions
  ) => {
    if (!data || running.current) return;
    running.current = true;
    setBusy(true);

    const pagesToExport =
      pageIndices && pageIndices.length > 0
        ? pageIndices.map((i) => data.pages[i]).filter(Boolean)
        : data.pages;
    const exportTitle = fileName?.trim() || data.document.title;
    const isMultiJpg = format === 'jpg' && pagesToExport.length > 1;

    setProgress({ current: 0, total: pagesToExport.length });
    const onProgress = (current: number, total: number) => {
      if (mounted.current) setProgress({ current, total });
    };

    let uri: string;
    const resumeOcr = ocrService.hold();
    try {
      if (format === 'pdf') {
        uri = await exportService.generatePdf(exportTitle, pagesToExport, {
          dpi,
          quality,
          watermark,
          pageNumbers,
          password,
          onProgress,
          mailPreset,
          textForPage: (page) => ocrService.linesForExport(page),
        });
      } else if (format === 'docx') {
        uri = await exportService.generateDocx(
          exportTitle,
          pagesToExport,
          {
            dpi,
            quality,
            onProgress,
            textForPage: (page) => ocrService.linesForWordExport(page),
          },
          t.export.docxEmptyPageNote
        );
      } else if (isMultiJpg) {
        uri = await exportService.generateMultiJpgZip(exportTitle, pagesToExport, {
          dpi,
          quality,
          onProgress,
        });
      } else {
        const singlePage = pagesToExport[0] ?? data.pages[0];
        const singleIdx = singlePage.pageNumber - 1;
        uri = await exportService.generateJpg(exportTitle, singlePage, singleIdx, {
          dpi,
          quality,
          onProgress,
        });
      }
    } catch (error) {
      safeError('[ExportSheet] export failed:', error);
      running.current = false;
      if (mounted.current) {
        setBusy(false);
        setProgress(null);
        Alert.alert(t.common.error, t.export.failed);
      }
      return;
    } finally {
      resumeOcr();
    }

    try {
      if (!mounted.current) {
        await exportService.discardExport(uri);
        return;
      }
      const shareFormat = isMultiJpg ? 'zip' : format;
      await exportService.shareDocument(uri, shareFormat, t.export.shareTitle);
      if (mounted.current) router.back();
    } catch (error) {
      safeError('[ExportSheet] sharing failed:', error);
      if (mounted.current) Alert.alert(t.common.error, t.export.failed);
    } finally {
      running.current = false;
      if (mounted.current) {
        setBusy(false);
        setProgress(null);
      }
    }
  };

  if (!data) return <View style={styles.loading}><ActivityIndicator color={colors.primary} /></View>;

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets={true}
    >
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} disabled={busy} style={styles.headerButton}>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={[typography.body, { color: colors.primary, opacity: busy ? 0.4 : 1 }]}>{t.common.cancel}</Text>
        </TouchableOpacity>
        <Text numberOfLines={1} style={[typography.headline, styles.headerTitle, { color: colors.textPrimary }]}>{t.export.title}</Text>
        <View style={styles.headerButton} />
      </View>
      <ExportModal
        documentTitle={data.document.title}
        pageCount={data.pages.length}
        currentPageIndex={Number(pageIndex) || 0}
        pageFilters={data.pages.map((p) => p.filter)}
        onShare={share}
        isGenerating={busy}
        progress={progress}
      />
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  loading: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 20 },
  headerButton: { minWidth: 96, minHeight: 44, justifyContent: 'center' },
  headerTitle: { flex: 1, textAlign: 'center' },
});
