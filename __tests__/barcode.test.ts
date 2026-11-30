import { describe, expect, it } from '@jest/globals';
import {
  formatEuroCents,
  formatIban,
  isValidBic,
  isValidIban,
  parseEpc,
  parseEpcAmount,
} from '../src/tools/epc';
import {
  classifyBarcode,
  decodeDomain,
  decodePunycodeLabel,
  isHomographPhishing,
  isIpAddressHost,
  isPureLatinDomain,
  normalizeBarcodeType,
  parseWifi,
  toScannedCode,
  urlHasBackslashAuthority,
  urlHasUserInfo,
  urlHost,
  urlSecurityWarnings,
} from '../src/tools/barcode';

const epc = (lines: string[], sep = '\n') => lines.join(sep);

const VALID_002 = epc([
  'BCD',
  '002',
  '1',
  'SCT',
  'COBADEFFXXX',
  'Stadtwerke Musterstadt',
  'DE89 3704 0044 0532 0130 00',
  'EUR123.45',
  'GDDS',
  '',
  'Rechnung 2026-11 Kd-Nr. 4711',
]);

describe('EPC / GiroCode parser', () => {
  it('parses a complete version 002 payload', () => {
    const r = parseEpc(VALID_002);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.payment).toEqual({
      version: '002',
      characterSet: 1,
      bic: 'COBADEFFXXX',
      name: 'Stadtwerke Musterstadt',
      iban: 'DE89370400440532013000',
      amountCents: 12345,
      purpose: 'GDDS',
      reference: null,
      text: 'Rechnung 2026-11 Kd-Nr. 4711',
      information: null,
      warnings: undefined,
    });
  });

  it('accepts CRLF line endings, omitted trailing lines, no BIC and no amount in 002', () => {
    const r = parseEpc(epc(['BCD', '002', '1', 'SCT', '', 'Max Mustermann', 'DE89370400440532013000'], '\r\n'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.payment.bic).toBeNull();
    expect(r.payment.amountCents).toBeNull();
    expect(r.payment.text).toBeNull();
  });

  it('accepts a structured reference and umlauts in the name', () => {
    const r = parseEpc(epc(['BCD', '002', '1', 'SCT', '', 'Müller & Söhne GmbH', 'DE89370400440532013000', 'EUR5', '', 'RF18539007547034']));
    expect(r.ok && r.payment.reference).toBe('RF18539007547034');
    expect(r.ok && r.payment.name).toBe('Müller & Söhne GmbH');
    expect(r.ok && r.payment.amountCents).toBe(500);
  });

  it('detects and strips BiDi override and control characters in EPC fields', () => {
    const taintedEpc = epc([
      'BCD',
      '002',
      '1',
      'SCT',
      'COBADEFFXXX',
      'Fake\u202EBank\u202C AG\u0007',
      'DE89 3704 0044 0532 0130 00',
      'EUR10.00',
      '',
      '',
      'Rechnung Kd-Nr. \u202D1234\u202C',
    ]);
    const r = parseEpc(taintedEpc);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.payment.warnings).toContain('bidi_override');
    expect(r.payment.warnings).toContain('control_characters');
    expect(r.payment.name).toBe('FakeBank AG');
    expect(r.payment.text).toBe('Rechnung Kd-Nr. 1234');
  });

  it('requires the BIC in version 001', () => {
    expect(parseEpc(epc(['BCD', '001', '1', 'SCT', '', 'X', 'DE89370400440532013000']))).toEqual({ ok: false, error: 'missing_bic' });
  });

  it('rejects malformed payloads with a specific error', () => {
    const base = ['BCD', '002', '1', 'SCT', 'COBADEFFXXX', 'Name', 'DE89370400440532013000', 'EUR1.00'];
    const withField = (i: number, v: string) => epc(base.map((x, j) => (j === i ? v : x)));
    expect(parseEpc('hello')).toEqual({ ok: false, error: 'not_epc' });
    expect(parseEpc(withField(1, '003'))).toEqual({ ok: false, error: 'unsupported_version' });
    expect(parseEpc(withField(2, '9'))).toEqual({ ok: false, error: 'unsupported_charset' });
    expect(parseEpc(withField(3, 'INST'))).toEqual({ ok: false, error: 'unsupported_identification' });
    expect(parseEpc(withField(4, 'XX'))).toEqual({ ok: false, error: 'invalid_bic' });
    expect(parseEpc(withField(5, ''))).toEqual({ ok: false, error: 'missing_name' });
    expect(parseEpc(withField(6, 'DE89370400440532013001'))).toEqual({ ok: false, error: 'invalid_iban' });
    expect(parseEpc(withField(7, 'USD1.00'))).toEqual({ ok: false, error: 'invalid_amount' });
    expect(parseEpc(withField(7, 'EUR0.00'))).toEqual({ ok: false, error: 'invalid_amount' });
    expect(parseEpc(withField(7, 'EUR1,50'))).toEqual({ ok: false, error: 'invalid_amount' });
    expect(parseEpc([...base, 'TOOLONG'].join('\n'))).toEqual({ ok: false, error: 'invalid_purpose' });
    expect(parseEpc([...base, '', 'RF18539007547034', 'Text'].join('\n'))).toEqual({ ok: false, error: 'reference_and_text' });
    expect(parseEpc([...base, '', '', 'x'.repeat(400)].join('\n'))).toEqual({ ok: false, error: 'too_long' });
  });

  it('validates IBANs and BICs', () => {
    expect(isValidIban('DE89 3704 0044 0532 0130 00')).toBe(true);
    expect(isValidIban('AT611904300234573201')).toBe(true);
    expect(isValidIban('CH9300762011623852957')).toBe(true);
    expect(isValidIban('DE00370400440532013000')).toBe(false);
    expect(isValidIban('DE8937040044')).toBe(false);
    expect(isValidIban('')).toBe(false);
    expect(isValidBic('COBADEFF')).toBe(true);
    expect(isValidBic('COBADEFFXXX')).toBe(true);
    expect(isValidBic('COBADE')).toBe(false);
  });

  it('parses and formats amounts and IBANs', () => {
    expect(parseEpcAmount('EUR12.5')).toBe(1250);
    expect(parseEpcAmount('EUR999999999.99')).toBe(99999999999);
    expect(parseEpcAmount('EUR')).toBeNull();
    expect(formatEuroCents(123456, 'de')).toBe('1.234,56 €');
    expect(formatEuroCents(5, 'en')).toBe('€0.05');
    expect(formatIban('de89370400440532013000')).toBe('DE89 3704 0044 0532 0130 00');
  });
});

