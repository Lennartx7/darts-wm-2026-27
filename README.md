# Darts-WM 2026/27

Die App zeigt den Spielplan der PDC-Darts-WM 2026/27 im Ally Pally, führt den Turnierbaum mit den Ergebnissen von Darts1 nach und merkt sich auf jedem Gerät eigene Favoriten. Sie läuft im Browser und lässt sich wie eine App auf dem Startbildschirm ablegen.

**App öffnen:** https://lennartx7.github.io/darts-wm-2026-27/

## Was die App kann

- Heute: Spiele des Tages nach Nachmittags- und Abendsession, dazu das nächste Spiel eines Favoriten mit Countdown.
- Spielplan: alle 127 Spiele von der 1. Runde bis zum Finale am 3. Januar, geöffnet beim heutigen Tag. Die Tagesleiste oben springt zu jedem Spieltag, „Meine Spieler“ blendet alle anderen aus, und hinter der Lupe liegen Suche und Rundenwahl.
- Turnierbaum: ab der 3. Runde je ein Viertel auf einen Blick, dazu Halbfinale und Finale, auf dem Laptop alles zusammen. Die Suche und die Favoriten darüber springen direkt zum Platz eines Spielers. Ein Tipp auf einen Namen markiert den Weg ins Finale und nennt die möglichen Gegner je Runde.
- Spielerprofil: Weg durch das Turnier, nächstes Spiel und, falls ausgeschieden, die Runde, in der Schluss war.
- Meine: Favoriten auswählen, Kalenderdatei mit Erinnerung laden, App installieren.

Favoriten und gesehene Spiele bleiben im Browser des jeweiligen Geräts. Es gibt kein Konto, und es wird nichts synchronisiert.

## Installation

Auf dem iPhone oder iPad wird die Adresse in Safari geöffnet und über Teilen und „Zum Home-Bildschirm“ abgelegt. Unter Android bietet Chrome im Menü „App installieren“ an, und auf dem Desktop steht in der App unter „Meine“ ein Installationsknopf, sobald der Browser das zulässt.

## Daten

- `site/data/schedule.json` enthält den Spielplan mit allen Anwurfzeiten laut Darts1, die Rundenformate, die 32 Setzplätze und die Highlights. Ab der 3. Runde stehen dort nur Zeiten, da die Spieler erst aus den Ergebnissen folgen.
- `site/data/results.json` ist der Ergebnisfeed. Er bildet den kompletten Turnierbaum von Darts1 ab und wird von `scripts/refresh_results.py` erzeugt.
- Das Skript prüft jede Zeile gegen den Spielplan: Spieler müssen zum Baum passen, Sieger müssen weiterkommen und Satzstände müssen zum Format der Runde passen. Schlägt eine Prüfung fehl, bricht es ab und lässt den letzten gültigen Feed stehen.
- Hat sich nichts geändert, schreibt das Skript den Feed höchstens einmal pro Stunde neu, damit `checkedAt` sichtbar bleibt, ohne alle fünf Minuten einen Commit zu erzeugen.
- Die App lädt den Feed beim Öffnen und danach alle zwei Minuten, solange sie sichtbar ist. Offline zeigt sie den zuletzt geladenen Stand und kennzeichnet ihn als gespeichert.

Alle Zeiten sind deutsche Zeit. Anwurfzeiten können sich verschieben, wenn ein Spiel davor länger dauert. Die App ist kein Liveticker: Ein Spiel gilt als „Live“, sobald Darts1 einen Zwischenstand zeigt.

Quellen: [Darts1 Startzeiten](https://www.darts1.de/dart-wm/dart-wm-startzeiten.php), [Darts1 Ergebnisse](https://www.darts1.de/dart-wm/dart-wm-ergebnisse.php), als Ersatz der Turnierbaum im [englischen Wikipedia-Artikel](https://en.wikipedia.org/wiki/2027_PDC_World_Darts_Championship), [PDC](https://www.pdc.tv/).

## Ergebnisse automatisch holen

Der Workflow „Refresh results“ ruft Darts1 alle fünf Minuten ab. Lässt sich Darts1 nicht lesen oder besteht die Seite die Prüfung gegen den Spielplan nicht, liest das Skript den Turnierbaum aus dem englischen Wikipedia-Artikel über die offizielle MediaWiki-API und prüft ihn genauso. Der Feed nennt in `source`, woher er stammt, und die App zeigt das an. Hat sich der Feed geändert, committet er ihn auf `main` und startet den Deploy. Da der Zeitplan von GitHub Actions in diesem Repository kaum anläuft (vom 11. bis 12. Dezember statt alle fünf Minuten nur ein einziges Mal), läuft ein einzelner Durchgang knapp sechs Stunden und startet danach selbst seinen Nachfolger. Der stündliche Zeitplan dient nur dazu, die Kette wieder aufzunehmen, falls sie einmal abreißt. Nach dem 5. Januar 2027 hört sie von selbst auf.

Da das Repository öffentlich ist, kosten diese Läufe keine Actions-Minuten. Ein externer Dienst oder ein eigener Token ist nicht nötig. Von Hand neu starten lässt sich die Kette unter Actions, „Refresh results“, „Run workflow“.

## Aufbau

```
site/                 veröffentlichte App (GitHub Pages)
  index.html
  css/app.css
  js/app.js           Oberfläche, Ansichten, Speicher
  js/tournament.js    Turnierbaum aus Spielplan und Feed
  js/ics.js           Kalenderexport
  js/sheet.js         Spielerprofil nach unten wischen
  sw.js               Service Worker für den Offline-Betrieb
  data/               schedule.json, results.json
scripts/
  refresh_results.py  Darts1 (sonst Wikipedia) lesen, prüfen, Feed schreiben
  check_integrity.py  Spielplan, Feed und Seite prüfen
tests/                Unit-, Python- und Browser-Tests
.github/workflows/    Test, Deploy und Ergebnisabruf
```

Die App ist eine statische Seite ohne Build-Schritt und ohne Laufzeit-Abhängigkeiten. Die Pakete in `package.json` sind nur Testwerkzeuge.

## Entwicklung

Benötigt werden Node.js 22 und Python 3.12.

```bash
npm ci
npx playwright install --with-deps chromium webkit
npm run serve          # http://127.0.0.1:4173
npm test               # Unit, Python, Integrität und Browser
```

Bei jedem Pull Request und jedem Push auf `main` laufen die Unit-Tests für Turnierlogik, Kalender und Service Worker, die Tests des Ergebnis-Skripts gegen eine echte Darts1-Seite, die Integritätsprüfung, die Browser-Tests mit axe auf Desktop-Chromium, Android-Chromium und iPhone-WebKit sowie der Impeccable-Detektor. Erst danach wird `main` veröffentlicht.

Beim Veröffentlichen bekommt der Service Worker eine Build-Kennung aus dem Inhalt der App-Dateien. Ändert sich Code oder Spielplan, lädt jedes Gerät die neuen Dateien beim nächsten Öffnen. Ein reines Ergebnis-Update lässt den Cache stehen, weil die App den Feed ohnehin zuerst aus dem Netz holt.

Arbeitsregeln für Änderungen stehen in `AGENTS.md`, Produkt- und Designleitlinien in `PRODUCT.md` und `DESIGN.md`.

## Urheberrecht

© 2026 Lennartx7. Alle Rechte vorbehalten. Code, Texte und Gestaltung dürfen ohne schriftliche Erlaubnis nicht kopiert, weitergegeben oder verkauft werden. Details stehen in `LICENSE`.
