import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../src/components/ui/Icon';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { capsule, radius, useTheme } from '../src/theme';
import { Thumbnail } from '../src/components';
import { useTranslation } from '../src/i18n';
import { documentRepository, folderRepository, ocrService, pageTextRepository } from '../src/services';
import { snippetTerm } from '../src/db/textSearch';
import type { Snippet } from '../src/ocr/text';
import type { Document } from '../src/types';

interface SearchResults {
  documents: Document[];
  /** Text excerpts of the hits in the recognized text, by document id */
  snippets: Map<string, Snippet>;
  /** Folder names, by folder id */
  folderNames: Map<string, string>;
}

/**
 * Search tab: finds documents in all folders by title and – with text
 * recognition – by the recognized text of their pages (same search as the
 * library, see src/db/textSearch.ts).
 */
export default function SearchScreen() {
  const { colors, typography, spacing } = useTheme();
  const { t, language } = useTranslation();
  const router = useRouter();

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResults | null>(null);
  const trimmed = query.trim();
  const isSearching = trimmed.length > 0;

  // Every keystroke starts a search – only the newest one may update the list
  const loadSeq = useRef(0);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queryRef = useRef(query);

  useEffect(() => {
    queryRef.current = query;
  }, [query]);

  useEffect(() => {
    return () => {
      if (debounceTimer.current) {
        clearTimeout(debounceTimer.current);
        debounceTimer.current = null;
      }
    };
  }, []);

  const search = useCallback(async (searchQuery?: string) => {
    const textToSearch = (searchQuery !== undefined ? searchQuery : queryRef.current).trim();
    const seq = ++loadSeq.current;
    if (textToSearch.length === 0) return; // cleared: a running search is dropped
    try {
      const [documents, folders] = await Promise.all([
        documentRepository.getAll({ searchQuery: textToSearch, sortBy: 'date_desc' }),
        folderRepository.getAll(),
      ]);
      const term = snippetTerm(textToSearch);
      let snippets = new Map<string, Snippet>();
      if (term.length > 0 && documents.length > 0) {
        try {
          snippets = await pageTextRepository.snippets(
            documents.map((d) => d.id),
            term
          );
        } catch (err) {
          console.warn('[SearchScreen] Could not load text excerpts:', err);
        }
      }
      if (seq !== loadSeq.current) return; // a newer search is already running
      setResults({ documents, snippets, folderNames: new Map(folders.map((f) => [f.id, f.name])) });
    } catch (err) {
      console.error('[SearchScreen] Search failed:', err);
      if (seq === loadSeq.current) setResults({ documents: [], snippets: new Map(), folderNames: new Map() });
    }
  }, []);

  // Re-run search when the tab is shown again (documents renamed, moved or deleted meanwhile) - 0ms immediate
  useFocusEffect(
    useCallback(() => {
      if (queryRef.current.trim().length > 0) {
        void search();
      }
    }, [search])
  );

  // While searching: show hits as soon as the text of a new page is recognized
  useFocusEffect(
    useCallback(() => {
      if (!isSearching) return undefined;
      return ocrService.subscribe((e) => {
        if (e.type === 'page' && e.ok) void search();
      });
    }, [isSearching, search])
  );

  const changeQuery = (text: string) => {
    queryRef.current = text;
    setQuery(text);
    if (debounceTimer.current) {
      clearTimeout(debounceTimer.current);
      debounceTimer.current = null;
    }
    const cleanText = text.trim();
    if (cleanText.length === 0) {
      // Immediate 0ms clear — invalidate any in-flight search
      ++loadSeq.current;
      setResults(null);
    } else {
      // 150ms typing-only debounce
      debounceTimer.current = setTimeout(() => {
        void search(text);
      }, 150);
    }
  };

  const renderItem = ({ item }: { item: Document }) => {
    const snippet = results?.snippets.get(item.id) ?? null;
    const folderName = item.folderId ? results?.folderNames.get(item.folderId) : undefined;
    const date = new Date(item.createdAt).toLocaleDateString(language === 'de' ? 'de-DE' : 'en-US', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const pageText = item.pageCount === 1 ? `1 ${t.common.page}` : `${item.pageCount} ${t.common.pages}`;
    const meta = folderName ? `${date} · ${pageText} · ${folderName}` : `${date} · ${pageText}`;
    const pageNum = (snippet as { pageNumber?: number })?.pageNumber;
    const targetRoute = pageNum
      ? (`/document/${item.id}?initialPage=${pageNum}` as never)
      : (`/document/${item.id}` as never);

    return (
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => router.push(targetRoute)}
        style={[styles.row, { paddingHorizontal: spacing.base, borderBottomColor: colors.borderLight }]}
      >
        <Thumbnail uri={item.thumbnailUri} width={44} height={56} radius={radius.xs} style={styles.thumb}>
          {item.thumbnailUri ? null : <Icon name="doc.text" size={22} color={colors.textMuted} />}
        </Thumbnail>
        <View style={styles.rowText}>
          <Text numberOfLines={1} style={[typography.headline, { color: colors.textPrimary }]}>
            {item.title}
          </Text>
          <Text numberOfLines={1} style={[typography.footnote, { color: colors.textSecondary, marginTop: 2 }]}>
            {meta}
          </Text>
          {snippet ? (
            <Text numberOfLines={2} style={[typography.footnote, { color: colors.textSecondary, marginTop: 4 }]}>
              {snippet.before}
              <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>{snippet.match}</Text>
              {snippet.after}
            </Text>
          ) : null}
        </View>
        <Icon name="chevron.right" size={18} color={colors.textMuted} style={styles.chevron} />
      </TouchableOpacity>
    );
  };

  const message = (icon: IconName, title: string, text: string) => (
    <View style={[styles.message, { paddingHorizontal: spacing.xl }]}>
      <View style={[styles.messageIcon, { backgroundColor: colors.surfaceSubdued }]}>
        <Icon name={icon} size={30} color={colors.primary} />
      </View>
      <Text style={[typography.title3, styles.centered, { color: colors.textPrimary, marginTop: spacing.base }]}>{title}</Text>
      <Text style={[typography.body, styles.centered, { color: colors.textSecondary, marginTop: spacing.xs }]}>{text}</Text>
    </View>
  );

  let content: React.ReactNode;
  if (!isSearching) {
    content = message('magnifyingglass', t.search.hintTitle, ocrService.available ? t.search.hintText : t.search.hintTitlesOnly);
  } else if (results === null) {
    content = (
      <View style={styles.loading}>
        <ActivityIndicator size="small" color={colors.primary} />
      </View>
    );
  } else if (results.documents.length === 0) {
    content = message('doc.text', t.common.noItems, t.library.noResultsHint);
  } else {
    content = (
      <FlatList
        data={results.documents}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        windowSize={7}
        maxToRenderPerBatch={8}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: spacing.hero }}
      />
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['left', 'right']}>
      <Stack.Screen options={{ title: t.search.title, headerBackTitle: t.library.title }} />
      <View
        style={[
          styles.searchBar,
          {
            backgroundColor: colors.searchBackground,
            marginHorizontal: spacing.base,
            marginTop: spacing.sm,
          },
        ]}
      >
        <Icon name="magnifyingglass" size={18} color={colors.textMuted} style={styles.searchIcon} />
        <TextInput
          placeholder={ocrService.available ? t.library.searchPlaceholderText : t.library.searchPlaceholder}
          placeholderTextColor={colors.textMuted}
          value={query}
          onChangeText={changeQuery}
          style={[styles.searchInput, { color: colors.textPrimary }]}
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel={t.search.title}
        />
        {query.length > 0 && (
          <TouchableOpacity
            onPress={() => changeQuery('')}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel={t.common.reset}
          >
            <Icon name="xmark.circle.fill" size={16} color={colors.textMuted} />
          </TouchableOpacity>
        )}
      </View>

      <View style={[styles.content, { marginTop: spacing.sm }]}>{content}</View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 40,
    ...capsule(40),
    paddingHorizontal: 12,
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    height: '100%',
    fontSize: 15,
  },
  content: {
    flex: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  thumb: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: {
    flex: 1,
    marginLeft: 12,
  },
  chevron: {
    marginLeft: 8,
  },
  loading: {
    paddingTop: 40,
    alignItems: 'center',
  },
  message: {
    paddingTop: 48,
    alignItems: 'center',
  },
  messageIcon: {
    width: 64,
    height: 64,
    ...capsule(64),
    alignItems: 'center',
    justifyContent: 'center',
  },
  centered: {
    textAlign: 'center',
  },
});