describe('barcode classification & security hardening', () => {
  it('classifies URLs with host and never treats other schemes as links', () => {
    expect(classifyBarcode('https://example.com/a?b=1')).toMatchObject({
      kind: 'url',
      url: 'https://example.com/a?b=1',
      host: 'example.com',
      warnings: [],
      isPureLatinIdn: false,
    });
    expect(classifyBarcode('javascript:alert(1)')).toMatchObject({ kind: 'text', text: 'javascript:alert(1)' });
    expect(classifyBarcode('ftp://example.com')).toMatchObject({ kind: 'text', text: 'ftp://example.com' });
    expect(urlHost('https://user:pw@bank.de:8443/x')).toBe('bank.de');
    expect(urlHasUserInfo('https://sparkasse.de@evil.example/')).toBe(true);
    expect(urlHasUserInfo('https://sparkasse.de/')).toBe(false);
  });

  it('prevents backslash authority confusion (SEC-3 regression)', () => {
    // Attack vector: https://evil.example\@sparkasse.de
    // Old flawed parser: returned "sparkasse.de" because regex didn't stop at \ and took lastIndexOf('@')
    // Hardened parser: stops at \ so host is "evil.example" and flags backslash_authority
    const attackUrl = 'https://evil.example\\@sparkasse.de';
    expect(urlHost(attackUrl)).toBe('evil.example');
    expect(urlHasBackslashAuthority(attackUrl)).toBe(true);
    const warnings = urlSecurityWarnings(attackUrl);
    expect(warnings).toContain('backslash_authority');

    const classified = classifyBarcode(attackUrl);
    expect(classified.kind).toBe('url');
    if (classified.kind === 'url') {
      expect(classified.host).toBe('evil.example');
      expect(classified.warnings).toContain('backslash_authority');
    }
  });

  it('detects IP address and integer IP hosts including shorthand and octal', () => {
    expect(isIpAddressHost('192.168.1.1')).toBe(true);
    expect(isIpAddressHost('127.0.0.1')).toBe(true);
    expect(isIpAddressHost('127.1')).toBe(true);
    expect(isIpAddressHost('0177.0.0.1')).toBe(true);
    expect(isIpAddressHost('2130706433')).toBe(true); // 127.0.0.1 integer representation
    expect(isIpAddressHost('0x7f000001')).toBe(true); // 127.0.0.1 hex representation
    expect(isIpAddressHost('[::1]')).toBe(true);
    expect(isIpAddressHost('example.com')).toBe(false);

    expect(urlSecurityWarnings('http://192.168.1.1/admin')).toContain('ip_host');
    expect(urlSecurityWarnings('http://127.1/admin')).toContain('ip_host');
    expect(urlSecurityWarnings('http://0177.0.0.1/admin')).toContain('ip_host');
    expect(urlSecurityWarnings('http://192.168.1.1/admin')).toContain('insecure_http');
  });

  it('distinguishes legitimate Latin-1 IDNs from Cyrillic/Greek homograph phishing', () => {
    // Punycode decoder verification
    expect(decodePunycodeLabel('xn--mller-kva')).toBe('müller');
    expect(decodeDomain('xn--mller-kva.de')).toBe('müller.de');

    // Legitimate German domain with Latin umlauts
    expect(isPureLatinDomain('müller.de')).toBe(true);
    expect(isHomographPhishing('müller.de')).toBe(false);

    const latinIdn = classifyBarcode('https://xn--mller-kva.de');
    expect(latinIdn.kind).toBe('url');
    if (latinIdn.kind === 'url') {
      expect(latinIdn.host).toBe('xn--mller-kva.de');
      expect(latinIdn.displayHost).toBe('müller.de');
      expect(latinIdn.isPureLatinIdn).toBe(true);
      expect(latinIdn.warnings).not.toContain('homograph_phishing');
    }

    // Homograph phishing: "spаrkasse.de" where "а" is Cyrillic small letter a (\u0430)
    const cyrillicA = '\u0430';
    const fakeSparkasse = `sp${cyrillicA}rkasse.de`;
    expect(isPureLatinDomain(fakeSparkasse)).toBe(false);
    expect(isHomographPhishing(fakeSparkasse)).toBe(true);

    const phishUrl = `https://${fakeSparkasse}/login`;
    const phishWarnings = urlSecurityWarnings(phishUrl);
    expect(phishWarnings).toContain('homograph_phishing');

    const phishClassified = classifyBarcode(phishUrl);
    expect(phishClassified.kind).toBe('url');
    if (phishClassified.kind === 'url') {
      expect(phishClassified.warnings).toContain('homograph_phishing');
      expect(phishClassified.isPureLatinIdn).toBe(false);
    }
  });

  it('detects and flags BiDi override and control characters in URLs and text', () => {
    const bidiUrl = 'https://example.com/\u202Eexe.doc';
    const warnings = urlSecurityWarnings(bidiUrl);
    expect(warnings).toContain('bidi_override');

    const bidiHostUrl = 'https://evil.com\u202E/de.sparkasse';
    const classifiedBidi = classifyBarcode(bidiHostUrl);
    expect(classifiedBidi.kind).toBe('url');
    if (classifiedBidi.kind === 'url') {
      expect(classifiedBidi.displayHost).toBe('evil.com');
      expect(classifiedBidi.warnings).toContain('bidi_override');
    }

    const controlUrl = 'https://example.com/test\u0000path';
    const controlWarnings = urlSecurityWarnings(controlUrl);
    expect(controlWarnings).toContain('control_characters');

    // In plain text, BiDi overrides are stripped from text and flagged in warnings
    const taintedText = 'Hello \u202EWorld\u202C!';
    const classifiedText = classifyBarcode(taintedText);
    expect(classifiedText.kind).toBe('text');
    if (classifiedText.kind === 'text') {
      expect(classifiedText.text).toBe('Hello World!');
      expect(classifiedText.warnings).toContain('bidi_override');
    }
  });

  it('classifies e-mail, phone, Wi-Fi, EPC and plain text', () => {
    expect(classifyBarcode('mailto:info@example.com?subject=Hi')).toMatchObject({ kind: 'email', address: 'info@example.com' });
    expect(classifyBarcode('info@example.com')).toMatchObject({ kind: 'email', url: 'mailto:info@example.com' });
    expect(classifyBarcode('tel:+49 (30) 123-456')).toEqual({ kind: 'phone', number: '+4930123456', url: 'tel:+4930123456' });
    expect(classifyBarcode('WIFI:T:WPA;S:Home\\;Net;P:pa\\:ss;;')).toEqual({
      kind: 'wifi',
      wifi: { ssid: 'Home;Net', password: 'pa:ss', security: 'WPA', hidden: false },
    });
    expect(classifyBarcode(VALID_002).kind).toBe('epc');
    expect(classifyBarcode('BCD\n009\n1\nSCT')).toEqual({ kind: 'epc_invalid', error: 'unsupported_version' });
    expect(classifyBarcode('4006381333931')).toEqual({ kind: 'text', text: '4006381333931' });
  });

  it('parses Wi-Fi edge cases and sanitizes tainted SSID/password', () => {
    expect(parseWifi('WIFI:S:Open;T:nopass;;')).toEqual({ ssid: 'Open', password: null, security: 'nopass', hidden: false });
    expect(parseWifi('WIFI:S:Hidden;H:true;P:x')).toMatchObject({ ssid: 'Hidden', hidden: true, password: 'x', security: 'nopass' });
    expect(parseWifi('WIFI:T:WPA;;')).toBeNull();
    expect(parseWifi('hello')).toBeNull();

    // BiDi injection in SSID
    const taintedWifi = parseWifi('WIFI:S:Guest\u202EWiFi;P:secret\u0007;;');
    expect(taintedWifi).toEqual({
      ssid: 'GuestWiFi',
      password: 'secret',
      security: 'nopass',
      hidden: false,
    });
  });

  it('normalizes symbology names and clips very long payloads', () => {
    expect(normalizeBarcodeType('org.iso.QRCode')).toBe('qr');
    expect(normalizeBarcodeType('ean13')).toBe('ean13');
    expect(normalizeBarcodeType(undefined)).toBe('unknown');
    const long = toScannedCode('a'.repeat(10000), 'qr');
    expect(long.raw.length).toBe(4096);
    expect(long.type).toBe('qr');
  });
});
