# Device Test Queue

Replaces the old "STOP" gates for the Swarm program. Each item is one thing to try on your iPhone, about 5 minutes. Nothing here is verified until you tick it.

## Format
Grouped by feature. Per item:
- **N. Title**
  - Where: Expo Go or sideloaded IPA (native features such as OCR, PDFKit and purchases only work in the IPA)
  - Steps: plain language, German UI labels in quotes, e.g. `"Dokumente"` -> `"Exportieren"`
  - Expected: what you should see
  - Result: `UNVERIFIED (needs iPhone)` -> change to OK / Problem + short note

---

## Queue (Round 1 — `swarm/integration @ abd1af4`)

### Sicherheit & App-Sperre (`r1-sec-sandbox`, `r1-design-ui`)
- [ ] **1. App-Sperre bei Quick Actions und "Öffnen mit ScanFlow"**
  - Where: Sideloaded IPA (Quick Actions + URL-Import)
  - Steps: In `"Einstellungen"` die App-Sperre mit PIN (4- oder 6-stellig) aktivieren. App komplett schließen. Lange auf das ScanFlow-Icon tippen -> `"Dokument scannen"` wählen (oder in der Dateien-App eine PDF -> `"Teilen"` -> `"ScanFlow"`). Danach entsperren.
  - Expected: Zuerst erscheint der PIN-/Face-ID-Sperrbildschirm; erst nach erfolgreichem Entsperren öffnet sich der Scanner bzw. wird die Datei importiert. Bei erneutem Sperren und Entsperren startet die alte Aktion nicht ein zweites Mal.
  - Result: `UNVERIFIED (needs iPhone)`
- [ ] **2. Eigentümer-Prüfung bei sensiblen Einstellungen**
  - Where: Expo Go oder IPA
  - Steps: App-Sperre aktivieren. In `"Einstellungen"` versuchen, das Sperr-Zeitlimit zu erhöhen, `"App-Vorschau verbergen"` / `"Screenshot-Schutz"` auszuschalten oder `"Backup erstellen"` / `"Backup wiederherstellen"` zu tippen.
  - Expected: Vor jeder dieser Änderungen fragt ScanFlow nach Face ID / Touch ID oder dem ScanFlow-PIN. Im Release-Build ohne Xcode-Dev-Modus gibt es keinen `"Dev Pro Mock"`-Schalter.
  - Result: `UNVERIFIED (needs iPhone)`

### Schwärzung, Rechnungen & OCR (`r1-redaction-ocr`)
- [ ] **3. Irreversible Schwärzung im PDF, Word & Text-Export**
  - Where: Sideloaded IPA (für OCR-Textprüfung)
  - Steps: Ein Dokument mit Text öffnen -> `"Markieren & Unterschrift"` -> `"Schwärzen"` wählen und ein Wort (z. B. eine IBAN) überdecken -> `"Fertig"`. Danach als PDF exportieren, in der Dateien-App öffnen und versuchen, an der geschwärzten Stelle Text zu markieren/kopieren. Auch `"Text anzeigen"` -> `"Text kopieren"` prüfen.
  - Expected: Die geschwärzte Stelle ist im PDF tiefschwarz abgedeckt und enthält keinen auswählbaren/kopierbaren unsichtbaren Text darunter; auch im `"Text anzeigen"`-Dialog fehlt das geschwärzte Wort, während das Originalfoto in der App nicht zerstört wird.
  - Result: `UNVERIFIED (needs iPhone)`
- [ ] **4. DACH-Rechnungsfelder extrahieren**
  - Where: Sideloaded IPA (Pro / OCR)
  - Steps: Eine deutsche Rechnung mit IBAN, Betrag und Datum scannen, kurz warten bis OCR fertig ist -> `"Text anzeigen"` öffnen.
  - Expected: Erkannte Felder (IBAN mit gültiger Prüfsumme, Betrag in EUR, Rechnungs-/Fälligkeitsdatum, Rechnungsnummer) lassen sich einzeln antippen und kopieren.
  - Result: `UNVERIFIED (needs iPhone)`

