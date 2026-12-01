import * as SecureStore from 'expo-secure-store';
import { documentRepository } from './DocumentRepository';
import { folderRepository } from './FolderRepository';
import {
  DEFAULT_SMART_NAMING_TEMPLATE,
  formatSmartDocumentTitle,
  normalizeCustomTagRules,
  parseCustomTagRules,
  serializeCustomTagRules,
  suggestTagsFromOcr,
  type CustomTagRule,
} from '../utils/organization';
import { safeWarn } from '../utils/safeLog';

const TEMPLATE_KEY = 'scanflow_smart_naming_template';
const ENABLED_KEY = 'scanflow_smart_naming_enabled';
const COUNTER_KEY = 'scanflow_smart_naming_counter';
const CUSTOM_TAG_RULES_KEY = 'scanflow_custom_tag_rules';

const CONFIG_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

const RULES_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export class SmartNamingService {
  private templateCache: string | null = null;
  private enabledCache: boolean | null = null;
  private customRulesCache: CustomTagRule[] | null = null;

  async isEnabled(): Promise<boolean> {
    if (this.enabledCache !== null) return this.enabledCache;
    try {
      const val = await SecureStore.getItemAsync(ENABLED_KEY);
      this.enabledCache = val !== 'false';
    } catch {
      this.enabledCache = true;
    }
    return this.enabledCache;
  }

  async setEnabled(enabled: boolean): Promise<void> {
    this.enabledCache = enabled;
    try {
      await SecureStore.setItemAsync(ENABLED_KEY, enabled ? 'true' : 'false', CONFIG_OPTS);
    } catch (err) {
      safeWarn('[SmartNamingService] Could not save enabled state:', err);
    }
  }

  async getTemplate(): Promise<string> {
    if (this.templateCache !== null) return this.templateCache;
    try {
      const val = await SecureStore.getItemAsync(TEMPLATE_KEY);
      this.templateCache = val?.trim() || DEFAULT_SMART_NAMING_TEMPLATE;
    } catch {
      this.templateCache = DEFAULT_SMART_NAMING_TEMPLATE;
    }
    return this.templateCache;
  }

  async setTemplate(template: string): Promise<void> {
    const clean = template.trim() || DEFAULT_SMART_NAMING_TEMPLATE;
    this.templateCache = clean;
    try {
      await SecureStore.setItemAsync(TEMPLATE_KEY, clean, CONFIG_OPTS);
    } catch (err) {
      safeWarn('[SmartNamingService] Could not save template:', err);
    }
  }

  async getCustomTagRules(): Promise<CustomTagRule[]> {
    if (this.customRulesCache !== null) return this.customRulesCache;
    try {
      const raw = await SecureStore.getItemAsync(CUSTOM_TAG_RULES_KEY, RULES_OPTS);
      this.customRulesCache = parseCustomTagRules(raw);
    } catch {
      this.customRulesCache = [];
    }
    return this.customRulesCache;
  }

  async setCustomTagRules(rules: readonly CustomTagRule[]): Promise<CustomTagRule[]> {
    const clean = normalizeCustomTagRules(rules);
    this.customRulesCache = clean;
    try {
      await SecureStore.setItemAsync(
        CUSTOM_TAG_RULES_KEY,
        serializeCustomTagRules(clean),
        RULES_OPTS
      );
    } catch (err) {
      safeWarn('[SmartNamingService] Could not save custom tag rules:', err);
    }
    return clean;
  }

  /**
   * Generates the next monotonic 1-based counter for the given date (defaulting to today).
   * Monotonic per day (YYYY-MM-DD:N) and stored securely in SecureStore CONFIG_OPTS.
   */
  async getNextCounter(timestampMs: number = Date.now()): Promise<number> {
    const d = new Date(timestampMs);
    const datePrefix = [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0'),
    ].join('-');
    let nextCount = 1;
    try {
      const stored = await SecureStore.getItemAsync(COUNTER_KEY, CONFIG_OPTS);
      if (stored && stored.startsWith(`${datePrefix}:`)) {
        const current = parseInt(stored.slice(datePrefix.length + 1), 10);
        if (Number.isFinite(current) && current >= 1) {
          nextCount = current + 1;
        }
      }
    } catch {
      nextCount = 1;
    }
    try {
      await SecureStore.setItemAsync(COUNTER_KEY, `${datePrefix}:${nextCount}`, CONFIG_OPTS);
    } catch (err) {
      safeWarn('[SmartNamingService] Could not persist counter:', err);
    }
    return nextCount;
  }

  /**
   * Called when OCR finishes recognizing page 1 of a document.
   * If auto-naming is enabled and the document still has `title_auto = 1`,
   * generates a smart title and updates the document without overwriting any user edit.
   */
  async onPageOcrCompleted(
    documentId: string,
    pageNumber: number,
    ocrText: string
  ): Promise<boolean> {
    if (pageNumber !== 1) return false;
    const enabled = await this.isEnabled();
    if (!enabled) return false;

    const existing = await documentRepository.getById(documentId);
    if (!existing) {
      return false;
    }

    // Debate Guard (#187): Only auto-suggest tags on the first OCR pass of a newly scanned
    // auto-titled document (before applySmartTitleIfAuto flips titleAuto = false), so
    // user-deleted auto-tags never reappear on re-OCR after crop or rotation.
    if (!existing.document.titleAuto) {
      return false; // Title was already customized by the user or already auto-named
    }

    if ((existing.document.tags ?? []).length === 0) {
      const customRules = await this.getCustomTagRules();
      const suggestedTags = suggestTagsFromOcr(ocrText, customRules);
      if (suggestedTags.length > 0) {
        await documentRepository.setTags(documentId, suggestedTags);
      }
    }

    let folderName: string | null = null;
    if (existing.document.folderId) {
      const folder = await folderRepository.getById(existing.document.folderId);
      folderName = folder?.name ?? null;
    }

    const template = await this.getTemplate();
    const counter = template.includes('{counter}')
      ? await this.getNextCounter(existing.document.createdAt)
      : 1;
    const smartTitle = formatSmartDocumentTitle(template, {
      timestampMs: existing.document.createdAt,
      folderName,
      ocrText,
      counter,
    });

    return documentRepository.applySmartTitleIfAuto(documentId, smartTitle);
  }
}

export const smartNamingService = new SmartNamingService();
