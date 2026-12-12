# Darts-WM 2026/27

Die App zeigt den Spielplan der PDC-Darts-WM 2026/27 im Ally Pally, führt den Turnierbaum mit den Ergebnissen von Darts1 nach und merkt sich auf jedem Gerät eigene Favoriten. Sie läuft im Browser und lässt sich wie eine App auf dem Startbildschirm ablegen.

**App öffnen:** https://lennartx7.github.io/darts-wm-2026-27/

## Was die App kann

- Heute: Spiele des Tages nach Nachmittags- und Abendsession, dazu das nächste Spiel eines Favoriten mit Countdown.
- Spielplan: alle 127 Spiele von der 1. Runde bis zum Finale am 3. Januar, durchsuchbar und nach Runde, Favoriten, Highlights oder offenen Spielen filterbar.
- Turnierbaum: jede Runde als Paarungsliste. Steht ein Gegner noch nicht fest, nennt die App beide möglichen Spieler oder das Spiel, aus dem der Sieger kommt.
- Spielerprofil: Weg durch das Turnier, nächstes Spiel und, falls ausgeschieden, die Runde, in der Schluss war.
- Meine: Favoriten auswählen, Kalenderdatei mit Erinnerung laden, App installieren.

Favoriten und gesehene Spiele bleiben im Browser des jeweiligen Geräts. Es gibt kein Konto, und es wird nichts synchronisiert.

## Installation

Auf dem iPhone oder iPad wird die Adresse in Safari geöffnet und über Teilen und „Zum Home-Bildschirm“ abgelegt. Unter Android bietet Chrome im Menü „App installieren“ an, und auf dem Desktop steht in der App unter „Meine“ ein Installationsknopf, sobald der Browser das zulässt.

## Daten

- `site/data/schedule.json` enthält den Spielplan mit allen Anwurfzeiten laut Darts1, die Rundenformate und die Highlights. Ab der 3. Runde stehen dort nur Zeiten, da die Spieler erst aus den Ergebnissen folgen.
- `site/data/results.json` ist der Ergebnisfeed. Er bildet den kompletten Turnierbaum von Darts1 ab und wird von `scripts/refresh_results.py` erzeugt.
- Das Skript prüft jede Zeile gegen den Spielplan: Spieler müssen zum Baum passen, Sieger müssen weiterkommen und Satzstände müssen zum Format der Runde passen. Schlägt eine Prüfung fehl, bricht es ab und lässt den letzten gültigen Feed stehen.
- Hat sich nichts geändert, schreibt das Skript den Feed höchstens einmal pro Stunde neu, damit `checkedAt` sichtbar bleibt, ohne alle fünf Minuten einen Commit zu erzeugen.
- Die App lädt den Feed beim Öffnen und danach alle zwei Minuten, solange sie sichtbar ist. Offline zeigt sie den zuletzt geladenen Stand und kennzeichnet ihn als gespeichert.

Alle Zeiten sind deutsche Zeit. Anwurfzeiten können sich verschieben, wenn ein Spiel davor länger dauert. Die App ist kein Liveticker: Ein Spiel gilt als „Live“, sobald Darts1 einen Zwischenstand zeigt.

Quellen: [Darts1 Startzeiten](https://www.darts1.de/dart-wm/dart-wm-startzeiten.php), [Darts1 Ergebnisse](https://www.darts1.de/dart-wm/dart-wm-ergebnisse.php), [PDC](https://www.pdc.tv/).

## Ergebnisse automatisch holen

Der Workflow „Refresh results“ ruft Darts1 ab, committet einen geänderten Feed auf `main` und veröffentlicht die Seite neu. Er ist für alle fünf Minuten eingeplant und stoppt nach dem 5. Januar 2027 von selbst.

Der Zeitplan von GitHub Actions ist allerdings unzuverlässig. In diesem Repository ist er seit dem 11. Dezember kein einziges Mal angelaufen, was GitHub bei wenig genutzten Repositories bekanntermaßen vorkommt. Damit die Ergebnisse trotzdem zuverlässig kommen, löst ein externer Dienst den Workflow alle fünf Minuten aus. Eingerichtet wird das einmalig so:

1. Auf GitHub unter Settings, Developer settings, Fine-grained tokens einen Token anlegen. Er bekommt Zugriff nur auf dieses Repository, die Berechtigung „Actions: Read and write“ und ein Ablaufdatum nach dem Turnier.
2. Bei [cron-job.org](https://cron-job.org) (kostenlos) einen Cronjob anlegen, der alle fünf Minuten diese Adresse aufruft:
   `https://api.github.com/repos/Lennartx7/darts-wm-2026-27/actions/workflows/refresh-results.yml/dispatches`
3. Unter „Erweitert“ die Methode POST wählen und als Body `{"ref":"main"}` eintragen.
4. Als Header `Authorization: Bearer <Token>`, `Accept: application/vnd.github+json` und `X-GitHub-Api-Version: 2022-11-28` setzen.
5. Den Job einmal testen. GitHub antwortet mit Status 204, und unter Actions erscheint ein Lauf von „Refresh results“.

Der Token kann nur Workflows starten und keinen Code ändern. Läuft er ab oder wird er gelöscht, fällt die App auf den GitHub-Zeitplan zurück.

## Aufbau

```
site/                 veröffentlichte App (GitHub Pages)
  index.html
  css/app.css
  js/app.js           Oberfläche, Ansichten, Speicher
  js/tournament.js    Turnierbaum aus Spielplan und Feed
  js/ics.js           Kalenderexport
  sw.js               Service Worker für den Offline-Betrieb
  data/               schedule.json, results.json
scripts/
  refresh_results.py  Darts1 lesen, prüfen, Feed schreiben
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
