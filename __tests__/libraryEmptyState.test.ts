import { describe, expect, it } from '@jest/globals';
import { getLibraryEmptyState } from '../src/utils/libraryEmptyState';

describe('Library Empty State Logic (pure)', () => {
  it('returns emptyLibrary when there are no documents and no active filters', () => {
    const result = getLibraryEmptyState({
      totalDocumentCount: 0,
      filteredDocumentCount: 0,
      isFiltered: false,
    });

    expect(result.kind).toBe('emptyLibrary');
    expect(result.action).toBe('scan');
    expect(result.actionTitleKey).toBe('startScan');
  });

  it('returns emptyFilter with resetFilter action when favorites filter has no matches but library has documents', () => {
    const result = getLibraryEmptyState({
      totalDocumentCount: 12,
      filteredDocumentCount: 0,
      isFiltered: true,
      filterType: 'favorites',
    });

    expect(result.kind).toBe('emptyFilter');
    expect(result.action).toBe('resetFilter');
    expect(result.titleKey).toBe('noFavorites');
    expect(result.actionTitleKey).toBe('resetFilter');
  });

  it('returns emptyFilter with emptyFolderTitle when an active folder is empty', () => {
    const result = getLibraryEmptyState({
      totalDocumentCount: 5,
      filteredDocumentCount: 0,
      isFiltered: true,
      filterType: 'folder',
      folderName: 'Steuern',
    });

    expect(result.kind).toBe('emptyFilter');
    expect(result.action).toBe('resetFilter');
    expect(result.titleKey).toBe('emptyFolderTitle');
  });

  it('returns emptyFilter when tag or search filter has 0 matches', () => {
    const result = getLibraryEmptyState({
      totalDocumentCount: 20,
      filteredDocumentCount: 0,
      isFiltered: true,
      filterType: 'search',
    });

    expect(result.kind).toBe('emptyFilter');
    expect(result.action).toBe('resetFilter');
    expect(result.subtitleKey).toBe('noResultsHint');
  });

  it('returns emptyFilter with noFilterMatches when a smart filter (unfiled/untagged/last 30 days) has 0 matches', () => {
    const result = getLibraryEmptyState({
      totalDocumentCount: 15,
      filteredDocumentCount: 0,
      isFiltered: true,
      filterType: 'smart',
    });

    expect(result.kind).toBe('emptyFilter');
    expect(result.titleKey).toBe('noFilterMatches');
    expect(result.subtitleKey).toBe('resetFilterSubtitle');
    expect(result.action).toBe('resetFilter');
    expect(result.actionTitleKey).toBe('resetFilter');
  });

  it('returns error kind with retry action when database query fails', () => {
    const result = getLibraryEmptyState({
      totalDocumentCount: 0,
      filteredDocumentCount: 0,
      isFiltered: false,
      error: new Error('SQLite DB disk I/O error'),
    });

    expect(result.kind).toBe('error');
    expect(result.action).toBe('retry');
    expect(result.actionTitleKey).toBe('retry');
    expect(result.subtitleKey).toBe('SQLite DB disk I/O error');
  });
});
