import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Chip } from '../src/components/ui/Chip';
import { Icon, type IconName } from '../src/components/ui/Icon';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { capsule, radius, useTheme } from '../src/theme';
import { Thumbnail } from '../src/components';
import { useTranslation } from '../src/i18n';
import { documentRepository, folderRepository, ocrService, pageTextRepository } from '../src/services';
import { snippetTerm } from '../src/db/textSearch';
import type { Snippet } from '../src/ocr/text';
import type { Document, Folder } from '../src/types';
import {
  addRecentSearch,
  clearRecentSearches,
  loadRecentSearches,
} from '../src/utils/recentSearches';
import { safeError, safeWarn } from '../src/utils/safeLog';

interface SearchResults {
  documents: Document[];
  /** Text excerpts of the hits in the recognized text, by document id */
  snippets: Map<string, Snippet>;
  /** Folder names, by folder id */
  folderNames: Map<string, string>;
}

interface SearchFilters {
  favoritesOnly: boolean;
  textOnly: boolean;
  folderId: string | null;
  tag: string | null;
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
  const [filters, setFilters] = useState<SearchFilters>({
    favoritesOnly: false,
    textOnly: false,
    folderId: null,
    tag: null,
  });
  const [availableFolders, setAvailableFolders] = useState<Folder[]>([]);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  const trimmed = query.trim();
  const isSearching = trimmed.length > 0;

  // Every keystroke starts a search – only the newest one may update the list
  const loadSeq = useRef(0);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queryRef = useRef(query);
  const filtersRef = useRef(filters);

  useEffect(() => {
    queryRef.current = query;
  }, [query]);

  useEffect(() => {
    filtersRef.current = filters;
  }, [filters]);

  useEffect(() => {
    return () => {
      if (debounceTimer.current) {
        clearTimeout(debounceTimer.current);
        debounceTimer.current = null;
      }
    };
  }, []);

  const search = useCallback(async (searchQuery?: string, overrideFilters?: SearchFilters) => {
    const textToSearch = (searchQuery !== undefined ? searchQuery : queryRef.current).trim();
    const activeFilters = overrideFilters ?? filtersRef.current;
    const seq = ++loadSeq.current;
    if (textToSearch.length === 0) return; // cleared: a running search is dropped
    try {
      const [rawDocuments, folders] = await Promise.all([
        documentRepository.getAll({
          searchQuery: textToSearch,
          favoritesOnly: activeFilters.favoritesOnly || undefined,
          folderId: activeFilters.folderId ?? undefined,
          tag: activeFilters.tag ?? undefined,
          sortBy: 'date_desc',
        }),
        folderRepository.getAll(),
      ]);

      let documents = rawDocuments;
      if (activeFilters.textOnly && documents.length > 0) {
        const hasTextFlags = await Promise.all(
          documents.map(async (d) => {
            const texts = await pageTextRepository.getForDocument(d.id);
            for (const rec of texts.values()) {
              if (rec.text.trim().length > 0) return true;
            }
            return false;
          })
        );
        documents = documents.filter((_, idx) => hasTextFlags[idx]);
      }

      const term = snippetTerm(textToSearch);
      let snippets = new Map<string, Snippet>();
      if (term.length > 0 && documents.length > 0) {
        try {
          snippets = await pageTextRepository.snippets(
            documents.map((d) => d.id),
            term
          );
        } catch (err) {
          safeWarn('[SearchScreen] Could not load text excerpts:', err);
        }
      }
      if (seq !== loadSeq.current) return; // a newer search is already running
      setResults({ documents, snippets, folderNames: new Map(folders.map((f) => [f.id, f.name])) });
    } catch (err) {
      safeError('[SearchScreen] Search failed:', err);
      if (seq === loadSeq.current) setResults({ documents: [], snippets: new Map(), folderNames: new Map() });
    }
  }, []);

  // Load filter metadata & recent searches, and re-run search when the tab is shown again
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void Promise.all([folderRepository.getAll(), documentRepository.getAll(), loadRecentSearches()]).then(
        ([folders, docs, recents]) => {
          if (!active) return;
          setAvailableFolders(folders);
          const tagSet = new Set<string>();
          for (const d of docs) {
            for (const tag of d.tags ?? []) tagSet.add(tag);
          }
          setAvailableTags(Array.from(tagSet).sort((a, b) => a.localeCompare(b)));
          setRecentSearches(recents);
        }
      );
      if (queryRef.current.trim().length > 0) {
        void search();
      }
      return () => {
        active = false;
      };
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

