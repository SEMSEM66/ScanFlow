import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Share, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { capsule, corner, hairline, radius, useTheme } from '../theme';
import { Button, Card, Chip, Icon } from './ui';
import { useTranslation } from '../i18n';
import { isUnlocked } from '../entitlements';
import { documentRepository } from '../services/DocumentRepository';
import { ocrService } from '../services/OcrService';
import { documentText, normalizeForSearch } from '../ocr/text';
import type { PageTextRecord } from '../ocr/types';
import type { Document, DocumentPage } from '../types';
import { haptics } from '../utils/haptics';
import {
  extractInvoiceData,
  hasDetectedInvoiceData,
} from '../utils/invoiceExtractor';
import { safeWarn } from '../utils/safeLog';

interface DocumentTextModalProps {
  document: Pick<Document, 'id' | 'title'> | null;
  onClose: () => void;
}

/** Recognized text of a document, page by page – selectable, copy per page or all, share. */
export const DocumentTextModal: React.FC<DocumentTextModalProps> = ({ document, onClose }) => {
  const { colors, typography } = useTheme();
  const { t, formatString } = useTranslation();
  const [pages, setPages] = useState<DocumentPage[]>([]);
  const [texts, setTexts] = useState<Map<string, PageTextRecord>>(new Map());
  const [enabled, setEnabled] = useState(true);
  // id of the document whose data is shown (spinner until the first load of a document)
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [filterState, setFilterState] = useState<{ docId: string | null; query: string }>({ docId: null, query: '' });
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const available = ocrService.available;
  const docId = document?.id ?? null;
  const loaded = docId !== null && loadedFor === docId;
  const filterQuery = filterState.docId === docId ? filterState.query : '';
  const setFilterQuery = (q: string) => setFilterState({ docId, query: q });

  // Load on mount; reload whenever a page of this document was recognized
  useEffect(() => {
    if (!docId) return;
    let active = true;
    const load = async () => {
      try {
        const data = await documentRepository.getById(docId);
        const list = data?.pages ?? [];
        const [map, on] = await Promise.all([ocrService.textForDocument(docId, list), ocrService.isEnabled()]);
        if (!active) return;
        setPages(list);
        setTexts(map);
        setEnabled(on);
      } catch (err) {
        safeWarn('[DocumentTextModal] load failed', err);
      } finally {
        if (active) setLoadedFor(docId);
      }
    };
    void load();
    ocrService.prioritize(docId);
    ocrService.kick(200);
    const unsubscribe = ocrService.subscribe((e) => {
      if (e.type === 'state' || e.documentId === docId) void load();
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [docId]);

  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    },
    []
  );

  const pageLabel = (index: number) => formatString(t.ocr.pageLabel, { page: index + 1 });
  const allText = documentText(pages.map((p, i) => ({ label: pageLabel(i), text: texts.get(p.id)?.text })));

  const queryWords = useMemo(
    () => normalizeForSearch(filterQuery).split(' ').filter((w) => w.length > 0),
    [filterQuery]
  );
  const isFiltering = queryWords.length > 0;

  const visiblePages = useMemo(() => {
    if (!isFiltering) return pages.map((page, index) => ({ page, index }));
    const out: { page: DocumentPage; index: number }[] = [];
    pages.forEach((page, index) => {
      const text = texts.get(page.id)?.text ?? '';
      if (!text.trim()) return;
      const matchingLines = text
        .split('\n')
        .filter((line) => {
          const norm = normalizeForSearch(line);
          return norm.length > 0 && queryWords.every((qw) => norm.includes(qw));
        });
      if (matchingLines.length > 0) {
        out.push({ page, index });
      }
    });
    return out;
  }, [isFiltering, pages, texts, queryWords]);

  const invoiceData = React.useMemo(() => {
    if (!isUnlocked('ocr_search') || !allText) return null;
    const extracted = extractInvoiceData(allText);
    return hasDetectedInvoiceData(extracted) ? extracted : null;
  }, [allText]);

  const copy = async (id: string, text: string) => {
    try {
      await Clipboard.setStringAsync(text);
      setCopied(id);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(null), 1600);
    } catch (err) {
      safeWarn('[DocumentTextModal] copy failed', err);
    }
  };

  const copyInvoiceField = async (id: string, value: string) => {
    try {
      await Clipboard.setStringAsync(value);
      void haptics.success();
      setCopied(id);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(null), 1600);
    } catch (err) {
      safeWarn('[DocumentTextModal] copy invoice field failed', err);
    }
  };

  const share = async () => {
    if (!allText) return;
    try {
      await Share.share({ message: allText, title: document?.title });
    } catch (err) {
      safeWarn('[DocumentTextModal] share failed', err);
    }
  };

  const notice = !available ? t.ocr.unavailable : !enabled ? t.ocr.disabledHint : null;

  const renderHighlightedLine = (line: string, lineIdx: number) => {
    const tokens = line.split(/(\s+)/);
    return (
      <Text key={lineIdx} selectable style={[typography.body, { color: colors.textPrimary }]}>
        {tokens.map((token, tIdx) => {
          if (!token.trim()) return token;
          const normToken = normalizeForSearch(token);
          const matched = normToken.length > 0 && queryWords.some((qw) => normToken.includes(qw));
          if (!matched) return token;
          return (
            <Text key={tIdx} style={styles.highlightToken}>
              {token}
            </Text>
          );
        })}
        {'\n'}
      </Text>
    );
  };

  const renderPage = ({ item }: { item: { page: DocumentPage; index: number } }) => {
    const { page, index } = item;
    const record = texts.get(page.id);
    const rawText = record?.text.trim() ?? '';
    const matchingLines = isFiltering
      ? rawText.split('\n').filter((line) => {
          const norm = normalizeForSearch(line);
          return norm.length > 0 && queryWords.every((qw) => norm.includes(qw));
        })
      : [];
    const text = isFiltering ? matchingLines.join('\n') : rawText;
    const failed = !record && ocrService.hasFailed(page);
    let status: React.ReactNode = null;
    if (record && !rawText) status = <Text style={[typography.footnote, { color: colors.textMuted }]}>{t.ocr.noText}</Text>;
    else if (!record && available && enabled && failed) {
      status = (
        <View style={styles.statusRow}>
          <Text style={[typography.footnote, { color: colors.textMuted, flex: 1 }]}>{t.ocr.failed}</Text>
          <TouchableOpacity onPress={() => ocrService.retryFailed()} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Text style={[typography.footnote, { color: colors.primary, fontWeight: '700' }]}>{t.ocr.retry}</Text>
          </TouchableOpacity>
        </View>
      );
    } else if (!record && available && enabled) {
      status = (
        <View style={styles.statusRow}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={[typography.footnote, { color: colors.textSecondary, marginLeft: 8 }]}>{t.ocr.recognizing}</Text>
        </View>
      );
    } else if (!record) {
      status = <Text style={[typography.footnote, { color: colors.textMuted }]}>{t.ocr.notRecognized}</Text>;
    }
    return (
      <Card contentStyle={styles.pageCard}>
        <View style={styles.pageHeader}>
          <Text style={[typography.headline, { color: colors.textPrimary }]}>{pageLabel(index)}</Text>
          {text ? (
            <Chip
              onPress={() => copy(page.id, text)}
              icon={copied === page.id ? 'checkmark' : 'doc.on.doc'}
              label={copied === page.id ? t.ocr.copied : t.ocr.copyPage}
              tint={colors.primary}
            />
          ) : null}
        </View>
        {isFiltering && matchingLines.length > 0 ? (
          <Text selectable style={[typography.body, styles.pageText, { color: colors.textPrimary }]}>
            {matchingLines.map((line, lIdx) => renderHighlightedLine(line, lIdx))}
          </Text>
        ) : text ? (
          <Text selectable style={[typography.body, styles.pageText, { color: colors.textPrimary }]}>
            {text}
          </Text>
        ) : (
          <View style={styles.pageText}>{status}</View>
        )}
      </Card>
    );
  };

  const renderInvoiceSummary = () => {
    if (!invoiceData) return null;
    return (
      <Card contentStyle={styles.invoiceCard}>
        <View style={styles.invoiceHeader}>
          <Icon name="doc.plaintext" size={18} color={colors.primary} />
          <Text style={[typography.headline, { color: colors.textPrimary, marginLeft: 8 }]}>
            {t.ocr.invoiceDataDetected}
          </Text>
        </View>
        <View style={styles.chipsRow}>
          {invoiceData.ibanFormatted ? (
            <Chip
              onPress={() => copyInvoiceField('iban', invoiceData.iban!)}
              icon={copied === 'iban' ? 'checkmark' : 'doc.on.doc'}
              label={`${t.ocr.iban}: ${invoiceData.ibanFormatted}`}
              tint={colors.primary}
              accessibilityLabel={formatString(t.ocr.copyField, { label: t.ocr.iban })}
            />
          ) : null}
          {invoiceData.bic ? (
            <Chip
              onPress={() => copyInvoiceField('bic', invoiceData.bic!)}
              icon={copied === 'bic' ? 'checkmark' : 'doc.on.doc'}
              label={`${t.ocr.bic}: ${invoiceData.bic}`}
              tint={colors.primary}
              accessibilityLabel={formatString(t.ocr.copyField, { label: t.ocr.bic })}
            />
          ) : null}
          {invoiceData.totalAmount ? (
            <Chip
              onPress={() => copyInvoiceField('amount', invoiceData.totalAmount!)}
              icon={copied === 'amount' ? 'checkmark' : 'doc.on.doc'}
              label={`${t.ocr.totalAmount}: ${invoiceData.totalAmount}`}
              tint={colors.primary}
              accessibilityLabel={formatString(t.ocr.copyField, { label: t.ocr.totalAmount })}
            />
          ) : null}
          {invoiceData.invoiceNumber ? (
            <Chip
              onPress={() => copyInvoiceField('invNum', invoiceData.invoiceNumber!)}
              icon={copied === 'invNum' ? 'checkmark' : 'doc.on.doc'}
              label={`${t.ocr.invoiceNumber}: ${invoiceData.invoiceNumber}`}
              tint={colors.primary}
              accessibilityLabel={formatString(t.ocr.copyField, { label: t.ocr.invoiceNumber })}
            />
          ) : null}
          {invoiceData.dueDate ? (
            <Chip
              onPress={() => copyInvoiceField('due', invoiceData.dueDate!)}
              icon={copied === 'due' ? 'checkmark' : 'doc.on.doc'}
              label={`${t.ocr.dueDate}: ${invoiceData.dueDate}`}
              tint={colors.primary}
              accessibilityLabel={formatString(t.ocr.copyField, { label: t.ocr.dueDate })}
            />
          ) : null}
        </View>
      </Card>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['bottom', 'left', 'right']}>
        <View style={[styles.header, { borderBottomColor: colors.borderLight }]}>
          <TouchableOpacity
            onPress={share}
            disabled={!allText}
            style={[styles.headerButton, { opacity: allText ? 1 : 0.3 }]}
            accessibilityLabel={t.ocr.shareText}
          >
            <Icon name="square.and.arrow.up" size={22} color={colors.primary} />
          </TouchableOpacity>
          <View style={styles.headerTitle}>
            <Text style={[typography.headline, { color: colors.textPrimary }]}>{t.ocr.textTitle}</Text>
            {document ? (
              <Text numberOfLines={1} style={[typography.caption1, { color: colors.textSecondary }]}>
                {document.title}
              </Text>
            ) : null}
          </View>
          <TouchableOpacity onPress={onClose} style={[styles.headerButton, { alignItems: 'flex-end' }]}>
            <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={[typography.bodyBold, { color: colors.primary }]}>{t.common.done}</Text>
          </TouchableOpacity>
        </View>

        {notice ? (
          <View style={[styles.notice, corner(radius.md), { backgroundColor: colors.primarySubdued, borderColor: colors.primaryBorder }]}>
            <Icon name="info.circle" size={18} color={colors.primary} />
            <Text style={[typography.footnote, { color: colors.textPrimary, flex: 1, marginLeft: 8 }]}>{notice}</Text>
            {available && !enabled ? (
              <TouchableOpacity
                onPress={async () => {
                  await ocrService.setEnabled(true);
                  setEnabled(true);
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={[typography.footnote, { color: colors.primary, fontWeight: '700' }]}>{t.ocr.enableNow}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        {loaded && pages.length > 0 ? (
          <View style={[styles.searchBar, { backgroundColor: colors.searchBackground }]}>
            <Icon name="magnifyingglass" size={16} color={colors.textMuted} />
            <TextInput
              value={filterQuery}
              onChangeText={setFilterQuery}
              placeholder={t.search.filterTextPlaceholder}
              placeholderTextColor={colors.textMuted}
              style={[styles.searchInput, { color: colors.textPrimary }]}
              autoCorrect={false}
              returnKeyType="search"
              accessibilityLabel={t.search.filterTextPlaceholder}
            />
            {filterQuery.length > 0 ? (
              <TouchableOpacity
                onPress={() => setFilterQuery('')}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessibilityRole="button"
                accessibilityLabel={t.common.reset}
              >
                <Icon name="xmark.circle.fill" size={16} color={colors.textMuted} />
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        {!loaded ? (
          <View style={styles.center}>
            <ActivityIndicator size="small" color={colors.primary} />
          </View>
        ) : isFiltering && visiblePages.length === 0 ? (
          <View style={styles.center}>
            <Text style={[typography.body, { color: colors.textSecondary, textAlign: 'center', paddingHorizontal: 24 }]}>
              {t.search.noTextMatches}
            </Text>
          </View>
        ) : (
          <FlatList
            data={visiblePages}
            keyExtractor={(item) => item.page.id}
            renderItem={renderPage}
            ListHeaderComponent={isFiltering ? undefined : renderInvoiceSummary}
            contentContainerStyle={styles.list}
            extraData={[texts, copied, enabled, filterQuery]}
            contentInsetAdjustmentBehavior="automatic"
          />
        )}

        <View style={[styles.footer, { borderTopColor: colors.borderLight }]}>
          <Button
            onPress={() => copy('all', allText)}
            disabled={!allText}
            icon={copied === 'all' ? 'checkmark' : 'doc.on.doc'}
            title={copied === 'all' ? t.ocr.copied : t.ocr.copyAll}
          />
        </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 12,
    borderBottomWidth: hairline,
  },
  headerTitle: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  headerButton: {
    minWidth: 84,
    minHeight: 44,
    justifyContent: 'center',
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: hairline,
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: {
    padding: 16,
    gap: 12,
  },
  pageCard: {
    padding: 14,
  },
  pageHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pageText: {
    marginTop: 10,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  invoiceCard: {
    padding: 14,
    marginBottom: 12,
  },
  invoiceHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  footer: {
    borderTopWidth: hairline,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    ...capsule(44),
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 4,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    minHeight: 36,
    fontSize: 15,
  },
  highlightToken: {
    backgroundColor: 'rgba(255, 214, 10, 0.45)',
    fontWeight: '700',
  },
});
