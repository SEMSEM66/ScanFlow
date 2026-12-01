import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockStore = new Map<string, string>();

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlockThisDeviceOnly',
  getItemAsync: async (key: string) => mockStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    mockStore.set(key, value);
  },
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
  },
  pages: [{ id: 'p1', pageNumber: 1 }],
};

const appliedTitles: string[] = [];

jest.mock('../src/services/DocumentRepository', () => ({
  documentRepository: {
    getById: async (id: string) => (id === 'doc_1' ? mockDoc : null),
    applySmartTitleIfAuto: async (id: string, title: string) => {
      appliedTitles.push(title);
      return true;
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
    mockStore.clear();
    appliedTitles.length = 0;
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
    });
  });
});
