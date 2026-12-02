export interface LibraryEmptyStateInput {
  totalDocumentCount: number;
  filteredDocumentCount: number;
  isFiltered: boolean;
  filterType?: 'favorites' | 'folder' | 'tag' | 'search' | 'smart' | 'none';
  folderName?: string | null;
  error?: Error | string | null;
}

export type EmptyStateAction = 'scan' | 'resetFilter' | 'retry';

export interface LibraryEmptyStateViewModel {
  kind: 'emptyLibrary' | 'emptyFilter' | 'error';
  titleKey: string;
  subtitleKey: string;
  action: EmptyStateAction;
  actionTitleKey: string;
  icon: string;
}

/**
 * Pure state calculation for the Library empty / error view.
 * Distinguishes empty overall library from empty filters (favorites, folder, tag, search)
 * and database errors.
 */
export function getLibraryEmptyState({
  totalDocumentCount,
  filteredDocumentCount,
  isFiltered,
  filterType = 'none',
  error = null,
}: LibraryEmptyStateInput): LibraryEmptyStateViewModel {
  if (error) {
    return {
      kind: 'error',
      titleKey: 'error',
      subtitleKey: typeof error === 'string' ? error : error.message || 'error',
      action: 'retry',
      actionTitleKey: 'retry',
      icon: 'exclamationmark.triangle',
    };
  }

  if (isFiltered || filteredDocumentCount === 0 && totalDocumentCount > 0) {
    let titleKey = 'noItems';
    if (filterType === 'favorites') {
      titleKey = 'noFavorites';
    } else if (filterType === 'folder') {
      titleKey = 'emptyFolderTitle';
    } else if (filterType === 'smart') {
      titleKey = 'noFilterMatches';
    }

    return {
      kind: 'emptyFilter',
      titleKey,
      subtitleKey: filterType === 'search' ? 'noResultsHint' : 'resetFilterSubtitle',
      action: 'resetFilter',
      actionTitleKey: 'resetFilter',
      icon: filterType === 'favorites' ? 'star.slash' : filterType === 'folder' ? 'folder' : 'line.3.horizontal.decrease.circle',
    };
  }

  return {
    kind: 'emptyLibrary',
    titleKey: 'emptyTitle',
    subtitleKey: 'emptySubtitle',
    action: 'scan',
    actionTitleKey: 'startScan',
    icon: 'doc.text',
  };
}
