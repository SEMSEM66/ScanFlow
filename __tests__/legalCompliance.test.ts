/// <reference types="node" />

import { describe, expect, it } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..');

describe('LegalModal compliance & G10 sync', () => {
  const pkgJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
  };
  const legalSource = fs.readFileSync(path.join(ROOT, 'src/components/LegalModal.tsx'), 'utf8');

  it('lists MIT licenses for every third-party runtime dependency in package.json', () => {
    const deps = Object.keys(pkgJson.dependencies);
    for (const dep of deps) {
      if (dep === 'expo' || dep.startsWith('expo-')) {
        expect(legalSource).toContain('Expo SDK');
        continue;
      }
      if (dep === 'react' || dep === 'react-dom' || dep === 'react-native') {
        expect(legalSource).toContain('React & React Native');
        continue;
      }
      expect(legalSource).toContain(dep);
    }
  });

  it('explicitly includes slider, segmented-control, and worklets licenses', () => {
    expect(legalSource).toContain('@react-native-community/slider');
    expect(legalSource).toContain('@react-native-segmented-control/segmented-control');
    expect(legalSource).toContain('react-native-worklets');
  });

  it('documents StoreKit boolean Keychain cache, 30-day Trash retention, and opt-in QR history in DE and EN', () => {
    // StoreKit boolean Keychain cache
    expect(legalSource).toContain('boolescher Status lokal im iOS Keychain');
    expect(legalSource).toContain('boolean status is cached securely in the iOS Keychain');

    // 30-day Trash retention
    expect(legalSource).toContain('30 Tage im lokalen Papierkorb');
    expect(legalSource).toContain('30 days in the local Trash');

    // Opt-in local QR history
    expect(legalSource).toContain('optionale QR-Code-Verlauf');
    expect(legalSource).toContain('optional QR scan history');
  });
});