### Export, Mail-Größe, Seitenbereich & Formate (`r1-export-pdf`, `r1-edge-formats`)
- [ ] **5. Mail-Größen-Presets, Seitenbereich & Dateiname beim Export**
  - Where: Expo Go oder IPA
  - Steps: Ein mehrseitiges Dokument öffnen -> `"Exportieren"` -> Dateinamen im Eingabefeld ändern -> Bereich `"Seiten"` (z. B. `1-2`) wählen -> E-Mail-Preset `"≤ 5 MB"` oder `"≤ 2 MB"` antippen -> `"Teilen"`.
  - Expected: Tastatur verdeckt das Eingabefeld nicht; die geteilte PDF-Datei trägt den gewünschten Namen, enthält nur die gewählten Seiten und unterschreitet das gewählte MB-Limit.
  - Result: `UNVERIFIED (needs iPhone)`
- [ ] **6. Neue Seitenformate (A5, A3, Legal) & Suche-Sprung zur Trefferseite**
  - Where: Expo Go oder IPA
  - Steps: Bei einer Seite `"Zuschneiden"` öffnen -> unten durch die Format-Pills (`Auto`, `A4`, `A5`, `A3`, `Letter`, `Legal`) wischen und z. B. `A5` speichern. Danach in `"Suchen"` nach einem Wort auf Seite 2 eines Dokuments suchen und den Treffer antippen.
  - Expected: Alle Format-Pills sind mindestens 44 pt hoch und bleiben nach Schließen/Öffnen gespeichert; der Suchtreffer öffnet das Dokument direkt auf Seite 2.
  - Result: `UNVERIFIED (needs iPhone)`

### Ausweis-Modus & QR-/GiroCode-Scanner (`r1-qr-ausweis`)
- [ ] **7. Ausweis-Kopie mit Zweck-Wasserzeichen & Vorschau**
  - Where: Expo Go oder IPA
  - Steps: `"Werkzeuge"` -> `"Ausweis-Modus (Vorder- & Rückseite)"` -> Vorder- und Rückseite aufnehmen -> Zweck-Chip (z. B. `"Bankkonto"`) auswählen -> `"A4-Ausweisseite erstellen"`.
  - Expected: Die Live-Vorschau zeigt das A4-Layout mit Zweck-Wasserzeichen; nach `"A4-Ausweisseite erstellen"` schließt der Dialog sauber und öffnet ohne Einfrieren das fertige Dokument.
  - Result: `UNVERIFIED (needs iPhone)`
- [ ] **8. QR- & SEPA-GiroCode-Scanner Sicherheit**
  - Where: Expo Go oder IPA
  - Steps: `"Werkzeuge"` -> `"QR- & GiroCode-Scanner"` -> einen Link-QR-Code oder SEPA-GiroCode scannen.
  - Expected: Links öffnen sich niemals automatisch, sondern zeigen zuerst eine Vorschau/Warnung; beim Beenden oder Verwerfen bleiben keine temporären Dateien zurück.
  - Result: `UNVERIFIED (needs iPhone)`

### Backup, Papierkorb & Design/VoiceOver (`r1-backup-repo`, `r1-design-ui`)
- [ ] **9. Voll-Backup inkl. Papierkorb & OCR-Erhalt**
  - Where: Sideloaded IPA (für OCR-Erhalt)
  - Steps: Ein Dokument mit erkanntem OCR-Text behalten, ein zweites in `"Zuletzt gelöscht"` verschieben -> in `"Einstellungen"` ein Backup erstellen -> ein Dokument löschen -> Backup wiederherstellen.
  - Expected: Papierkorb-Dokumente und vorhandener OCR-Text sind nach der Wiederherstellung sofort wieder da, ohne dass OCR neu laufen muss; bereits vorhandene Dokumente werden nicht doppelt angelegt.
  - Result: `UNVERIFIED (needs iPhone)`
