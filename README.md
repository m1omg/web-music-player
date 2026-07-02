# 🎵 Prehrávač hudby v prehliadači

Jednoduchý webový prehrávač audia s **12-pásmovým ekvalizérom** a **vizualizátorom so 4 režimami**.
Postavený celý na natívnom **Web Audio API** — žiadne knižnice, žiadny build.

## Spustenie

Stačí otvoriť `index.html` v prehliadači (dvojklik alebo pretiahnuť do okna).
Funguje aj bez servera. Prípadne lokálny server:

```bash
python3 -m http.server 8000
# potom otvor http://localhost:8000
```

## Funkcie

- **Formáty**: `.mp3`, `.m4a`, `.wav`, `.ogg` (+ podľa prehliadača aj `.flac`, `.opus`, `.aac`)
- **12-pásmový ekvalizér** (30 Hz – 16 kHz, ±12 dB) so žánrovými presetmi
  (Flat, Rock, Pop, Jazz, Klasika, Bass Boost, Treble Boost, Vokál) a tlačidlom Reset
- **Vizualizátor** so 4 režimami: frekvenčné stĺpce, oscilloskop, kruhové spektrum, časticové pole
- **Playlist**: pridávanie viacerých súborov, drag & drop pridávanie aj preraďovanie,
  ⏮ / ⏯ / ⏭, 🔀 shuffle, 🔁 repeat (vyp / celý playlist / jedna skladba)
- Seek, hlasitosť, klávesové skratky (**medzerník** = play/pauza, **Shift + ←/→** = predošlá/ďalšia)
- Nastavenia EQ, hlasitosti a režimu sa ukladajú do `localStorage`

## Súbory

| Súbor        | Obsah                                              |
|--------------|----------------------------------------------------|
| `index.html` | Kostra UI                                          |
| `style.css`  | Tmavá téma s neon akcentmi                         |
| `app.js`     | Audio engine, EQ, vizualizátor, playlist           |

## Audio graf

```
<audio> → MediaElementSource
        → 12× BiquadFilterNode (peaking, EQ)
        → GainNode (master)
        → AnalyserNode (dáta pre vizualizátor)
        → výstup (reproduktory)
```

## Poznámka o kodekoch

Prehrávanie závisí od natívnych kodekov prehliadača:

- **Chrome / Edge / Firefox** — mp3, wav, ogg a väčšinou aj m4a (AAC)
- **Safari** — mp3, m4a, wav, ale **nepodporuje `.ogg`**

Pri nepodporovanom formáte prehrávač zobrazí chybové hlásenie.
