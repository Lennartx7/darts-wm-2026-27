# Darts WM 2026/27 – persönlicher Spielplan

Installierbare, mobil optimierte Web-App für deinen persönlichen Darts-WM-Spielplan.

## Enthalten
- 18 persönliche Favoriten
- Pflichtspiele und zusätzliche Highlights
- Filter nach Favoriten, Highlights, offenen Spielen, Datum und Suche
- Mögliche Paarungen der zweiten Runde, ausdrücklich vorläufig
- Session-Startzeiten der späteren Runden
- Spiele abhaken und Sieger manuell eintragen
- Kalenderexport mit Erinnerungen
- Lokale Speicherung persönlicher Markierungen
- PWA-Manifest und Offline-Grundfunktionen

## Veröffentlichung
GitHub Actions veröffentlicht die statische Website über GitHub Pages bei jedem Push auf `main`.

Geplante Adresse: https://lennartx7.github.io/darts-wm-2026-27/

Falls Pages für das Repository noch nicht aktiviert ist: **Settings → Pages → Build and deployment → Source: GitHub Actions** wählen.

## iPhone-Installation
1. Veröffentlichte HTTPS-Adresse in Safari öffnen.
2. Auf „Teilen“ tippen.
3. „Zum Home-Bildschirm“ wählen.
4. „Hinzufügen“ tippen.

## Aktualität und Grenzen
Die eingebauten Begegnungen und Startzeiten sind ein gepflegter Spielplanstand. Die App hat noch keine verifizierte Live-Ergebnis-API und behauptet daher nicht, Ergebnisse automatisch zu aktualisieren. Über die Links in der App lassen sich die aktuellen Ergebnisse und der veröffentlichte Spielplan beim Anbieter öffnen.

Der Service Worker ermöglicht das erneute Öffnen der zuletzt geladenen App bei schlechter Verbindung. Push-Benachrichtigungen benötigen einen separaten Push-Dienst und sind derzeit nicht aktiviert.

Quelle für Spielplan und Startzeiten: https://www.darts1.de/dart-wm/dart-wm-startzeiten.php