  const applyFilterPatch = (patch: Partial<SearchFilters>) => {
    const next = { ...filtersRef.current, ...patch };
    filtersRef.current = next;
    setFilters(next);
    if (queryRef.current.trim().length > 0) {
      if (debounceTimer.current) {
        clearTimeout(debounceTimer.current);
        debounceTimer.current = null;
      }
      void search(queryRef.current, next);
    }
  };

  const recordSearch = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    void addRecentSearch(clean).then((updated) => {
      setRecentSearches(updated);
    });
  };

  const handleSelectRecent = (recentQuery: string) => {
    queryRef.current = recentQuery;
    setQuery(recentQuery);
    if (debounceTimer.current) {
      clearTimeout(debounceTimer.current);
      debounceTimer.current = null;
    }
    void search(recentQuery);
    recordSearch(recentQuery);
  };

  const handleClearHistory = () => {
    setRecentSearches([]);
    void clearRecentSearches();
  };

  const renderItem = ({ item }: { item: Document }) => {
    const snippet = results?.snippets.get(item.id) ?? null;
    const folderName = item.folderId ? results?.folderNames.get(item.folderId) : undefined;
    const date = new Date(item.createdAt).toLocaleDateString(language === 'de' ? 'de-DE' : 'en-US', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const pageText = item.pageCount === 1 ? `1 ${t.common.page}` : `${item.pageCount} ${t.common.pages}`;
    const meta = folderName ? `${date} · ${pageText} · ${folderName}` : `${date} · ${pageText}`;
    const pageNum = (snippet as { pageNumber?: number })?.pageNumber;

    return (
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => {
          recordSearch(trimmed);
          router.push({
            pathname: '/document/[id]',
            params: {
              id: item.id,
              ...(pageNum ? { initialPage: String(pageNum) } : {}),
              ...(trimmed ? { highlightQuery: trimmed } : {}),
            },
          } as never);
        }}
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
    content = (
      <View style={styles.emptyWrap}>
        {recentSearches.length > 0 ? (
          <View style={[styles.recentSection, { paddingHorizontal: spacing.base }]}>
            <View style={styles.recentHeader}>
              <Text style={[typography.subhead, { color: colors.textSecondary, fontWeight: '600' }]}>
                {t.search.recentTitle}
              </Text>
              <TouchableOpacity
                onPress={handleClearHistory}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                style={styles.clearHistoryButton}
                accessibilityRole="button"
                accessibilityLabel={t.search.clearHistory}
              >
                <Text style={[typography.subhead, { color: colors.primary, fontWeight: '600' }]}>
                  {t.search.clearHistory}
                </Text>
              </TouchableOpacity>
            </View>
            <View style={styles.recentChips}>
              {recentSearches.map((recent) => (
                <Chip
                  key={recent}
                  icon="clock"
                  label={recent}
                  onPress={() => handleSelectRecent(recent)}
                />
              ))}
            </View>
          </View>
        ) : null}
        {message('magnifyingglass', t.search.hintTitle, ocrService.available ? t.search.hintText : t.search.hintTitlesOnly)}
      </View>
    );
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
          onSubmitEditing={() => recordSearch(query)}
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

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.filterScroll}
        contentContainerStyle={[styles.filterRow, { paddingHorizontal: spacing.base }]}
      >
        <Chip
          label={t.search.filterFavorites}
          icon={filters.favoritesOnly ? 'star.fill' : 'star'}
          selected={filters.favoritesOnly}
          onPress={() => applyFilterPatch({ favoritesOnly: !filters.favoritesOnly })}
        />
        {ocrService.available ? (
          <Chip
            label={t.search.filterWithText}
            icon="doc.text"
            selected={filters.textOnly}
            onPress={() => applyFilterPatch({ textOnly: !filters.textOnly })}
          />
        ) : null}
        {availableFolders.map((folder) => {
          const selected = filters.folderId === folder.id;
          return (
            <Chip
              key={`folder-${folder.id}`}
              label={folder.name}
              icon="folder"
              selected={selected}
              onPress={() => applyFilterPatch({ folderId: selected ? null : folder.id })}
            />
          );
        })}
        {availableTags.map((tag) => {
          const selected = filters.tag === tag;
          return (
            <Chip
              key={`tag-${tag}`}
              label={`#${tag}`}
              icon="tag"
              selected={selected}
              onPress={() => applyFilterPatch({ tag: selected ? null : tag })}
            />
          );
        })}
      </ScrollView>

      <View style={[styles.content, { marginTop: spacing.xs }]}>{content}</View>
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
  filterScroll: {
    flexGrow: 0,
    marginTop: 10,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  emptyWrap: {
    flex: 1,
  },
  recentSection: {
    paddingTop: 12,
    paddingBottom: 4,
  },
  recentHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 8,
  },
  clearHistoryButton: {
    minHeight: 44,
    justifyContent: 'center',
  },
  recentChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
});