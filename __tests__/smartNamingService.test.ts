import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const store = new Map<string, string>();

const mockGetItemAsync = jest.fn(async (key: string) => store.get(key) ?? null);
const mockSetItemAsync = jest.fn(async (key: string, value: string) => {
  store.set(key, value);
});

const mockDocRepo = {
  getById: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  setTags: jest.fn<(...args: unknown[]) => Promise<void>>(),
  applySmartTitleIfAuto: jest.fn<(...args: unknown[]) => Promise<boolean>>(),
};

const mockFolderRepo = {
  getById: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
};

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'after_first_unlock',
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'when_unlocked',
  getItemAsync: (key: string) => mockGetItemAsync(key),
  setItemAsync: (key: string, value: string) => mockSetItemAsync(key, value),
}));

jest.mock('../src/services/DocumentRepository', () => ({
  get documentRepository() {
    return mockDocRepo;
  },
}));

jest.mock('../src/services/FolderRepository', () => ({
  get folderRepository() {
    return mockFolderRepo;
  },
}));

import { SmartNamingService } from '../src/services/SmartNamingService';

describe('QA3-3: SmartNamingService counter & tag-deletion guards', () => {
  let service: SmartNamingService;

  beforeEach(() => {
    jest.clearAllMocks();
    store.clear();
    service = new SmartNamingService();
    mockDocRepo.setTags.mockResolvedValue(undefined);
    mockDocRepo.applySmartTitleIfAuto.mockResolvedValue(true);
    mockFolderRepo.getById.mockResolvedValue(null);
  });

  it('does not increment daily counter when template does not contain {counter}', async () => {
    await service.setTemplate('Scan {date} {time}');
    mockSetItemAsync.mockClear();

    mockDocRepo.getById.mockResolvedValue({
      document: {
        id: 'doc_1',
        titleAuto: true,
        tags: [],
        folderId: null,
        createdAt: new Date(2026, 10, 5, 10, 30).getTime(),
      },
      pages: [],
    });

    const applied = await service.onPageOcrCompleted('doc_1', 1, 'Rechnung Nr 123');
    expect(applied).toBe(true);
    expect(mockSetItemAsync).not.toHaveBeenCalledWith(
      'scanflow_smart_naming_counter',
      expect.any(String)
    );
    expect(mockDocRepo.applySmartTitleIfAuto).toHaveBeenCalledTimes(1);
  });

  it('increments daily counter when template includes {counter}', async () => {
    await service.setTemplate('Scan {date} #{counter}');
    mockSetItemAsync.mockClear();

    mockDocRepo.getById.mockResolvedValue({
      document: {
        id: 'doc_2',
        titleAuto: true,
        tags: [],
        folderId: null,
        createdAt: new Date(2026, 10, 5, 10, 30).getTime(),
      },
      pages: [],
    });

    const applied = await service.onPageOcrCompleted('doc_2', 1, 'Rechnung Nr 456');
    expect(applied).toBe(true);
    expect(mockSetItemAsync).toHaveBeenCalledWith(
      'scanflow_smart_naming_counter',
      '2026-11-05:1'
    );
    expect(mockDocRepo.applySmartTitleIfAuto).toHaveBeenCalledWith(
      'doc_2',
      expect.stringContaining('#001')
    );
  });

  it('does not re-apply auto-suggested tags on re-OCR when titleAuto is false', async () => {
    mockDocRepo.getById.mockResolvedValue({
      document: {
        id: 'doc_3',
        titleAuto: false,
        tags: [],
        folderId: null,
        createdAt: Date.now(),
      },
      pages: [],
    });

    const applied = await service.onPageOcrCompleted('doc_3', 1, 'Rechnung MwSt IBAN');
    expect(applied).toBe(false);
    expect(mockDocRepo.setTags).not.toHaveBeenCalled();
    expect(mockDocRepo.applySmartTitleIfAuto).not.toHaveBeenCalled();
  });

  it('suggests tags on first OCR pass when titleAuto is true and tags are empty', async () => {
    mockDocRepo.getById.mockResolvedValue({
      document: {
        id: 'doc_4',
        titleAuto: true,
        tags: [],
        folderId: null,
        createdAt: Date.now(),
      },
      pages: [],
    });

    await service.onPageOcrCompleted('doc_4', 1, 'Rechnung vom 05.11.2026');
    expect(mockDocRepo.setTags).toHaveBeenCalledTimes(1);
    expect(mockDocRepo.applySmartTitleIfAuto).toHaveBeenCalledTimes(1);
  });
});
