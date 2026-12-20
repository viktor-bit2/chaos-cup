# Chaos Cup 🏆

Ein knallbuntes 3D-Partyspiel für 1–4 Spieler mit zehn Minispielen – direkt im Browser,
gemacht für iPad und MacBook. Leere Plätze füllen Bots auf.

## Spielen

- **Lokal:** Alle spielen an einem Gerät – per Touch (bis zu zwei Spieler pro iPad, jeder auf
  seiner Bildschirmhälfte), Tastatur (WASD + Leertaste oder Pfeiltasten + Enter) oder Controller
  (z. B. Xbox-Controller einschalten und A drücken).
- **Online:** „Online spielen“ → „Raum erstellen“ und den vierstelligen Code an die anderen
  schicken. Sie öffnen dieselbe Seite, wählen „Online spielen“ und tippen den Code ein.
  Die Geräte verbinden sich direkt miteinander (WebRTC); der Host rechnet das Spiel.
- **Modi:** Turnier über 3–10 Runden mit Siegerehrung oder freie Spielauswahl.

## Technik

- Three.js (r187) mit eigener HDR-Nachbearbeitung, Qualitätsstufen und adaptiver Auflösung
- Musik und Soundeffekte werden komplett im Browser synthetisiert (kein Audio-Download)
- Host-autoritative Simulation mit 60 Hz, Snapshots mit 30 Hz und Interpolation
- Keine Build-Tools nötig: reine ES-Module, alle Bibliotheken liegen in `vendor/`

## Entwicklung

```sh
python3 -m http.server 8080   # dann http://localhost:8080 öffnen
```

Nützliche URL-Parameter: `?demo=1` (Bots spielen ein Turnier), `?games=sumo,kart` (nur diese
Spiele), `?dev=game&id=sumo&n=4` (ein Minispiel einzeln testen), `?room=ABCD` (Online-Raum direkt betreten).

## Veröffentlichen (GitHub Pages)

Das Repository enthält nur statische Dateien. In den Repository-Einstellungen unter
**Settings → Pages** als Quelle „Deploy from a branch“, Branch `main` und Ordner `/ (root)` wählen –
nach ein bis zwei Minuten ist das Spiel unter `https://<name>.github.io/<repo>/` erreichbar.

## Lizenzen

Mitgelieferte Bibliotheken: three.js und Trystero (MIT), Schrift Fredoka (SIL OFL 1.1) –
die Lizenztexte stehen in `vendor/LICENSES.txt`.
