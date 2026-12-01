import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockStore = new Map<string, string>();
const mockSetItemAsync = jest.fn(async (key: string, value: string) => {
  mockStore.set(key, value);
});

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlockThisDeviceOnly',
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'whenUnlockedThisDeviceOnly',
  getItemAsync: async (key: string) => mockStore.get(key) ?? null,
  setItemAsync: (key: string, value: string) => mockSetItemAsync(key, value),
  deleteItemAsync: async (key: string) => {
    mockStore.delete(key);
  },
}));

const mockDoc = {
  document: {
    id: 'doc_1',
    title: 'Scan 2026-11-29 10-00',
    folderId: 'folder_1',
    createdAt: new Date('2026-11-29T10:00:00Z').getTime(),
    titleAuto: true,
    tags: [] as string[],
  },
  pages: [{ id: 'p1', pageNumber: 1 }],
};

const appliedTitles: string[] = [];
const appliedTagSets: string[][] = [];

jest.mock('../src/services/DocumentRepository', () => ({
  documentRepository: {
    getById: async (id: string) => (id === 'doc_1' ? mockDoc : null),
    applySmartTitleIfAuto: async (_id: string, title: string) => {
      appliedTitles.push(title);
      return true;
    },
    setTags: async (_id: string, tags: string[]) => {
      appliedTagSets.push(tags);
      mockDoc.document.tags = tags;
      return tags;
    },
  },
}));

jest.mock('../src/services/FolderRepository', () => ({
  folderRepository: {
    getById: async (id: string) => (id === 'folder_1' ? { id: 'folder_1', name: 'Steuern' } : null),
  },
}));

import { SmartNamingService } from '../src/services/SmartNamingService';

describe('SmartNamingService', () => {
  let service: SmartNamingService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockStore.clear();
    appliedTitles.length = 0;
    appliedTagSets.length = 0;
    mockDoc.document.createdAt = new Date('2026-11-29T10:00:00Z').getTime();
    mockDoc.document.titleAuto = true;
    mockDoc.document.tags = [];
    service = new SmartNamingService();
  });

  describe('Monotonic Per-Day Counter (QA-3)', () => {
    it('increments monotonically on the same day (1, 2, 3)', async () => {
      const today = new Date(2026, 10, 29, 12, 0, 0).getTime();

      const c1 = await service.getNextCounter(today);
      expect(c1).toBe(1);

      const c2 = await service.getNextCounter(today);
      expect(c2).toBe(2);

      const c3 = await service.getNextCounter(today);
      expect(c3).toBe(3);

      expect(mockStore.get('scanflow_smart_naming_counter')).toBe('2026-11-29:3');
    });

    it('resets to 1 on a new day', async () => {
      const day1 = new Date(2026, 10, 29, 12, 0, 0).getTime();
      const day2 = new Date(2026, 10, 30, 12, 0, 0).getTime();

      expect(await service.getNextCounter(day1)).toBe(1);
      expect(await service.getNextCounter(day1)).toBe(2);

      expect(await service.getNextCounter(day2)).toBe(1);
      expect(mockStore.get('scanflow_smart_naming_counter')).toBe('2026-11-30:1');
    });
  });

  describe('onPageOcrCompleted', () => {
    it('applies smart naming with monotonic counter to auto-titled page 1', async () => {
      await service.setTemplate('{date}_{counter}');

      const res = await service.onPageOcrCompleted('doc_1', 1, 'Rechnung Telekom');
      expect(res).toBe(true);
      expect(appliedTitles).toHaveLength(1);
      expect(appliedTitles[0]).toBe('2026-11-29_001');

      // Next document on the same day gets 002
      const res2 = await service.onPageOcrCompleted('doc_1', 1, 'Rechnung Vodafone');
      expect(res2).toBe(true);
      expect(appliedTitles).toHaveLength(2);
      expect(appliedTitles[1]).toBe('2026-11-29_002');
    });

    it('ignores page numbers > 1', async () => {
      const res = await service.onPageOcrCompleted('doc_1', 2, 'Some text');
      expect(res).toBe(false);
      expect(appliedTitles).toHaveLength(0);
      expect(appliedTagSets).toHaveLength(0);
    });

    it('applies suggested OCR tags only when document has no existing tags', async () => {
      await service.onPageOcrCompleted('doc_1', 1, 'Telekom Rechnung IBAN DE89370400440532013000');
      expect(appliedTagSets).toEqual([['Rechnung']]);

      // Subsequent OCR does not overwrite existing tags
      await service.onPageOcrCompleted('doc_1', 1, 'Steuerbescheid Finanzamt');
      expect(appliedTagSets).toHaveLength(1);
      expect(mockDoc.document.tags).toEqual(['Rechnung']);
    });

    it('does not overwrite user-set tags or custom title', async () => {
      mockDoc.document.titleAuto = false;
      mockDoc.document.tags = ['Privat'];

      const res = await service.onPageOcrCompleted('doc_1', 1, 'Rechnung Finanzamt');
      expect(res).toBe(false);
      expect(appliedTitles).toHaveLength(0);
      expect(appliedTagSets).toHaveLength(0);
      expect(mockDoc.document.tags).toEqual(['Privat']);
    });
  });

  describe('QA3-3: counter & tag-deletion guards', () => {
    it('does not increment daily counter when template does not contain {counter}', async () => {
      await service.setTemplate('Scan {date} {time}');
      mockSetItemAsync.mockClear();

      const applied = await service.onPageOcrCompleted('doc_1', 1, 'Rechnung Nr 123');
      expect(applied).toBe(true);
      expect(mockSetItemAsync).not.toHaveBeenCalledWith(
        'scanflow_smart_naming_counter',
        expect.any(String)
      );
      expect(appliedTitles).toHaveLength(1);
    });

    it('increments daily counter when template includes {counter}', async () => {
      await service.setTemplate('Scan {date} #{counter}');
      mockSetItemAsync.mockClear();

      const applied = await service.onPageOcrCompleted('doc_1', 1, 'Rechnung Nr 456');
      expect(applied).toBe(true);
      expect(mockSetItemAsync).toHaveBeenCalledWith(
        'scanflow_smart_naming_counter',
        '2026-11-29:1'
      );
      expect(appliedTitles[0]).toContain('#001');
    });

    it('does not re-apply auto-suggested tags on re-OCR when titleAuto is false and tags are empty', async () => {
      mockDoc.document.titleAuto = false;
      mockDoc.document.tags = [];

      const applied = await service.onPageOcrCompleted('doc_1', 1, 'Rechnung MwSt IBAN');
      expect(applied).toBe(false);
      expect(appliedTagSets).toHaveLength(0);
      expect(appliedTitles).toHaveLength(0);
    });
  });
});
