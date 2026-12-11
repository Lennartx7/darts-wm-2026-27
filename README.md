# Darts WM 2026/27

Die installierbare Darts-WM-Begleit-App für den gemeinsamen Spielplan, persönliche Favoriten und die laufende Turnierverfolgung.

**App öffnen:** https://lennartx7.github.io/darts-wm-2026-27/

## Was die App kann

- Der vollständige Spielplan mit allen 64 Erstrundenpartien und den vorläufigen Paarungen der zweiten Runde.
- Persönliche Favoriten aus allen 128 Teilnehmern. Jeder Besucher wählt unabhängig auf seinem eigenen Gerät.
- Spielerprofile direkt aus einer Begegnung heraus: Turnierpartien, mögliche nächste Begegnungen und bestätigte Qualifikation, sobald Ergebnisse vorliegen.
- Filter nach Favoriten, Highlights, offenen Spielen, Datum und Spielersuche.
- Ergebnisse und Satzstände der 64 Erstrundenpartien aus dem veröffentlichten Darts1-Ergebnisfeed.
- Set-Formate je Runde, Kalenderexport und lokale Markierungen.
- Installierbare PWA mit automatischer Versionsprüfung und Offline-Grundfunktionen. Der Service Worker verwaltet ausschließlich eigene Darts-WM-Caches.

## Installation

**iPhone / iPad:** App-Adresse in Safari öffnen → Teilen → „Zum Home-Bildschirm“ → Hinzufügen.

**Android:** App-Adresse in Chrome öffnen → Menü → „App installieren“ oder „Zum Startbildschirm hinzufügen“.

Alle Besucher verwenden denselben öffentlichen Spielplan. Favoriten, Markierungen und manuell gespeicherte Notizen bleiben auf dem jeweiligen Gerät und werden nicht zwischen Freunden synchronisiert. Eine Registrierung ist nicht erforderlich.

## Daten und Aktualisierung

- GitHub Actions ruft Darts1 ungefähr alle 15 Minuten ab und aktualisiert den Ergebnisfeed nur bei tatsächlichen Änderungen.
- Die App fragt die Ergebnisdaten während der Nutzung ungefähr alle 5 Minuten ab.
- Die automatische Ergebniszuordnung deckt aktuell die 64 Erstrundenpartien ab. Mit deren Siegern werden bekannte Teilnehmer der zweiten Runde ergänzt.
- Ergebnisse späterer Runden werden nicht als automatisch verifiziert ausgegeben. Vorläufige Paarungen und Session-Startzeiten sind entsprechend gekennzeichnet.
- Der Ergebnisfeed speichert getrennt den Zeitpunkt der letzten erfolgreichen Darts1-Prüfung (`checkedAt`) und die letzte tatsächliche Ergebnisänderung (`updatedAt`). Die App zeigt zusätzlich, wann das Gerät den Feed zuletzt abgerufen hat. Bei Offline-Nutzung bleibt der letzte gültige Stand erhalten und wird ausdrücklich als gespeicherte Daten gekennzeichnet.
- Die App-Version wird während der Nutzung regelmäßig geprüft. Ein neuer veröffentlichter Stand wird automatisch neu geladen, sobald das Gerät online ist.
- Anwurfzeiten können sich durch längere vorherige Spiele verschieben. Der Ergebnisabruf ist kein sekundengenauer Live-Ticker.
- Push-Mitteilungen sind nicht aktiviert.

Quellen: [Darts1 – Spielplan](https://www.darts1.de/dart-wm/dart-wm-startzeiten.php) · [Darts1 – Ergebnisse](https://www.darts1.de/dart-wm/dart-wm-ergebnisse.php) · [PDC](https://www.pdc.tv/).

## Qualität und Entwicklung

Die Produkt- und Designleitlinien liegen in `PRODUCT.md` und `DESIGN.md`. Die Repository-Arbeitsregeln stehen in `AGENTS.md`.

Bei normalen Codeänderungen prüft GitHub Actions vor der Veröffentlichung:

- JavaScript- und Service-Worker-Syntax sowie Spielplan-, Spieler-, Paarungs- und Ergebnisintegrität.
- Unit-Tests für die isolierte Cache-Verwaltung des Service Workers und den Ergebnisdaten-Scraper.
- Playwright-Browserabläufe auf Desktop-Chromium, mobilem Chromium und iPhone-großem WebKit.
- Accessibility mit axe-core auf dem Spielplan und im Spielerprofil.
- Den Impeccable-Detektor auf Designprobleme. Neue Findings blockieren die Veröffentlichung.

Die Browserprüfungen decken unter anderem Spielplan, Filter, Spielerprofile, Favoriten, Tastaturbedienung, mobile Breite, Fehlerzustände und Offline-Wiederherstellung ab.

### Lokale Entwicklungstests

Node.js 22 oder neuer und Python 3 werden benötigt:

```bash
npm install
npx playwright install --with-deps chromium webkit
npm run test:e2e
npx impeccable@4.13.6 detect --json index.html
npm run test:unit
python -m unittest discover -s tests/python -v
python scripts/check_integrity.py
```

Die Testpakete und Impeccable sind Entwicklungswerkzeuge und werden nicht in die öffentliche PWA geladen. Die produktive App bleibt eine schlanke statische Website auf GitHub Pages.

## Veröffentlichung

Ein Push auf `main` durchläuft zuerst die Qualitätsprüfung und wird anschließend über GitHub Pages veröffentlicht. Der geplante 15-Minuten-Ergebnisabruf führt die Ergebnis- und Integritätsprüfung erneut aus, ohne die vollständigen Browserprüfungen jedes Mal zu starten.
