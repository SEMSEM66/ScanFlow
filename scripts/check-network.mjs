#!/usr/bin/env node
/**
 * Automated Network & Zero-Tracking Audit Quality Gate (SEC-1 / G1).
 * Asserts that ScanFlow contains 0 network requests, 0 telemetry calls,
 * and 0 third-party tracking/analytics dependencies.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.cwd();
const SEARCH_DIRS = ['src', 'app', 'modules'];

// Forbidden network/telemetry patterns
export const FORBIDDEN_PATTERNS = [
  { name: 'JavaScript fetch() call', regex: /(?:(?<![.\w$])fetch\s*\(|\bwindow\.fetch\s*\(|\bglobalThis\.fetch\s*\()/g },
  { name: 'XMLHttpRequest', regex: /\bnew\s+XMLHttpRequest\b|\bXMLHttpRequest\b/g },
  { name: 'WebSocket', regex: /\bnew\s+WebSocket\b|\bWebSocket\b/g },
  { name: 'navigator.sendBeacon', regex: /\bsendBeacon\s*\(/g },
  { name: 'Swift URLSession', regex: /\bURLSession\b/g },
  { name: 'Swift NWConnection', regex: /\bNWConnection\b/g },
  { name: 'WebKit WKWebView', regex: /\bWKWebView\b/g },
  { name: 'Axios import/call', regex: /\bfrom\s+['"]axios['"]|\brequire\(['"]axios['"]\)/gi },
  { name: 'Analytics/Tracking SDK', regex: /\b(from\s+['"]@?(firebase|amplitude|sentry|mixpanel|datadog|appsflyer|adjust|segment)[\/'"]|telemetryClient)/gi },
  { name: 'Hardcoded API/Cloud Endpoint', regex: /https?:\/\/(api\.|backend\.|cloud\.|track\.|analytics\.)/gi },
];

/**
 * Anchored exact file + pattern allowlist entries.
 * Notice: 'http:' and 'https:' are strictly excluded so arbitrary network calls cannot bypass the gate.
 */
export const ALLOWED_EXCEPTIONS = [
  // 1. Apple subscription management link in settings UI
  {
    file: 'app/(tabs)/(settings)/index.tsx',
    pattern: /https:\/\/apps\.apple\.com\/account\/subscriptions/,
  },
  // 2. OpenXML namespace URIs in docxBuilder (static XML identifiers for DOCX export)
  {
    file: 'src/docx/docxBuilder.ts',
    pattern: /http:\/\/schemas\.openxmlformats\.org\/|http:\/\/purl\.org\/|http:\/\/www\.w3\.org\/2001\/XMLSchema-instance/,
  },
  // 3. Scheme classifiers in barcode / QR scanner
  {
    file: 'src/tools/barcode.ts',
    pattern: /\^https\?:\\\/\\\/|https\?:\/\//,
  },
  // 4. SkSL shader function 'fetch' inside Skia enhancement shader
  {
    file: 'src/imaging/shaders.ts',
    pattern: /float3\s+fetch|c0\s*=\s*fetch\(|fetch\(p/,
  },
];

export function isException(relPath, line) {
  const normalizedPath = relPath.replace(/\\/g, '/');
  return ALLOWED_EXCEPTIONS.some((exc) => {
    if (typeof exc === 'string') {
      return line.includes(exc);
    }
    const fileMatches =
      normalizedPath === exc.file ||
      normalizedPath.endsWith('/' + exc.file) ||
      normalizedPath.endsWith(exc.file);
    if (!fileMatches) return false;

    if (exc.pattern instanceof RegExp) {
      return exc.pattern.test(line);
    }
    if (typeof exc.pattern === 'string') {
      return line.includes(exc.pattern);
    }
    return true;
  });
}

export function scanSource(content, relativePath = 'unknown.ts') {
  const lines = content.split('\n');
  const violations = [];
  const normalizedPath = relativePath.replace(/\\/g, '/');

  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
      return; // Skip comments
    }

    for (const pattern of FORBIDDEN_PATTERNS) {
      if (pattern.regex.test(line)) {
        if (!isException(normalizedPath, line)) {
          violations.push({
            file: normalizedPath,
            line: index + 1,
            pattern: pattern.name,
            snippet: trimmed.slice(0, 100),
          });
        }
      }
      pattern.regex.lastIndex = 0;
    }
  });

  return violations;
}

export function scanFile(filePath) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const relativePath = path.relative(ROOT, filePath);
  return scanSource(content, relativePath);
}

export function traverse(dir) {
  let results = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== '__tests__') {
        results = results.concat(traverse(fullPath));
      }
    } else if (
      entry.isFile() &&
      /\.(ts|tsx|js|mjs|swift)$/.test(entry.name) &&
      !entry.name.endsWith('.d.ts')
    ) {
      results.push(fullPath);
    }
  }

  return results;
}

export function checkNetwork() {
  const allFiles = SEARCH_DIRS.flatMap((dir) => {
    const p = path.join(ROOT, dir);
    return fs.existsSync(p) ? traverse(p) : [];
  });

  const allViolations = allFiles.flatMap(scanFile);
  return { filesCount: allFiles.length, violations: allViolations };
}

function main() {
  const { filesCount, violations } = checkNetwork();

  if (violations.length > 0) {
    console.error(`\x1b[31mcheck:network – FAILED (${violations.length} unauthorized network/telemetry patterns found):\x1b[0m`);
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line} [${v.pattern}]: ${v.snippet}`);
    }
    process.exit(1);
  }

  console.log(`check:network – OK (0 network calls, 0 trackers across ${filesCount} files in ${SEARCH_DIRS.join(', ')})`);
}

// Only invoke main when run directly from CLI
const currentFilePath = fileURLToPath(import.meta.url);
const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === currentFilePath || invokedPath.endsWith('check-network.mjs') || invokedPath.endsWith('check-network')) {
  main();
}