- [ ] **10. Hell-/Dunkelmodus-Kontrast, 44-pt-Buttons & VoiceOver**
  - Where: Expo Go oder IPA
  - Steps: iOS-Erscheinungsbild zwischen Hell und Dunkel wechseln, in `"Dokumente"`, `"Dokumentdetail"` und `"Einstellungen"` alle Texte, Favoriten-Chips und Lade-Overlays prüfen. Optional VoiceOver aktivieren und über eine Dokumentkarte wischen.
  - Expected: Keine blassen Grautexte, kein grell-weißes Lade-Overlay im Dunkelmodus, keine abgeschnittenen Buttons auf schmalen iPhones und klare VoiceOver-Aktionen auf Dokumentkarten.
  - Result: `UNVERIFIED (needs iPhone)`

---

## Queue (Round 2 — `swarm/integration @ e2bcf26`)

### OCR-Sprachen & Smart-Tagging (`r2-ocr-langs`, `r2-settings-backup-ux`)
- [ ] **11. OCR-Erkennungssprachen wählen & automatische Tags prüfen**
  - Where: Sideloaded IPA (Apple Vision)
  - Steps: `"Einstellungen"` -> `"Erkennungssprachen"` öffnen, z. B. eine weitere Sprache hinzufügen/entfernen (mindestens eine bleibt aktiv). Danach eine deutsche Rechnung oder einen Vertrag ohne eigene Tags scannen.
  - Expected: Bestehende Seiten bleiben ohne Neu-Scan erhalten, solange Standard (`Deutsch` + `Englisch`) aktiv ist; bei neuer Sprache startet OCR erneut. Neue Dokumente ohne manuelle Tags erhalten automatisch passende Tags (z. B. `Rechnung`, `Vertrag`).
  - Result: `UNVERIFIED (needs iPhone)`

### Im-Dokument-Suche, Undo/Redo & Suchfilter (`r2-search-highlight`)
- [ ] **12. Im Dokument suchen (gelbe Treffer) & Bearbeitungs-Rückgängig**
  - Where: Sideloaded IPA (für OCR-Wortboxen) / Expo Go (für Undo/Redo)
  - Steps: Ein mehrseitiges Dokument mit OCR-Text öffnen -> Lupen-Symbol (`"Im Dokument suchen"`) antippen -> Wort eingeben. Danach Filter oder Drehung ändern und `"Rückgängig"` / `"Wiederholen"` antippen.
  - Expected: Gefundene Wörter werden exakt gelb auf der Seite markiert (bei neuer Drehung/Zuschneiden sofort ausgeblendet, bis OCR aktuell ist). `"Rückgängig"` / `"Wiederholen"` stellt den vorherigen Filter/Drehung wieder her.
  - Result: `UNVERIFIED (needs iPhone)`
- [ ] **13. Suchfilter-Chips & Suchverlauf löschen**
  - Where: Expo Go oder IPA
  - Steps: `"Suchen"` öffnen -> Begriff suchen -> Suchfeld leeren -> `"Verlauf löschen"` tippen. Danach Filter-Chips (`"Favoriten"`, `"Nur mit Text"`, Ordner/Tags) kombinieren.
  - Expected: Letzte Suchbegriffe erscheinen bei leerem Feld und verschwinden nach `"Verlauf löschen"` dauerhaft; Filter-Chips grenzen die Treffer sofort ein.
  - Result: `UNVERIFIED (needs iPhone)`

### Einstellungen, Speicherübersicht & Backup-Bestätigung (`r2-settings-backup-ux`)
- [ ] **14. Speicherübersicht, "Letztes Backup" & Wiederherstellungs-Dialog**
  - Where: Expo Go oder IPA
  - Steps: `"Einstellungen"` öffnen -> Speicherübersicht (Originale vs. Vorschau/Cache vs. Papierkorb) und `"Letztes Backup"` prüfen -> `"Backup wiederherstellen"` tippen und eine `.zip`-Backup-Datei auswählen.
  - Expected: Nach dem Schließen der Dateien-Auswahl erscheint sauber der Bestätigungs-Dialog `"Backup wiederherstellen?"` mit Dokument- und Seitenzahl, bevor Daten verändert werden.
  - Result: `UNVERIFIED (needs iPhone)`

