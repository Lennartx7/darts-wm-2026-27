# Darts WM 2026/27 – gemeinsame App mit persönlichen Favoriten

Installierbare, mobil optimierte Web-App für alle Darts-WM-Fans. Alle nutzen denselben Spielplan und wählen ihre Favoriten unabhängig voneinander.

## Enthalten
- Vollständiger Spielplan für alle Besucher (alle 64 Erstrundenpartien; kommende Runden werden nach den Ergebnissen konkretisiert)
- Individuell auswählbare Favoritenliste mit allen 128 Teilnehmern
- Favoriten werden pro Gerät lokal gespeichert; dieselbe App-URL kann mit Freunden geteilt werden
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

App-Adresse: https://lennartx7.github.io/darts-wm-2026-27/

Falls Pages für das Repository noch nicht aktiviert ist: **Settings → Pages → Build and deployment → Source: GitHub Actions** wählen.

## iPhone-Installation
1. Veröffentlichte HTTPS-Adresse in Safari öffnen.
2. Auf „Teilen“ tippen.
3. „Zum Home-Bildschirm“ wählen.
4. „Hinzufügen“ tippen.

## Automatische Ergebnisse
- GitHub Actions ruft die veröffentlichte Darts1-Ergebnisseite ungefähr alle 15 Minuten ab.
- Die Tabelle wird lokal im Workflow in ein JSON-Format umgewandelt; dafür ist kein kostenpflichtiger API-Dienst erforderlich.
- Die App lädt den letzten veröffentlichten Ergebnisstand beim Öffnen und während der Nutzung erneut.
- Abgeschlossene Erstrundenpartien zeigen den Satzstand und den Sieger; daraus werden bekannte Teilnehmer der zweiten Runde ergänzt.
- Neue Daten werden nur dann im Repository gespeichert, wenn sich die Ergebnisse tatsächlich geändert haben.
- Vor jeder Veröffentlichung prüft ein Integritätstest alle 64 Erstrundenpartien, 128 Teilnehmer, 32 Zweitrundenpartien und die eindeutige Zuordnung aller 64 Ergebnisdatensätze.
- Ändert Darts1 die Tabellenstruktur oder ist die Seite vorübergehend nicht erreichbar, bleibt der letzte gültige Datenstand erhalten.

Die Quelle ist die öffentlich sichtbare Ergebnisübersicht von Darts1. Die Anwurfzeiten können sich durch längere vorherige Spiele verschieben. Der Abruf ist kein sekundengenauer Live-Ticker. Push-Benachrichtigungen benötigen weiterhin einen separaten Push-Dienst und sind nicht aktiviert.

Der Service Worker hält den letzten Ergebnisstand auch für den Offline-Fall vor.

Quelle für Spielplan und Startzeiten: https://www.darts1.de/dart-wm/dart-wm-startzeiten.php
