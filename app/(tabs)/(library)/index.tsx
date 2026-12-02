import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  FlatList,
  RefreshControl,
  Alert,
  TouchableOpacity,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../../../src/components/ui/Icon';
import { Stack, useRouter, useFocusEffect } from 'expo-router';
import { useTheme, capsule, corner, hairline, radius } from '../../../src/theme';
import { useTranslation } from '../../../src/i18n';
import { isUnlocked } from '../../../src/entitlements';
import { useNativeMenu } from '../../../src/components/useNativeMenu';
import { getLibraryEmptyState } from '../../../src/utils/libraryEmptyState';
import { useSafeAnnouncement } from '../../../src/utils/accessibility';
import { safeError, safeWarn } from '../../../src/utils/safeLog';
import {
  folderRepository,
  documentRepository,
  ocrService,
  pageTextRepository,
  pdfToolkitService,
  exportService,
} from '../../../src/services';
import { snippetTerm } from '../../../src/db/textSearch';
import type { Snippet } from '../../../src/ocr/text';
import { Folder, Document, SortOption } from '../../../src/types';
import {
  DocumentCard,
  DocumentActionModal,
  PromptModal,
  FolderOptionsModal,
  TrashModal,
  TagEditModal,
  useScanner,
  Button,
  Chip,
} from '../../../src/components';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export default function LibraryScreen() {
  const { colors, typography, spacing, isDark } = useTheme();
  const { t, formatString, language } = useTranslation();
  const router = useRouter();
  const scanner = useScanner();
  const announce = useSafeAnnouncement();
  const insets = useSafeAreaInsets();

  // Data State
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [documents, setDocuments] = useState<Document[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [dbError, setDbError] = useState<Error | null>(null);
  // Text excerpts of the search hits (recognized text), by document id
  const [snippets, setSnippets] = useState<Map<string, Snippet>>(new Map());
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('date_desc');
  const isSearching = searchQuery.trim().length > 0;

  // Search debounce ref (150ms typing debounce, 0ms on clear and focus)
  const searchDebounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (searchDebounceTimer.current) {
        clearTimeout(searchDebounceTimer.current);
        searchDebounceTimer.current = null;
      }
    };
  }, []);

  const handleSearchChange = (text: string) => {
    if (searchDebounceTimer.current) {
      clearTimeout(searchDebounceTimer.current);
      searchDebounceTimer.current = null;
    }
    const clean = text.trim();
    if (clean.length === 0) {
      setSearchQuery('');
    } else {
      searchDebounceTimer.current = setTimeout(() => {
        setSearchQuery(text);
      }, 150);
    }
  };

  // Modals State
  const [activeDocForAction, setActiveDocForAction] = useState<Document | null>(null);
  const [activeDocForTags, setActiveDocForTags] = useState<Document | null>(null);
  const [activeFolderForOptions, setActiveFolderForOptions] = useState<Folder | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [toolkitBusyText, setToolkitBusyText] = useState<string | null>(null);
  const [importCancellable, setImportCancellable] = useState(false);
  const importAbortRef = useRef<AbortController | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const [trashCount, setTrashCount] = useState(0);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [unfiledOnly, setUnfiledOnly] = useState(false);
  const [untaggedOnly, setUntaggedOnly] = useState(false);
  const [last30DaysOnly, setLast30DaysOnly] = useState(false);
  const [batchExportMenuOpen, setBatchExportMenuOpen] = useState(false);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [promptState, setPromptState] = useState<{
    visible: boolean;
    title: string;
    initialValue: string;
    placeholder: string;
    onConfirm: (val: string) => void;
  }>({
    visible: false,
    title: '',
    initialValue: '',
    placeholder: '',
    onConfirm: () => {},
  });

  // Every keystroke starts a load – only the newest one may update the list
  const loadSeq = useRef(0);

  const loadData = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const query = searchQuery.trim();
      const sinceTimestamp = last30DaysOnly ? Date.now() - THIRTY_DAYS_MS : undefined;
      const hasActiveFilter =
        selectedFolderId !== null ||
        query.length > 0 ||
        selectedTag !== null ||
        favoritesOnly ||
        unfiledOnly ||
        untaggedOnly ||
        last30DaysOnly;
      const [fetchedFolders, fetchedDocs, fetchedTrashCount, fetchedTags, unfilteredDocs] = await Promise.all([
        folderRepository.getAll(),
        documentRepository.getAll({
          folderId: selectedFolderId,
          searchQuery: query.length > 0 ? query : undefined,
          tag: selectedTag,
          favoritesOnly: favoritesOnly ? true : undefined,
          unfiledOnly: unfiledOnly ? true : undefined,
          untaggedOnly: untaggedOnly ? true : undefined,
          sinceTimestamp,
          sortBy,
        }),
        documentRepository.getTrashCount(),
        documentRepository.getAllTags(),
        hasActiveFilter ? documentRepository.getAll({}) : Promise.resolve(null),
      ]);
      const fetchedTotal = unfilteredDocs ? unfilteredDocs.length : fetchedDocs.length;
      const term = snippetTerm(query);
      let found = new Map<string, Snippet>();
      if (term.length > 0 && fetchedDocs.length > 0) {
        try {
          found = await pageTextRepository.snippets(
            fetchedDocs.map((d) => d.id),
            term
          );
        } catch (err) {
          safeWarn('[LibraryScreen] Could not load text excerpts:', err);
        }
      }
      if (seq !== loadSeq.current) return; // a newer search is already running
      setFolders(fetchedFolders);
      setDocuments(fetchedDocs);
      setTotalCount(fetchedTotal);
      setDbError(null);
      setSnippets(found);
      setTrashCount(fetchedTrashCount);
      setAllTags(fetchedTags);
    } catch (err) {
      safeError('[LibraryScreen] Error loading data from SQLite:', err);
      if (seq === loadSeq.current) {
        setDbError(err instanceof Error ? err : new Error(String(err)));
      }
    } finally {
      if (seq === loadSeq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [selectedFolderId, searchQuery, sortBy, selectedTag, favoritesOnly, unfiledOnly, untaggedOnly, last30DaysOnly]);

  // Reload on focus: new scans, renamed documents and re-rendered thumbnails;
  // pages without text are recognized in the background
  useFocusEffect(
    useCallback(() => {
      loadData();
      ocrService.kick();
    }, [loadData])
  );

  // While searching: show hits as soon as the text of a new page is recognized
  useFocusEffect(
    useCallback(() => {
      if (!isSearching) return undefined;
      return ocrService.subscribe((e) => {
        if (e.type === 'page' && e.ok) loadData();
      });
    }, [isSearching, loadData])
  );

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    loadData();
  }, [loadData]);

  // Folder Management Handlers
  const handleOpenCreateFolder = () => {
    setPromptState({
      visible: true,
      title: t.library.newFolder,
      initialValue: '',
      placeholder: t.library.folderNamePlaceholder,
      onConfirm: async (name: string) => {
        try {
          const newFolder = await folderRepository.create(name);
          await loadData();
          setUnfiledOnly(false);
          setSelectedFolderId(newFolder.id);
        } catch {
          Alert.alert(t.common.error, t.library.createFolderFailed);
        }
      },
    });
  };

  const handleRenameFolder = (folder: Folder) => {
    setPromptState({
      visible: true,
      title: t.common.edit,
      initialValue: folder.name,
      placeholder: t.library.folderNamePlaceholder,
      onConfirm: async (newName: string) => {
        try {
          await folderRepository.rename(folder.id, newName);
          loadData();
        } catch {
          Alert.alert(t.common.error, t.library.renameFolderFailed);
        }
      },
    });
  };

  const handleDeleteFolder = (folder: Folder) => {
    Alert.alert(
      t.library.deleteFolder,
      t.library.deleteFolderConfirm,
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: t.common.delete,
          style: 'destructive',
          onPress: async () => {
            try {
              await folderRepository.delete(folder.id);
              if (selectedFolderId === folder.id) {
                setSelectedFolderId(null);
              }
              loadData();
            } catch {
              Alert.alert(t.common.error, t.library.deleteFolderFailed);
            }
          },
        },
      ]
    );
  };

  // Document Management Handlers
  const handleRenameDocument = (doc: Document) => {
    setPromptState({
      visible: true,
      title: t.library.renameDocument,
      initialValue: doc.title,
      placeholder: t.library.documentNamePlaceholder,
      onConfirm: async (newTitle: string) => {
        try {
          await documentRepository.update(doc.id, { title: newTitle });
          loadData();
        } catch {
          Alert.alert(t.common.error, t.library.renameDocumentFailed);
        }
      },
    });
  };

  const handleDuplicateDocument = async (doc: Document) => {
    try {
      await documentRepository.duplicate(doc.id, t.common.copySuffix);
      loadData();
    } catch {
      Alert.alert(t.common.error, t.library.duplicateDocumentFailed);
    }
  };

  const handleDeleteDocument = async (doc: Document) => {
    try {
      await documentRepository.delete(doc.id);
      await loadData();
    } catch {
      Alert.alert(t.common.error, t.library.deleteDocumentFailed);
    }
  };

  // Multi-select & PDF/Files Import Handlers
  const toggleSelectDocument = (docId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(docId)) {
        next.delete(docId);
      } else {
        next.add(docId);
      }
      return next;
    });
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds(new Set());
  };

  const handleToggleSelectAll = () => {
    if (selectedIds.size === documents.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(documents.map((d) => d.id)));
    }
  };

  const handleImportFiles = async () => {
    if (toolkitBusyText !== null || scanner.busy) return;
    const now = new Date();
    const defaultTitle = formatString(t.scan.documentTitle, {
      date: now.toLocaleDateString(),
      time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });
    const controller = new AbortController();
    importAbortRef.current = controller;
    setImportCancellable(true);
    try {
      const outcome = await pdfToolkitService.pickAndImportFiles({
        defaultTitle,
        folderId: selectedFolderId,
        signal: controller.signal,
        onProgress: (current: number, total: number) => {
          setToolkitBusyText(formatString(t.scan.processing, { current, total }));
        },
      });
      if (outcome.status === 'saved') {
        await loadData();
        router.push(`/document/${outcome.documentId}` as any);
      } else if (outcome.status === 'unavailable') {
        Alert.alert(t.library.importPdfUnavailableTitle, t.library.importPdfUnavailableMessage);
      } else if (outcome.status === 'locked') {
        Alert.alert(t.library.importPdfLockedTitle, t.library.importPdfLockedMessage);
      } else if (outcome.status === 'failed') {
        Alert.alert(t.common.error, t.library.importPdfFailed);
      }
    } finally {
      importAbortRef.current = null;
      setImportCancellable(false);
      setToolkitBusyText(null);
    }
  };

  const handleCancelImport = () => {
    importAbortRef.current?.abort();
    announce(t.scan.importCancelled);
  };

  const orderedSelectedIds = documents.filter((d) => selectedIds.has(d.id)).map((d) => d.id);

  const handleBatchMove = () => {
    if (orderedSelectedIds.length === 0) return;
    const idsParam = orderedSelectedIds.join(',');
    exitSelectMode();
    router.push({ pathname: '/sheets/move', params: { documentIds: idsParam } });
  };

  const handleBatchMerge = () => {
    if (orderedSelectedIds.length < 2) {
      Alert.alert(t.library.mergeConfirmTitle, t.library.mergeNeedTwo);
      return;
    }
    Alert.alert(
      t.library.mergeConfirmTitle,
      formatString(t.library.mergeConfirmMessage, { count: orderedSelectedIds.length }),
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: t.library.mergeSelected,
          onPress: async () => {
            try {
              const ids = [...orderedSelectedIds];
              const mergedTitle = formatString(t.library.mergeDefaultTitle, {
                date: new Date().toLocaleDateString(),
              });
              exitSelectMode();
              await documentRepository.mergeDocuments(ids, mergedTitle, selectedFolderId);
              await loadData();
              announce(t.accessibility.documentsMerged);
            } catch {
              Alert.alert(t.common.error, t.library.mergeFailed);
            }
          },
        },
      ]
    );
  };

  const runBatchExport = async (includeReceiptCsv: boolean) => {
    if (orderedSelectedIds.length === 0 || toolkitBusyText !== null) return;
    const ids = [...orderedSelectedIds];
    setToolkitBusyText(formatString(t.library.batchExporting, { current: 1, total: ids.length }));
    const resumeOcr = ocrService.hold();
    try {
      const loadedItems: {
        id: string;
        title: string;
        pages: import('../../../src/types').DocumentPage[];
        folderId: string | null;
        tags: string[];
        createdAt: number;
      }[] = [];
      for (const id of ids) {
        const docWithPages = await documentRepository.getById(id);
        if (docWithPages && docWithPages.pages.length > 0) {
          loadedItems.push({
            id: docWithPages.document.id,
            title: docWithPages.document.title,
            pages: docWithPages.pages,
            folderId: docWithPages.document.folderId,
            tags: docWithPages.document.tags ?? [],
            createdAt: docWithPages.document.createdAt,
          });
        }
      }
      if (loadedItems.length === 0) {
        Alert.alert(t.common.error, t.library.batchExportFailed);
        return;
      }
      const locale: 'de' | 'en' = language === 'de' ? 'de' : 'en';
      const folderNames = new Map(folders.map((f) => [f.id, f.name]));
      const archiveTitle = includeReceiptCsv
        ? (locale === 'de' ? 'Steuer-Paket' : 'Tax-Bundle')
        : 'ScanFlow-Export';
      const zipUri = await exportService.generateBatchZip(
        loadedItems,
        {
          dpi: 200,
          quality: 'medium',
          textForPage: ocrService.available ? (p) => ocrService.linesForExport(p) : undefined,
          onProgress: (current: number, total: number) => {
            setToolkitBusyText(formatString(t.library.batchExporting, { current, total }));
          },
        },
        archiveTitle,
        includeReceiptCsv
          ? { includeReceiptCsv: true, locale, folderNames }
          : undefined
      );
      await exportService.shareDocument(zipUri, 'zip', t.export.shareTitle);
      announce(t.accessibility.exportReady);
      exitSelectMode();
    } catch {
      Alert.alert(t.common.error, t.library.batchExportFailed);
    } finally {
      resumeOcr();
      setToolkitBusyText(null);
    }
  };

  useNativeMenu(
    batchExportMenuOpen,
    {
      title: t.library.batchExportTitle,
      cancel: t.common.cancel,
      isDark,
      onClose: () => setBatchExportMenuOpen(false),
      actions: [
        { label: t.library.batchExportZip, run: () => void runBatchExport(false) },
        { label: t.library.taxBundleExport, run: () => void runBatchExport(true) },
      ],
    }
  );

  const handleBatchExport = () => {
    if (orderedSelectedIds.length === 0 || toolkitBusyText !== null) return;
    if (orderedSelectedIds.length === 1) {
      const singleId = orderedSelectedIds[0];
      exitSelectMode();
      router.push({ pathname: '/sheets/export', params: { documentId: singleId } });
      return;
    }
    if (!isUnlocked('batch_export')) {
      Alert.alert(t.common.hint, t.library.batchExportFailed);
      return;
    }
    setBatchExportMenuOpen(true);
  };

  const handleBatchToggleFavorite = async () => {
    if (orderedSelectedIds.length === 0) return;
    try {
      const ids = [...orderedSelectedIds];
      const anyUnfavorited = documents.some((d) => ids.includes(d.id) && !d.isFavorite);
      await documentRepository.setFavoriteMany(ids, anyUnfavorited);
      exitSelectMode();
      await loadData();
    } catch {
      // ignore
    }
  };

  const handleBatchDelete = async () => {
    if (orderedSelectedIds.length === 0) return;
    const count = orderedSelectedIds.length;
    Alert.alert(
      formatString(count === 1 ? t.library.batchDeleteTitleOne : t.library.batchDeleteTitle, { count }),
      formatString(t.library.batchDeleteConfirm, { count }),
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: t.common.delete,
          style: 'destructive',
          onPress: async () => {
            try {
              const ids = [...orderedSelectedIds];
              exitSelectMode();
              await documentRepository.deleteMany(ids);
              await loadData();
            } catch {
              Alert.alert(t.common.error, t.library.deleteDocumentFailed);
            }
          },
        },
      ]
    );
  };

  const selectedFolder = folders.find((f) => f.id === selectedFolderId) ?? null;
  const hasSmartFilter = unfiledOnly || untaggedOnly || last30DaysOnly;
  const isFiltered = isSearching || selectedFolderId !== null || favoritesOnly || selectedTag !== null || hasSmartFilter;
  const filterType = favoritesOnly
    ? 'favorites'
    : selectedFolderId !== null
      ? 'folder'
      : isSearching
        ? 'search'
        : hasSmartFilter
          ? 'smart'
          : selectedTag !== null
            ? 'tag'
            : 'none';

  const emptyVm = getLibraryEmptyState({
    totalDocumentCount: totalCount,
    filteredDocumentCount: documents.length,
    isFiltered,
    filterType,
    folderName: selectedFolder?.name,
    error: dbError,
  });

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['left', 'right']}>
      <Stack.Screen options={{
        headerSearchBarOptions: {
          placeholder: ocrService.available ? t.library.searchPlaceholderText : t.library.searchPlaceholder,
          onChangeText: (event) => handleSearchChange(event.nativeEvent.text),
          onCancelButtonPress: () => handleSearchChange(''),
          hideWhenScrolling: false,
          autoCapitalize: 'none',
        },
      }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="photo.on.rectangle" accessibilityLabel={t.scan.importPhotos} disabled={scanner.busy || toolkitBusyText !== null} onPress={() => void scanner.importFromLibrary({ folderId: selectedFolderId })} />
        <Stack.Toolbar.Menu icon="ellipsis.circle" accessibilityLabel={t.library.options}>
          <Stack.Toolbar.MenuAction icon="doc.badge.plus" onPress={() => void handleImportFiles()}>{t.library.importFiles}</Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="checkmark.circle" onPress={() => { if (selectMode) exitSelectMode(); else setSelectMode(true); }}>
            {selectMode ? t.common.done : t.library.select}
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="magnifyingglass" onPress={() => router.push('/search')}>{t.search.title}</Stack.Toolbar.MenuAction>
          <Stack.Toolbar.Menu title={t.library.sort} icon="arrow.up.arrow.down">
            {([
              ['date_desc', t.library.sortDateDesc], ['date_asc', t.library.sortDateAsc],
              ['title_asc', t.library.sortTitleAsc], ['title_desc', t.library.sortTitleDesc],
            ] as [SortOption, string][]).map(([id, label]) => (
              <Stack.Toolbar.MenuAction key={id} isOn={sortBy === id} onPress={() => setSortBy(id)}>{label}</Stack.Toolbar.MenuAction>
            ))}
          </Stack.Toolbar.Menu>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      {toolkitBusyText ? (
        <View style={[styles.busyBanner, { backgroundColor: colors.primarySubdued, borderBottomColor: colors.borderLight }]}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text numberOfLines={1} style={[typography.footnote, { color: colors.textPrimary, fontWeight: '600', marginLeft: 10, flexShrink: 1 }]}>
            {toolkitBusyText}
          </Text>
          {importCancellable ? (
            <TouchableOpacity
              onPress={handleCancelImport}
              style={styles.busyCancelBtn}
              accessibilityRole="button"
              accessibilityLabel={t.common.cancel}
            >
              <Text style={[typography.footnote, { color: colors.primary, fontWeight: '700' }]}>
                {t.common.cancel}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
      <FlatList
        data={loading && !refreshing ? [] : documents}
        keyExtractor={(item) => item.id}
        numColumns={2}
        columnWrapperStyle={styles.columnWrapper}
        windowSize={7}
        maxToRenderPerBatch={8}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[
          styles.listContainer,
          { paddingHorizontal: spacing.base, paddingBottom: selectMode ? 140 : spacing.hero, flexGrow: 1 },
        ]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
        ListHeaderComponent={
          <View>
            {selectMode ? (
              <View style={[styles.selectionHeader, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <Text style={[typography.subhead, { color: colors.textPrimary, fontWeight: '600', flex: 1 }]}>
                  {formatString(t.library.selectedCount, { count: selectedIds.size })}
                </Text>
                {documents.length > 0 ? (
                  <TouchableOpacity onPress={handleToggleSelectAll} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={styles.selectionHeaderBtn}>
                    <Text style={[typography.subhead, { color: colors.primary }]}>
                      {selectedIds.size === documents.length ? t.library.deselectAll : t.library.selectAll}
                    </Text>
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity onPress={exitSelectMode} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={[styles.selectionHeaderBtn, { marginLeft: 12 }]}>
                  <Text style={[typography.subhead, { color: colors.primary, fontWeight: '600' }]}>
                    {t.common.done}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : null}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillsContainer}>
              <Chip
                label={t.common.all}
                selected={selectedFolderId === null && !favoritesOnly && !unfiledOnly && !untaggedOnly && !last30DaysOnly}
                onPress={() => {
                  setSelectedFolderId(null);
                  setFavoritesOnly(false);
                  setUnfiledOnly(false);
                  setUntaggedOnly(false);
                  setLast30DaysOnly(false);
                }}
              />
              <Chip
                icon="star.fill"
                label={t.favorites.title}
                tint={colors.favoriteText}
                selectedFill={colors.favorite}
                selectedTint={colors.onPrimary}
                selected={favoritesOnly}
                onPress={() => setFavoritesOnly((v) => !v)}
              />
              <Chip
                icon="tray"
                label={t.library.smartUnfiled}
                selected={unfiledOnly}
                onPress={() => {
                  setUnfiledOnly((v) => {
                    const next = !v;
                    if (next) setSelectedFolderId(null);
                    return next;
                  });
                }}
              />
              <Chip
                icon="tag.slash"
                label={t.library.smartUntagged}
                selected={untaggedOnly}
                onPress={() => {
                  setUntaggedOnly((v) => {
                    const next = !v;
                    if (next) setSelectedTag(null);
                    return next;
                  });
                }}
              />
              <Chip
                icon="clock"
                label={t.library.smartLast30Days}
                selected={last30DaysOnly}
                onPress={() => setLast30DaysOnly((v) => !v)}
              />
              {folders.map((folder) => {
                const isSelected = selectedFolderId === folder.id;
                return (
                  <Chip
                    key={folder.id}
                    label={folder.name}
                    selected={isSelected}
                    onPress={() => {
                      if (isSelected) {
                        setActiveFolderForOptions(folder);
                      } else {
                        setUnfiledOnly(false);
                        setSelectedFolderId(folder.id);
                      }
                    }}
                    onLongPress={() => setActiveFolderForOptions(folder)}
                  />
                );
              })}
              <Chip icon="plus" label={t.library.newFolder} tint={colors.primary} onPress={handleOpenCreateFolder} />
              {trashCount > 0 ? (
                <Chip
                  icon="trash"
                  label={`${t.trash.title} (${trashCount})`}
                  tint={colors.danger}
                  selected={false}
                  onPress={() => setTrashOpen(true)}
                />
              ) : null}
            </ScrollView>

            {allTags.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.pillsContainer, { paddingTop: 0 }]}>
                <Chip
                  label={t.tags.allTags}
                  selected={selectedTag === null && !untaggedOnly}
                  onPress={() => {
                    setSelectedTag(null);
                    setUntaggedOnly(false);
                  }}
                />
                {allTags.map((tag) => (
                  <Chip
                    key={tag}
                    label={`#${tag}`}
                    selected={selectedTag === tag}
                    onPress={() => {
                      setUntaggedOnly(false);
                      setSelectedTag(selectedTag === tag ? null : tag);
                    }}
                  />
                ))}
              </ScrollView>
            ) : null}
          </View>
        }
        ListEmptyComponent={loading && !refreshing ? (
          <View style={styles.centerContainer}><ActivityIndicator size="small" color={colors.primary} /></View>
        ) : emptyVm.kind === 'error' ? (
          <View style={styles.emptyContainer}>
            <View style={[styles.emptyIconCircle, { backgroundColor: colors.surfaceSubdued }]}>
              <Icon name="exclamationmark.triangle" size={48} color={colors.dangerText} />
            </View>
            <Text style={[styles.emptyTitle, typography.title2, { color: colors.textPrimary, marginTop: spacing.base }]}>
              {t.common.error}
            </Text>
            <Text style={[styles.emptySubtitle, typography.body, { color: colors.textSecondary, marginTop: spacing.xs, marginHorizontal: spacing.xl }]}>
              {emptyVm.subtitleKey}
            </Text>
            <Button
              title={t.security.retry}
              icon="arrow.clockwise"
              onPress={() => {
                setLoading(true);
                void loadData();
              }}
              style={{ marginTop: spacing.xl }}
            />
          </View>
        ) : emptyVm.kind === 'emptyFilter' ? (
          <View style={styles.emptyContainer}>
            <View style={[styles.emptyIconCircle, { backgroundColor: colors.surfaceSubdued }]}>
              <Icon
                name={emptyVm.icon as any}
                size={48}
                color={filterType === 'favorites' ? colors.favorite : colors.primary}
              />
            </View>
            <Text style={[styles.emptyTitle, typography.title2, { color: colors.textPrimary, marginTop: spacing.base }]}>
              {filterType === 'favorites'
                ? t.library.noFavorites
                : filterType === 'folder' && selectedFolder
                  ? formatString(t.library.emptyFolderTitle, { folder: selectedFolder.name })
                  : filterType === 'smart'
                    ? t.library.noFilterMatches
                    : t.common.noItems}
            </Text>
            <Text style={[styles.emptySubtitle, typography.body, { color: colors.textSecondary, marginTop: spacing.xs, marginHorizontal: spacing.xl }]}>
              {isSearching ? t.library.noResultsHint : t.library.resetFilterSubtitle}
            </Text>
            <Button
              variant="tinted"
              size="medium"
              icon="xmark.circle"
              title={t.library.resetFilter}
              onPress={() => {
                setSelectedFolderId(null);
                setFavoritesOnly(false);
                setSelectedTag(null);
                setUnfiledOnly(false);
                setUntaggedOnly(false);
                setLast30DaysOnly(false);
                setSearchQuery('');
              }}
              style={{ marginTop: spacing.lg }}
            />
            {selectedFolder ? (
              <View style={styles.emptyFolderActions}>
                <Button
                  variant="plain"
                  size="medium"
                  icon="ellipsis.circle"
                  title={t.library.manageFolder}
                  onPress={() => setActiveFolderForOptions(selectedFolder)}
                />
              </View>
            ) : null}
          </View>
        ) : (
          <View style={styles.emptyContainer}>
            <View style={[styles.emptyIconCircle, { backgroundColor: colors.surfaceSubdued }]}>
              <Icon name="doc.text" size={48} color={colors.primary} />
            </View>
            <Text style={[styles.emptyTitle, typography.title2, { color: colors.textPrimary, marginTop: spacing.base }]}>
              {t.library.emptyTitle}
            </Text>
            <Text style={[styles.emptySubtitle, typography.body, { color: colors.textSecondary, marginTop: spacing.xs, marginHorizontal: spacing.xl }]}>
              {t.library.emptySubtitle}
            </Text>
            {!isSearching && <Button icon="camera" title={t.library.startScan} onPress={() => scanner.scan({ folderId: selectedFolderId })} disabled={scanner.busy} style={{ marginTop: spacing.xl }} />}
            {!isSearching && <Button variant="plain" size="medium" icon="photo.on.rectangle" title={t.scan.importPhotos} onPress={() => scanner.importFromLibrary({ folderId: selectedFolderId })} disabled={scanner.busy} style={{ marginTop: spacing.md }} />}
            {!isSearching && <Button variant="plain" size="medium" icon="doc.badge.plus" title={t.library.importFiles} onPress={() => void handleImportFiles()} disabled={scanner.busy || toolkitBusyText !== null} style={{ marginTop: spacing.xs }} />}
          </View>
        )}
        renderItem={({ item }) => (
          <DocumentCard
            document={item}
            snippet={isSearching ? snippets.get(item.id) ?? null : null}
            selectMode={selectMode}
            selected={selectedIds.has(item.id)}
            onPress={() => {
              if (selectMode) {
                toggleSelectDocument(item.id);
              } else {
                router.push(`/document/${item.id}` as any);
              }
            }}
            onMenuPress={() => {
              if (selectMode) {
                toggleSelectDocument(item.id);
              } else {
                setActiveDocForAction(item);
              }
            }}
            onToggleFavorite={() => {
              void documentRepository.toggleFavorite(item.id).then(() => loadData());
            }}
            onDelete={() => {
              void handleDeleteDocument(item);
            }}
          />
        )}
      />

      {/* Multi-select bottom action bar */}
      {selectMode && selectedIds.size > 0 ? (
        <View style={[styles.batchBar, { backgroundColor: colors.surface, borderColor: colors.borderLight, bottom: Math.max(92, insets.bottom + 64) }]}>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={handleBatchMove}
            style={styles.batchActionBtn}
            hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            accessibilityRole="button"
          >
            <Icon name="folder" size={20} color={colors.primary} />
            <Text numberOfLines={1} adjustsFontSizeToFit style={[typography.caption2, { color: colors.textPrimary, marginTop: 4 }]}>
              {t.common.move}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={handleBatchMerge}
            disabled={selectedIds.size < 2}
            style={[styles.batchActionBtn, selectedIds.size < 2 && { opacity: 0.4 }]}
            hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            accessibilityRole="button"
          >
            <Icon name="doc.on.doc" size={20} color={colors.primary} />
            <Text numberOfLines={1} adjustsFontSizeToFit style={[typography.caption2, { color: colors.textPrimary, marginTop: 4 }]}>
              {t.library.mergeSelected}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => void handleBatchToggleFavorite()}
            style={styles.batchActionBtn}
            hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            accessibilityRole="button"
          >
            <Icon name="star" size={20} color={colors.favorite} />
            <Text numberOfLines={1} adjustsFontSizeToFit style={[typography.caption2, { color: colors.textPrimary, marginTop: 4 }]}>
              {t.favorites.title}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => void handleBatchExport()}
            disabled={toolkitBusyText !== null}
            style={styles.batchActionBtn}
            hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            accessibilityRole="button"
          >
            <Icon name="square.and.arrow.up" size={20} color={colors.primary} />
            <Text numberOfLines={1} adjustsFontSizeToFit style={[typography.caption2, { color: colors.textPrimary, marginTop: 4 }]}>
              {t.common.share}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => void handleBatchDelete()}
            style={styles.batchActionBtn}
            hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            accessibilityRole="button"
          >
            <Icon name="trash" size={20} color={colors.dangerText} />
            <Text numberOfLines={1} adjustsFontSizeToFit style={[typography.caption2, { color: colors.dangerText, marginTop: 4 }]}>
              {t.common.delete}
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Document Action Modal – runs the chosen action once the menu is gone */}
      <DocumentActionModal
        visible={activeDocForAction !== null}
        document={activeDocForAction}
        onClose={() => setActiveDocForAction(null)}
        onRename={(doc) => handleRenameDocument(doc)}
        onMove={(doc) => router.push({ pathname: '/sheets/move', params: { documentId: doc.id } })}
        onDuplicate={(doc) => handleDuplicateDocument(doc)}
        onDelete={(doc) => void handleDeleteDocument(doc)}
        onToggleFavorite={async (doc) => {
          await documentRepository.toggleFavorite(doc.id);
          await loadData();
        }}
        onEditTags={(doc) => setActiveDocForTags(doc)}
        onShowText={ocrService.available ? (doc) => router.push({ pathname: '/sheets/text', params: { documentId: doc.id, title: doc.title } }) : undefined}
      />

      <TrashModal
        visible={trashOpen}
        onClose={() => setTrashOpen(false)}
        onRestored={() => void loadData()}
      />

      <TagEditModal
        visible={activeDocForTags !== null}
        documentId={activeDocForTags?.id ?? ''}
        initialTags={activeDocForTags?.tags ?? []}
        onClose={() => setActiveDocForTags(null)}
        onSaved={() => void loadData()}
      />

      {/* Folder Options Modal (Rename/Delete folder) */}
      <FolderOptionsModal
        visible={activeFolderForOptions !== null}
        folder={activeFolderForOptions}
        onClose={() => setActiveFolderForOptions(null)}
        onRename={handleRenameFolder}
        onDelete={handleDeleteFolder}
      />

      {/* Generic Prompt Modal for Name input */}
      <PromptModal
        visible={promptState.visible}
        title={promptState.title}
        initialValue={promptState.initialValue}
        placeholder={promptState.placeholder}
        onClose={() => setPromptState((prev) => ({ ...prev, visible: false }))}
        onConfirm={promptState.onConfirm}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  pillsContainer: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 6,
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  columnWrapper: {
    gap: 12,
  },
  listContainer: {
    paddingTop: 8,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 40,
  },
  emptyIconCircle: {
    width: 88,
    height: 88,
    ...capsule(88),
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    textAlign: 'center',
  },
  emptySubtitle: {
    textAlign: 'center',
    lineHeight: 20,
  },
  emptyFolderActions: {
    marginTop: 16,
    alignItems: 'center',
    gap: 8,
  },
  busyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 16,
    minHeight: 44,
    gap: 8,
    borderBottomWidth: hairline,
  },
  busyCancelBtn: {
    minHeight: 44,
    paddingHorizontal: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  selectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 6,
    borderWidth: hairline,
    ...corner(radius.md),
  },
  selectionHeaderBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  batchBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 92,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderWidth: hairline,
    ...corner(radius.lg),
  },
  batchActionBtn: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
});