### Barrierefreiheit, Bewegung reduzieren & Word-Tabellen (`r2-a11y-perf-qa`)
- [ ] **15. VoiceOver-Ansagen, Bewegung reduzieren & Word-Tabellen**
  - Where: Expo Go oder IPA (Word-Tabellen mit OCR im IPA)
  - Steps: (a) iOS `"Bewegung reduzieren"` aktivieren und in ScanFlow einen falschen PIN eingeben. (b) VoiceOver aktivieren, Dokument scannen oder aus `"Zuletzt gelöscht"` wiederherstellen. (c) Eine Rechnung mit Positions-Tabelle als `.docx` exportieren und in Word/Pages öffnen.
  - Expected: Bei `"Bewegung reduzieren"` wackelt das PIN-Feld nicht; VoiceOver sagt Status-Meldungen nur im entsperrten aktiven Zustand an (nie im Sperrbildschirm); die `.docx`-Datei enthält echte formatierte Tabellen (`Pos. | Beschreibung | Betrag`).
  - Result: `UNVERIFIED (needs iPhone)`

---

## Queue (Round 3 — `swarm/integration @ 4796a5e`)

### Onboarding, Berechtigungs-Hinweis & Eigene Tag-Regeln (`r3-onboarding-settings`)
- [ ] **16. Ersteinrichtung, "Neu in 2.1.0" & Kamera-Hinweis vor Systemdialog**
  - Where: Expo Go oder IPA
  - Steps: (a) App frisch öffnen (oder in `"Einstellungen"` -> `"Über"` auf `"Neu in 2.1.0"` tippen). Bei aktivierter App-Sperre prüfen, dass Onboarding erst nach Entsperren erscheint. (b) Vor erster Kamera-/Fotonutzung auf Scannen tippen.
  - Expected: Zuerst erscheint der lokale Datenschutz-Hinweis (`"Kamera für Scans verwenden"` / `"Fotos importieren"`), und erst nach Schließen öffnet sich der iOS-Berechtigungsdialog sauber ohne Kollision.
  - Result: `UNVERIFIED (needs iPhone)`
- [ ] **17. Eigene Tag-Regeln & Namensvorlage in Einstellungen**
  - Where: Sideloaded IPA (mit OCR)
  - Steps: `"Einstellungen"` -> `"Dateibenennung"` -> unter `"Eigene Tag-Regeln"` ein Schlüsselwort (mind. 2 Zeichen) + Tag über `"Regel hinzufügen"` speichern und eine passende Seite scannen.
  - Expected: Die Tastatur überdeckt Eingabefelder nicht; erkannte Schlüsselwörter fügen den definierten Tag automatisch hinzu, ohne manuelle Tags zu überschreiben.
  - Result: `UNVERIFIED (needs iPhone)`

### Schwärzungs-Suche, Leere/Gedrehte Seiten & PDF-Abbruch (`r3-sec-backup-docx`, `r3-imaging-viewer`)
- [ ] **18. Geschwärzte Wörter aus Suche entfernt & bei Aufheben wieder da**
  - Where: Sideloaded IPA (mit OCR)
  - Steps: Ein erkanntes Wort auf einer Seite schwärzen -> in `"Suchen"` nach diesem Wort suchen -> Schwärzung wieder entfernen -> erneut suchen.
  - Expected: Solange das Wort geschwärzt ist, liefert `"Suchen"` keinen Treffer und kein Text-Snippet; nach Entfernen der Schwärzung wird das Wort ohne Neu-OCR wieder gefunden.
  - Result: `UNVERIFIED (needs iPhone)`
