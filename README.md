# Concert Ticket (Konzertticket)

Mobile Web-App ohne Build: Tracks, Alben und Artists aus `data_out/ranking_export.json` per 1-gegen-1-Duell ranken (Glicko-2). Oberfläche auf Englisch, Zielgerät Pixel 9 (Chrome, ca. 412 × 923 CSS-Pixel).

## Dateien

- `index.html`, `style.css`, `app.js`: Oberfläche (Start, Duel, Ranking, Data)
- `core.js`: Logik ohne Oberfläche (Glicko-2, Paarwahl, Import, Merges, Undo)
- `sw.js`, `manifest.webmanifest`, `icon*`: offline und Homescreen
- `test/core.test.js`: Logik-Tests, `node app/test/core.test.js`
- `test/build-preview.py` → `test/vorschau.html`: Einzeldatei mit Demo-Daten zum Prüfen ohne Server

## Lokal starten

```bash
python3 -m http.server 8000 --directory app
```

Dann `http://localhost:8000` öffnen. In der Claude-Sandbox ist das Binden eines Ports gesperrt (`allowLocalBinding`).

## Daten

- Import unter **Data → Choose file**: nimmt `ranking_export.json` oder einen exportierten Zwischenstand (`concert-ticket-backup-*.json`).
- Beim Import des R-Exports: neue Einträge kommen mit Startwertung 1500 und höchster Unsicherheit in laufende Rankings. Rausgeworfene bleiben draußen.
- `merges`: Wertung, Verlauf und übersprungene Paare wandern von `id` auf `merge_into`. Gibt es beide, bleibt die sicherere Wertung (kleineres rd).
- Eigene Namen: in der Rangliste einen Eintrag antippen → **Rename**. Gespeichert in `state.renames`, überleben Importe und Backups; leer lassen setzt auf den Import-Namen zurück. Bei `merges` wandert der eigene Name mit, falls das Ziel keinen hat.
- **Spotify ↗** im selben Menü öffnet `https://open.spotify.com/<track|album|artist>/<id>` (auf Android normalerweise in der Spotify-App).
- Der Stand liegt in `localStorage` (`konzertticket.v1`), mit echten Daten rund 250 KB.
- Cover werden beim ersten Anzeigen offline gespeichert, falls i.scdn.co CORS erlaubt (ungeprüft).

## Tastenkürzel (Duel, Mac/Browser)

- `↑` / `1`: oberes Ticket gewinnt, `↓` / `2`: unteres
- `→`, Leertaste oder `s`: Später
- `x`, dann `↑`/`↓` oder `1`/`2`: Ticket rauswerfen, `Esc` bricht ab
- `u`, `z` oder Backspace: Rückgängig
- Die Hinweiszeile erscheint nur mit Maus oder Trackpad, nicht auf dem Handy.

## Feinwerte (`core.js`, `CFG`)

- Start: r 1500, rd 350, Volatilität 0,06, tau 0,5.
- „Punched“ (sicher) ab rd ≤ 100. Sicherheit in % = Mittel über (350 − rd) / 250.
- Rauswerfen (Out): nur das gewählte Ticket geht; das andere bleibt auf seiner Seite und bekommt einen neuen Gegner.
- Übersprungene Paare ruhen 25 Duelle. Rückgängig reicht 500 Schritte zurück.

## Nach Änderungen

`?v=` in `index.html` und `sw.js` sowie `SHELL` in `sw.js` hochzählen, sonst liefert der Browser alte Dateien.
