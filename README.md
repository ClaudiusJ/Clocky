<img src="public/logo.svg" alt="Clocky, eine Maus mit Brille, lauscht an einer Standuhr" width="140" align="right">

# Clocky

**Ein Stimmgerät für Standuhren.** Clocky hört über das Mikrofon deines Handys das Ticken und zeigt, ob Tick und Tack gleichmäßig sind und wie schnell die Uhr geht.

**[Clocky im Browser öffnen](https://claudiusj.github.io/clocky/)**, ohne Installation.

*English: Clocky is a browser-based timegrapher for pendulum clocks. It listens to the ticking and shows beat error, rate and running time. The interface is in German.*

<img src="docs/screenshot.png" alt="Clocky zeigt einen deutlichen Unterschied zwischen Tick und Tack" width="300">

## Wofür?

Bleibt eine Pendeluhr nach kurzer Zeit stehen, liegt das oft daran, dass sie „hinkt“: Tick und Tack sind ungleich lang. Mit bloßem Ohr ist das schwer zu beurteilen. Clocky misst es und zeigt nach jeder Änderung schnell, ob es besser geworden ist.

## So geht's

1. Handy nah ans Uhrwerk legen, mit Abstand zu Pendel, Ketten und Gewichten.
2. **Messung starten** und das Pendel anstoßen. Nach etwa 10 Sekunden schlägt die Nadel aus. Ziel ist die grüne Mitte.
3. **Pendel ist JETZT ganz links** genau in diesem Moment antippen. Clocky sagt dann, welche Seite der Uhr du etwas anheben solltest, zum Beispiel mit Pappe.
4. **Ich habe etwas verstellt** antippen und neu ablesen.
5. Bleibt die Uhr stehen, notiert Clocky die Laufzeit.

Für das Tempo trägst du die Soll-Schläge pro Stunde ein. Bei einem Sekundenpendel (rund 1 m lang) sind es 3600.

## Grenzen

- Das Display muss anbleiben. Im Hintergrund endet die Messung.
- Ein langer Stundenschlag kann als Stillstand gewertet werden.
- Die Uhr im Handy kann selbst einige Sekunden pro Tag abweichen.
- Die Farbbereiche der Anzeige sind Faustwerte.
- Bisher an einer echten Standuhr ausprobiert. Rückmeldungen zu anderen Uhren sind willkommen.

## Datenschutz

Clocky berechnet alles auf deinem Gerät und überträgt keinen Ton ins Internet. Eine Tonprobe entsteht nur, wenn du sie selbst speicherst. Die Seite wird von GitHub Pages ausgeliefert.

## Entwicklung

Es gibt keine Abhängigkeiten und keinen Build-Schritt. Du brauchst Node.js 24 und für das Zertifikat OpenSSL (in Git für Windows enthalten).

```sh
npm start   # http://localhost:8080 und https://<IP im WLAN>:8443
npm test
```

Das Mikrofon funktioniert auf dem Handy nur über HTTPS. Der lokale Server erzeugt dafür ein eigenes Zertifikat, das du im Browser einmal bestätigst. Über ihn geöffnet, schickt Clocky Tonproben auf Knopfdruck in den Ordner `aufnahmen/` auf dem Rechner.

| Datei | Aufgabe |
|---|---|
| `public/detector.js` | Schläge erkennen und auswerten |
| `public/app.js` | Mikrofon und Anzeige |
| `public/worklet.js` | Tonsignal mit genauer Zeitposition |
| `server.mjs` | Lokaler Server zum Ausprobieren |

## Lizenz

[MIT](LICENSE)