- [ ] **19. Leere / gedrehte Seite 1-Tap-Banner & PDF-Import abbrechen**
  - Where: Expo Go oder IPA (PDF-Import im IPA)
  - Steps: (a) Eine leere weiße Rückseite und eine um 90° gedrehte Seite scannen und öffnen -> Banner (`"Leere Seite erkannt"` / `"Seite gedreht?"`) antippen. (b) Eine große PDF importieren und währenddessen abbrechen.
  - Expected: Das Banner bietet `"Löschen"`/`"Behalten"` bzw. `"90° drehen"`/`"Ignorieren"` an; beim Abbruch des PDF-Imports erscheint `"Import abgebrochen"` und es bleibt kein halbes Dokument in der Mediathek.
  - Result: `UNVERIFIED (needs iPhone)`

### Markierungen, Export-Chips & Werkzeug-Kacheln (`r3-annotations-export`, `r3-imaging-viewer`)
- [ ] **20. Querformat-Markierung, Schwärzungs-Kontur & Export-Chips**
  - Where: Expo Go oder IPA
  - Steps: (a) Eine Querformat-/Ausweis-Seite in `"Markieren & Unterschrift"` öffnen, auf dunklem Bereich schwärzen und eine Notiz ziehen. (b) `"Exportieren"` öffnen -> Mail-Größen-Chips prüfen. (c) `"Werkzeuge"` öffnen und Layout prüfen.
  - Expected: Das Querformatbild wird nicht verzerrt, die Schwärzungsbox zeigt eine feine helle Kontur auf dunklem Hintergrund, alle Farb-Punkte und Export-Chips sind >= 44 pt groß und umbrechen sauber ohne Abschneiden auf schmalen iPhones.
  - Result: `UNVERIFIED (needs iPhone)`

---

## Queue (Round 4 — `swarm/integration @ dd2440c`)

### Steuer-Paket, Wasserzeichen-Presets & Seitenzahlen (`r4-export-steuer`, `r4-power-ui`)
- [ ] **21. Steuer-Paket (PDFs + CSV) aus der Mediathek teilen**
  - Where: Sideloaded IPA (mit OCR)
  - Steps: In `"Dokumente"` über `"Auswählen"` 2–3 Rechnungen (davon eine mit geschwärzter IBAN) markieren -> `"Teilen"` -> `"Steuer-Paket (PDFs + CSV)"` wählen -> ZIP in der Dateien-App öffnen und `Uebersicht.csv` ansehen.
  - Expected: `Uebersicht.csv` öffnet sich in Numbers/Excel mit sauberen Umlauten und Semikolon-Spalten (`Titel`, `Betrag (EUR)`, `IBAN`, `BIC`, `Fälligkeit`); geschwärzte IBANs tauchen in der CSV **nicht** auf.
  - Result: `UNVERIFIED (needs iPhone)`
- [ ] **22. Wasserzeichen-Presets & Seitenzahlen im PDF-Export**
  - Where: Expo Go oder IPA
  - Steps: Ein mehrseitiges Dokument öffnen -> `"Exportieren"` -> `"Wasserzeichen"` einschalten, Preset `"ENTWURF"` oder eigenen Text testen -> `"Seitenzahlen"` einschalten (`"1 / N"` oder `"Seite 1 von N"`) -> `"Teilen"`.
  - Expected: Jede PDF-Seite trägt das gewählte diagonale Wasserzeichen und unten rechts die Seitenzahl; auch auf schmalen iPhones umbrechen alle Chips sauber.
  - Result: `UNVERIFIED (needs iPhone)`

### Smart-Views & Seiten-Power-Aktionen (`r4-power-ui`, `r4-repo-backup-perf`)
- [ ] **23. Mediathek-Filter ("Ohne Ordner", "Ohne Tags", "Letzte 30 Tage")**
  - Where: Expo Go oder IPA
  - Steps: In `"Dokumente"` in der Filterleiste `"Ohne Ordner"`, `"Ohne Tags"` und `"Letzte 30 Tage"` antippen; bei leerer Treffermenge auf `"Filter zurücksetzen"` tippen.
  - Expected: Die Ansicht filtert sofort ohne Verzögerung; `"Ohne Ordner"` hebt eine aktive Ordnerauswahl sauber auf und `"Filter zurücksetzen"` stellt alle Dokumente wieder her.
  - Result: `UNVERIFIED (needs iPhone)`
- [ ] **24. Seiten duplizieren, direkt verschieben & Stapel-Drehen/-Filter**
  - Where: Expo Go oder IPA (OCR-Erhalt bei Duplizieren im IPA)
  - Steps: In einem mehrseitigen Dokument `"Seiten verwalten"` öffnen -> bei einer Seite `"Duplizieren"` und `"Verschieben nach…"` (`"An den Anfang (Seite 1)"` oder Seitenzahl) testen -> in `"Auswählen"` mehrere Seiten markieren und `"90° drehen"` sowie `"Filter"` anwenden.
  - Expected: Alle Aktionen schließen und aktualisieren die Seitenliste sauber ohne Einfrieren; duplizierte Seiten behalten ihren OCR-Text.
  - Result: `UNVERIFIED (needs iPhone)`

### Zuschneiden-Fix, VoiceOver & Kaltstart (`r4-ui-a11y-contrast`, `r4-startup-import-storage`)
- [ ] **25. Zuschneiden ohne Endlos-Spinner, VoiceOver & Kamera-Ansagen**
  - Where: Expo Go oder IPA
  - Steps: (a) `"Zuschneiden"` auf einem schmalen iPhone öffnen und die untere Leiste prüfen; VoiceOver aktivieren und Ecken/Markierungen testen. (b) In der ScanFlow-Kamera ein Foto aufnehmen und VoiceOver-Ansage prüfen. (c) Bei App-Neustart über `"Öffnen mit ScanFlow"` prüfen, dass kein Onboarding-Dialog über den Import springt.
  - Expected: `"Zuschneiden"` bleibt nie im Lade-Spinner hängen, alle 44-pt-Buttons sind erreichbar, VoiceOver benennt Ecken/Markierungen klar, und Kaltstart-Import kollidiert nicht mit dem Onboarding.
  - Result: `UNVERIFIED (needs iPhone)`

---

## Queue (Round 5 — `swarm/integration @ d66e754`)

### Schwarz-Weiß Otsu, Rechnungsdaten & Mail-Budget (`r5-imaging-bw-invoice`, `r5-export-steuer-sec`)
- [ ] **26. Thermobeleg (Kassenbon) im Filter "Schwarz-Weiß" & Rechnungs-Erkennung**
  - Where: Expo Go oder IPA (Rechnungsdaten im IPA)
  - Steps: (a) Einen blassen Kassenbon scannen und auf `"Schwarz-Weiß"` stellen. (b) Eine deutsche Rechnung mit Netto/MwSt/Brutto-Zeile scannen -> `"Text anzeigen"` prüfen.
  - Expected: Blasser Text bleibt im `"Schwarz-Weiß"`-Filter gut lesbar (kein Ausreißen dünner Ziffern); die Rechnung zeigt den Brutto-Gesamtbetrag (nicht Netto) und keine Stop-Wörter wie `"vom"` als Rechnungsnummer.
  - Result: `UNVERIFIED (needs iPhone)`
- [ ] **27. 10-Seiten-Export mit "Max. 2 MB" & Seitenzahl-Eingabe**
  - Where: Expo Go oder IPA
  - Steps: (a) Ein 10-seitiges Dokument (ohne OCR oder in Expo Go) mit `"Max. 2 MB"` exportieren. (b) In `"Seiten verwalten"` -> `"Verschieben nach…"` -> `"Zu bestimmter Seite…"` ungültigen Text wie `"2abc"` eingeben.
  - Expected: Das 2-MB-PDF bleibt scharf lesbar und unter 2 MB; `"2abc"` wird sauber mit der Fehlermeldung abgewiesen statt auf Seite 2 zu springen.
  - Result: `UNVERIFIED (needs iPhone)`
