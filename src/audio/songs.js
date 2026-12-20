// Song definitions for the procedural soundtrack (see render.js for the DSL).
// Track types: drum (pat chars X x o r f), bass (R r 5 8 3 7 6 2 b c), chord (x X o d u), arp (digits),
// mel (tokens NOTE:steps, '|' = bar line). '-' ties, '.' rests. vol in dB, rev/dly = send amounts.
const bar = (s) => s;                 // readability helper for pattern strings
const join = (...bars) => bars.join(' | ');

// shared drum patterns (16 steps)
const K4 = 'x...x...x...x...';
const BACK = '....x.......x...';
const H8 = 'o.x.o.x.o.x.o.x.';
const OFF8 = '..x...x...x...x.';
const H16 = 'xoxoxoxoxoxoxoxo';
const S16 = 'oxoxoxoxoxoxoxox';
const CR = 'X...............';

// =====================================================================================================
// MENU – catchy main theme. C major, 122 BPM, I–V–vi–IV hook + lifted B part.
const MENU_MEL = join(
  'G4:2 C5:2 E5:2 G5:4 E5:2 D5:2 C5:2', 'D5:2 G5:2 B5:4 A5:2 G5:2 D5:4', 'E5:2 A5:2 C6:4 B5:2 A5:2 E5:2 G5:2', 'F5:3 E5:1 D5:2 C5:2 A4:4 -:4',
  'G4:2 C5:2 E5:2 G5:4 E5:2 D5:2 C5:2', 'D5:2 G5:2 B5:4 A5:2 G5:2 B5:2 D6:2', 'E6:4 D6:2 C6:2 B5:2 A5:2 G5:2 E5:2', 'F5:2 A5:2 C6:2 A5:2 G5:4 -:4',
  'A5:4 C6:2 A5:2 G5:4 F5:4', 'G5:2 A5:2 B5:2 D6:2 B5:4 G5:4', 'G5:4 B5:2 G5:2 E5:4 D5:2 E5:2', 'C5:2 E5:2 A5:4 G5:2 E5:2 C5:4',
  'A5:2 G5:2 F5:2 A5:2 C6:4 A5:4', 'B5:2 A5:2 G5:2 B5:2 D6:4 B5:2 D6:2', 'E6:6 D6:2 C6:4 G5:4', 'D5:4 -:2 G4:2 B4:2 D5:2 F5:4',
);

// PODIUM – triumphant anthem with trumpet fanfare, timpani and strings. C major, 96 BPM.
const PODIUM_MEL = join(
  'G4:2 G4:1 G4:1 C5:6 E5:2 G5:4', 'A5:6 G5:2 F5:4 A5:4', 'G5:6 F5:2 D5:4 B4:4', 'C5:8 E5:4 G5:4',
  'A5:6 B5:2 C6:4 A5:4', 'F5:6 G5:2 A5:4 C6:4', 'D6:6 C6:2 B5:4 G5:4', 'D5:4 G5:4 B5:4 D6:4',
  'C6:6 A5:2 F5:4 A5:4', 'D6:6 B5:2 G5:4 B5:4', 'E6:6 D6:2 B5:4 G5:4', 'C6:6 B5:2 A5:4 E5:4',
  'F5:4 A5:4 C6:4 F6:4', 'G6:6 F6:2 D6:4 B5:4', 'C6:8 G5:4 E5:4', 'C5:4 E5:4 G5:4 -:4',
);

// SUMO – bouncy arctic: glockenspiel + marimba over a plucky shuffle. F major, 112 BPM.
const SUMO_MEL = join(
  'C5:2 F5:2 A5:2 C6:2 A5:4 F5:4', 'G5:2 E5:2 C5:2 E5:2 G5:4 -:4', 'F5:2 A5:2 D6:2 C6:2 A5:4 F5:2 D5:2', 'D5:3 F5:1 Bb5:4 A5:2 G5:2 F5:4',
  'C5:2 F5:2 A5:2 C6:2 D6:2 C6:2 A5:4', 'Bb5:2 G5:2 E5:2 C5:2 E5:2 G5:2 C6:4', 'D6:4 C6:2 Bb5:2 A5:2 G5:2 F5:2 D5:2', 'E5:4 G5:4 C5:4 -:4',
  'A5:4 F5:2 A5:2 D6:4 A5:4', 'Bb5:4 F5:2 Bb5:2 D6:4 Bb5:4', 'C6:2 A5:2 F5:2 A5:2 C6:2 F6:2 C6:4', 'G5:4 E5:2 G5:2 C6:4 E5:4',
  'F5:2 E5:2 D5:2 F5:2 A5:4 D6:4', 'D6:2 C6:2 Bb5:2 D6:2 F6:4 D6:4', 'Bb5:2 A5:2 G5:2 Bb5:2 D6:2 C6:2 Bb5:2 G5:2', 'E5:2 G5:2 Bb5:2 C6:2 E6:4 -:4',
);

// BODENLOS – bubbly candy-pop with chip lead and bubble arps. A major, 132 BPM.
const BODEN_MEL = join(
  'E5:2 A5:2 C#6:2 A5:2 E5:2 A5:2 C#6:4', 'C#6:2 B5:2 A5:2 F#5:2 A5:4 C#5:4', 'D5:2 F#5:2 A5:2 D6:2 C#6:2 A5:2 F#5:4', 'E5:2 G#5:2 B5:2 E6:2 D6:4 B5:4',
  'E5:2 A5:2 C#6:2 A5:2 E5:2 A5:2 E6:4', 'F#6:2 E6:2 C#6:2 A5:2 C#6:4 F#5:4', 'A5:2 B5:2 A5:2 F#5:2 D5:2 F#5:2 A5:4', 'G#5:4 B5:4 E6:4 -:4',
  'D6:4 C#6:2 B5:2 F#5:4 B5:4', 'E6:2 D6:2 B5:2 G#5:2 E5:4 B5:4', 'E6:4 C#6:2 G#5:2 E5:4 G#5:4', 'A5:2 C#6:2 F#6:2 E6:2 C#6:4 A5:4',
  'B5:2 C#6:2 D6:2 F#6:2 E6:2 D6:2 B5:4', 'G#5:2 A5:2 B5:2 E6:2 D6:2 B5:2 G#5:4', 'A5:2 C#6:2 E6:4 C#6:2 A5:2 E5:4', 'D6:2 C#6:2 B5:2 G#5:2 B5:2 D6:2 E6:4',
);

// FARBSCHLACHT – funk: slap bass, clav, brass stabs, horn line. E dorian, 104 BPM, 16th swing.
const fb = (r, o, t, f, s) => `${r}:2 ${o}:1 -:2 ${r}:1 ${t}:1 ${f}:1 -:1 ${r}:1 -:1 ${s}:1 ${o}:2 ${f}:1 ${s}:1`;
const FB = {
  Em7: fb('E2', 'E3', 'G2', 'B2', 'D3'), A7: fb('A1', 'A2', 'C#2', 'E2', 'G2'), Cmaj7: fb('C2', 'C3', 'E2', 'G2', 'B2'),
  Bm7: fb('B1', 'B2', 'D2', 'F#2', 'A2'), Am7: fb('A1', 'A2', 'C2', 'E2', 'G2'), D7: fb('D2', 'D3', 'F#2', 'A2', 'C3'), B7: fb('B1', 'B2', 'D#2', 'F#2', 'A2'),
};
const FARB_BASS = join(FB.Em7, FB.A7, FB.Em7, FB.A7, FB.Em7, FB.A7, FB.Em7, FB.A7, FB.Cmaj7, FB.Bm7, FB.Am7, FB.D7, FB.Cmaj7, FB.Bm7, FB.Am7, FB.B7);
const FARB_MEL = join(
  '-:2 B4:1 D5:1 E5:2 G5:1 E5:1 -:2 D5:1 E5:1 -:4', '-:2 C#5:1 E5:1 G5:2 A5:1 G5:1 -:2 E5:1 C#5:1 B4:4',
  '-:2 B4:1 D5:1 E5:2 G5:1 E5:1 -:2 D5:1 E5:1 -:4', '-:2 C#5:1 E5:1 G5:2 A5:1 B5:1 -:2 A5:1 G5:1 E5:4',
  '-:2 B4:1 D5:1 E5:2 G5:1 E5:1 -:2 D5:1 E5:1 -:4', '-:2 C#5:1 E5:1 G5:2 A5:1 G5:1 -:2 E5:1 C#5:1 B4:4',
  '-:2 B4:1 D5:1 E5:2 G5:1 E5:1 -:2 D5:1 E5:1 -:4', '-:2 C#5:1 E5:1 G5:2 A5:1 B5:1 D6:2 B5:2 A5:4',
  'G5:4 E5:2 G5:2 B5:4 A5:2 G5:2', 'F#5:4 D5:2 F#5:2 A5:6 -:2', 'E5:2 G5:2 A5:2 C6:2 B5:2 A5:2 G5:2 E5:2', 'F#5:4 A5:2 C6:2 D6:4 -:4',
  'E6:2 D6:2 B5:2 G5:2 A5:2 B5:2 G5:4', 'D6:2 B5:2 A5:2 F#5:2 A5:4 B5:4', 'C6:4 B5:2 A5:2 G5:2 E5:2 G5:4', 'F#5:2 A5:2 B5:2 D#6:2 F#6:4 -:4',
);

// JUWELEN – sparkly, mysterious-but-happy: celesta, bells, vibes. D minor (Aeolian lift), 116 BPM.
const JUWEL_MEL = join(
  'A5:4 D6:2 E6:2 F6:4 E6:2 D6:2', 'D6:4 F6:2 D6:2 Bb5:4 -:4', 'C6:4 F6:2 G6:2 A6:4 G6:2 F6:2', 'E6:4 G6:2 E6:2 C6:4 -:4',
  'A5:2 D6:2 F6:2 A6:2 G6:2 F6:2 E6:2 D6:2', 'F6:4 D6:4 Bb5:4 D6:4', 'C6:2 F6:2 A6:2 C7:2 A6:4 F6:4', 'G6:4 E6:4 C6:4 -:4',
  'D6:4 G6:4 F6:2 D6:2 Bb5:4', 'D6:2 F6:2 Bb6:4 A6:2 F6:2 D6:4', 'C6:2 F6:2 A6:4 G6:2 F6:2 C6:4', 'E6:2 G6:2 C7:4 B6:2 G6:2 E6:4',
  'Bb6:4 A6:2 G6:2 D6:4 G6:4', 'F6:2 G6:2 F6:2 D6:2 Bb5:4 D6:4', 'D6:4 E6:4 A5:4 D6:4', 'C#6:4 E6:4 A6:4 -:4',
);

// BOMBE – frantic circus / electro-swing: tuba oom-pah, accordion, brass stabs. G minor, 148 BPM, swung.
const BOMB_MEL = join(
  'D5:2 C#5:1 D5:1 G5:2 Bb5:2 A5:2 G5:2 D5:4', 'F#5:2 E5:1 F#5:1 A5:2 C6:2 Bb5:2 A5:2 F#5:4', 'G5:2 F#5:1 G5:1 Bb5:2 D6:2 C6:2 Bb5:2 G5:4', 'A5:2 G5:2 F#5:2 E5:2 D5:4 -:4',
  'Eb5:2 D5:1 Eb5:1 G5:2 C6:2 Bb5:2 G5:2 Eb5:4', 'D5:2 C#5:1 D5:1 G5:2 Bb5:2 D6:4 Bb5:4', 'C6:2 Bb5:2 A5:2 G5:2 F#5:2 E5:2 D5:2 C5:2', 'Bb4:4 D5:4 G4:4 -:4',
  'G5:4 Bb5:4 Eb6:4 D6:2 C6:2', 'D6:4 A5:4 F#5:4 E5:2 D5:2', 'G5:2 A5:2 Bb5:2 D6:2 G6:4 D6:4', 'F6:2 Eb6:2 D6:2 C6:2 Bb5:4 F5:4',
  'Eb6:2 D6:2 C6:2 G5:2 Eb5:4 C5:4', 'D5:2 G5:2 Bb5:2 D6:2 G6:4 -:4', 'F#6:2 E6:2 D6:2 C6:2 A5:2 F#5:2 D5:4', 'A5:2 C6:2 D6:2 F#6:2 A6:4 -:4',
);

// LASER – synth-pop / electro with pumping pads and arps. B minor, 126 BPM.
const LASER_MEL = join(
  'F#5:2 F#5:2 B5:4 A5:2 F#5:2 D5:4', 'D5:2 E5:2 G5:4 F#5:2 E5:2 D5:2 B4:2', 'A4:2 D5:2 F#5:4 E5:2 D5:2 A5:4', 'C#6:4 B5:2 A5:2 E5:4 -:4',
  'F#5:2 F#5:2 B5:4 A5:2 F#5:2 D6:4', 'B5:2 A5:2 G5:4 F#5:2 G5:2 B5:4', 'A5:2 F#5:2 D5:4 E5:2 F#5:2 A5:4', 'E5:4 C#5:4 A4:4 -:4',
  'G5:4 B5:4 E6:4 D6:2 B5:2', 'D6:4 B5:2 G5:2 B5:4 D6:4', 'F#6:4 E6:2 D6:2 A5:4 F#5:4', 'E6:2 C#6:2 A5:2 E5:2 C#6:4 A5:4',
  'B5:2 E6:2 G6:4 F#6:2 E6:2 B5:4', 'D6:2 G6:2 B6:4 A6:2 G6:2 D6:4', 'C#6:4 E6:4 A6:4 G6:2 E6:2', 'C#6:2 B5:2 A5:2 E5:2 F#5:4 -:4',
);

// TURMBAU – playful: ukulele strums, whistle tune, clave, upright bass. G major, 100 BPM, shuffle.
const TURM_MEL = join(
  'D5:2 G5:2 B5:4 A5:2 G5:2 E5:4', 'G5:2 F#5:2 E5:4 D5:2 E5:2 B4:4', 'C5:2 E5:2 G5:4 A5:2 G5:2 E5:4', 'F#5:4 A5:4 D5:4 -:4',
  'D5:2 G5:2 B5:4 A5:2 B5:2 D6:4', 'E6:4 D6:2 B5:2 G5:4 E5:4', 'G5:2 A5:2 G5:2 E5:2 C5:4 E5:4', 'D5:4 F#5:4 A5:4 -:4',
  'E5:4 G5:4 C6:4 B5:2 A5:2', 'A5:4 F#5:2 D5:2 F#5:4 A5:4', 'B5:4 F#5:2 D5:2 F#5:2 A5:2 B5:4', 'G5:2 F#5:2 E5:2 G5:2 B5:4 E5:4',
  'C6:2 B5:2 A5:2 G5:2 E5:4 G5:4', 'F#5:2 G5:2 A5:2 D6:2 C6:4 A5:4', 'B5:4 D6:2 B5:2 G5:4 -:4', 'A5:2 C6:2 B5:2 A5:2 F#5:2 A5:2 D5:4',
);

// SCHNELLZIEHER – cheerful spaghetti western: whistle, twangy gallop guitar, castanets. A minor, 138 BPM.
const WEST_MEL = join(
  'A4:2 E5:2 A5:6 G5:1 A5:1 G5:2 E5:2', 'D5:2 G5:2 B5:6 A5:1 B5:1 A5:2 G5:2', 'F5:2 A5:2 C6:6 B5:1 C6:1 A5:2 F5:2', 'G#5:4 B5:4 E6:6 -:2',
  'A5:2 E5:2 A5:2 C6:2 E6:6 D6:2', 'D6:2 B5:2 G5:2 B5:2 D6:6 C6:2', 'C6:2 A5:2 F5:2 A5:2 C6:4 B5:2 A5:2', 'G#5:2 A5:2 B5:4 E5:4 -:4',
  'E5:4 G5:4 C6:6 B5:2', 'B5:4 D6:4 G5:6 A5:2', 'C6:4 B5:2 A5:2 E5:4 A5:4', 'G#5:4 B5:2 D6:2 E6:6 -:2',
  'G6:4 E6:2 C6:2 G5:4 C6:4', 'B5:4 G5:2 D5:2 G5:4 B5:4', 'A5:4 C6:2 F6:2 E6:2 D6:2 C6:2 A5:2', 'B5:2 G#5:2 E5:2 G#5:2 B5:4 E5:4',
);

// KART – driving pop-rock: saw power chords, rock bass, fast drums, saw lead. E major, 156 BPM.
const KART_MEL = join(
  'B4:2 E5:2 G#5:2 B5:4 G#5:2 F#5:2 E5:2', 'D#5:2 F#5:2 B5:4 A5:2 G#5:2 F#5:4', 'E5:2 G#5:2 C#6:4 B5:2 G#5:2 E5:4', 'A5:4 G#5:2 F#5:2 E5:4 C#5:4',
  'B4:2 E5:2 G#5:2 B5:4 C#6:2 B5:2 G#5:2', 'F#5:4 D#5:2 F#5:2 B5:4 D#6:4', 'E6:4 C#6:2 B5:2 A5:4 E5:4', 'F#5:4 G#5:4 A5:4 B5:4',
  'C#6:4 B5:2 C#6:2 E6:4 C#6:4', 'B5:4 A5:2 B5:2 C#6:4 A5:4', 'G#5:2 B5:2 E6:4 D#6:2 B5:2 G#5:4', 'F#5:2 A5:2 B5:4 D#6:4 F#6:4',
  'E6:4 D#6:2 C#6:2 B5:4 G#5:4', 'A5:2 B5:2 C#6:2 E6:2 C#6:4 A5:4', 'B5:4 D#6:4 F#6:4 E6:2 D#6:2', 'F#6:4 D#6:2 B5:2 A5:2 G#5:2 F#5:2 D#5:2',
);

// LAVA – urgent tribal/latin percussion with a brass riff. C minor, 128 BPM.
const LAVA_MEL = join(
  'G4:2 C5:2 Eb5:2 G5:2 -:2 G5:2 F5:2 Eb5:2', 'C5:2 Eb5:2 Ab5:4 G5:2 F5:2 Eb5:4', 'D5:2 F5:2 Bb5:4 Ab5:2 G5:2 F5:4', 'G5:4 Eb5:4 C5:4 -:4',
  'G5:2 Bb5:2 C6:2 G5:2 -:2 C6:2 Bb5:2 G5:2', 'Ab5:2 C6:2 Eb6:4 C6:2 Bb5:2 Ab5:4', 'Bb5:2 D6:2 F6:4 Eb6:2 D6:2 Bb5:4', 'B5:4 D6:4 G5:4 -:4',
  'C6:4 Ab5:2 C6:2 Eb6:4 C6:4', 'D6:4 Bb5:2 D6:2 F6:4 D6:4', 'Eb6:2 D6:2 C6:2 G5:2 Eb6:4 C6:4', 'G5:2 Ab5:2 G5:2 F5:2 Eb5:4 G5:4',
  'Ab5:2 G5:2 Ab5:2 C6:2 Eb6:4 C6:4', 'Bb5:2 C6:2 D6:2 F6:2 D6:4 Bb5:4', 'B5:2 C6:2 D6:2 F6:2 D6:4 B5:4', 'G6:4 F6:2 D6:2 B5:4 G5:4',
);

export const SONGS = {
  menu: {
    id: 'menu', bpm: 122, bars: 16, loud: -17,
    chords: 'C | G | Am | F | C | G | Am | F | F | G | Em | Am | F | G | C | G',
    rev: { rt: 1.5, damp: 6000 }, dly: { beats: 0.75, fb: 0.3, lp: 3000, wet: 0.7 },
    tracks: [
      { t: 'drum', drum: 'kick', pat: K4, vol: -3, opt: { f0: 150, f1: 48, decay: 0.3 } },
      { t: 'drum', drum: 'clap', pat: BACK, vol: -4, rev: 0.25 },
      { t: 'drum', drum: 'snare', pat: BACK, vol: -9, opt: { decay: 0.12 }, over: { 7: '....X.......X.xx', 15: '....X...X.x.XrXX' } },
      { t: 'drum', drum: 'hat', pat: H8, vol: -15, pan: 0.25 },
      { t: 'drum', drum: 'crash', pat: null, over: { 0: CR, 8: CR }, vol: -13, pan: -0.2 },
      { t: 'bass', inst: 'bassPluck', pat: 'R-.RR-.RR-.RR-5-', vol: -4 },
      { t: 'chord', inst: 'padBright', pat: 'x---------------', voice: 64, vol: -13, rev: 0.35 },
      { t: 'arp', inst: 'pluck', pat: '0.2.1.2.0.2.1.2.', voice: 70, nv: 3, vol: -12, dly: 0.35, rev: 0.15, pan: -0.25 },
      { t: 'mel', inst: 'leadSquare', mel: MENU_MEL, vol: -7, rev: 0.2, dly: 0.18 },
      { t: 'mel', inst: 'glock', mel: MENU_MEL, tr: 12, on: [[8, 16]], vol: -17, rev: 0.25, pan: 0.3 },
    ],
    intense: [
      { t: 'drum', drum: 'hat', pat: '.o.o.o.o.o.o.o.o', vol: -17, pan: -0.3 },
      { t: 'drum', drum: 'tamb', pat: BACK, vol: -15, pan: 0.4 },
      { t: 'drum', drum: 'crash', pat: null, over: { 4: CR, 12: CR }, vol: -14, pan: 0.25 },
      { t: 'arp', inst: 'pluckSquare', pat: '0123012301230123', voice: 82, nv: 3, vol: -18, pan: 0.35, dly: 0.25 },
      { t: 'drum', drum: 'kick', pat: null, over: { 7: '............x.x.', 15: '..........x.x.x.' }, vol: -5 },
    ],
  },

  podium: {
    id: 'podium', bpm: 96, bars: 16, loud: -17,
    chords: 'C | F/C | G/B | C | Am | F | G | G | F | G | Em | Am | F | G | C | C',
    rev: { rt: 2.2, damp: 5200, size: 1.2 },
    tracks: [
      { t: 'drum', drum: 'kick', pat: 'x.......x.......', vol: -5, opt: { f0: 120, f1: 42, decay: 0.38 } },
      { t: 'drum', drum: 'snare', pat: '....X......oX...', vol: -9, rev: 0.3, opt: { decay: 0.18 }, over: { 7: '....X...X.x.XrXX', 15: '....X.......XrXX' } },
      { t: 'drum', drum: 'timpani', pat: null, opt: { midi: 36 }, vol: -4, rev: 0.3, over: { 0: 'X.......x.......', 3: 'X.......x...x.x.', 14: 'X...x...X...x...', 15: 'X...............' } },
      { t: 'drum', drum: 'timpani', pat: null, opt: { midi: 43 }, vol: -4, rev: 0.3, over: { 6: 'X.......x.......', 7: 'X...x...X.x.x.x.', 13: 'X.......x.......' } },
      { t: 'drum', drum: 'crash', pat: null, over: { 0: CR, 8: CR, 14: CR }, vol: -11 },
      { t: 'bass', inst: 'bassSynth', pat: 'R-------R---5---', lo: 36, vol: -6 },
      { t: 'chord', inst: 'strings', pat: 'x---------------', voice: 62, vol: -10, rev: 0.4 },
      { t: 'chord', inst: 'brass', pat: 'X-----x-x---x---', voice: 58, on: [[8, 16]], vol: -13, rev: 0.3 },
      { t: 'chord', inst: 'choir', pat: 'x---------------', voice: 67, nv: 3, on: [[8, 16]], vol: -15, rev: 0.5 },
      { t: 'mel', inst: 'trumpet', mel: PODIUM_MEL, vol: -5, rev: 0.32 },
      { t: 'arp', inst: 'bell', pat: '0...............', voice: 72, nv: 3, on: [[8, 16]], vol: -10, rev: 0.4 },
    ],
    intense: [
      { t: 'drum', drum: 'snare', pat: 'X..x..x.X..x.xx.', vol: -13, pan: 0.2 },
      { t: 'drum', drum: 'crash', pat: null, over: { 4: CR, 12: CR }, vol: -13, pan: 0.3 },
      { t: 'mel', inst: 'glock', mel: PODIUM_MEL, tr: 12, vol: -17, rev: 0.3, pan: -0.3 },
      { t: 'chord', inst: 'tremStrings', pat: 'x---------------', voice: 74, nv: 3, vol: -18, rev: 0.4 },
    ],
  },

  sumo: {
    id: 'sumo', bpm: 112, bars: 16, shuffle: 0.15, loud: -17,
    chords: 'F | C/E | Dm | Bb | F | C | Bb | C | Dm | Bb | F | C | Dm | Bb | Gm7 | C7',
    rev: { rt: 1.7, damp: 6500 }, dly: { beats: 0.75, fb: 0.28, lp: 3500 },
    tracks: [
      { t: 'drum', drum: 'kick', pat: 'x.....x.x.....x.', vol: -4, opt: { f0: 140, f1: 46, decay: 0.28 } },
      { t: 'drum', drum: 'clap', pat: BACK, vol: -5, rev: 0.2 },
      { t: 'drum', drum: 'snare', pat: BACK, vol: -10, opt: { decay: 0.1 }, over: { 7: '....X.......X.xx', 15: '....X.....x.X.XX' } },
      { t: 'drum', drum: 'hat', pat: H8, vol: -15, pan: 0.25 },
      { t: 'drum', drum: 'woodblock', pat: '..x...x...x..x.x', vol: -15, pan: -0.4, opt: { f: 1100 } },
      { t: 'drum', drum: 'crash', pat: null, over: { 0: CR, 8: CR }, vol: -14 },
      { t: 'bass', inst: 'bassPluck', pat: 'R..RR.5.R..RR.5.', vol: -4 },
      { t: 'arp', inst: 'marimba', pat: '0.1.2.1.0.1.2.1.', voice: 62, nv: 3, vol: -12, pan: 0.2, rev: 0.15 },
      { t: 'chord', inst: 'padBright', pat: 'x---------------', voice: 65, vol: -17, rev: 0.35 },
      { t: 'mel', inst: 'glock', mel: SUMO_MEL, vol: -6, rev: 0.25, dly: 0.15 },
      { t: 'mel', inst: 'marimba', mel: SUMO_MEL, tr: -12, vol: -12, pan: -0.15 },
    ],
    intense: [
      { t: 'drum', drum: 'shaker', pat: S16, vol: -17, pan: 0.35 },
      { t: 'drum', drum: 'kick', pat: K4, vol: -8 },
      { t: 'drum', drum: 'tamb', pat: BACK, vol: -16, pan: -0.35 },
      { t: 'arp', inst: 'celesta', pat: '0121012101210121', voice: 84, nv: 3, vol: -19, pan: -0.3, dly: 0.2 },
      { t: 'drum', drum: 'crash', pat: null, over: { 4: CR, 12: CR }, vol: -15 },
    ],
  },

  bodenlos: {
    id: 'bodenlos', bpm: 132, bars: 16, loud: -17,
    chords: 'A | F#m | D | E | A | F#m | D | E | Bm | E | C#m | F#m | Bm | E | A | E7',
    rev: { rt: 1.5, damp: 6500 }, dly: { beats: 0.75, fb: 0.32, lp: 3800 },
    tracks: [
      { t: 'drum', drum: 'kick', pat: K4, vol: -3, opt: { f0: 160, f1: 50, decay: 0.26 } },
      { t: 'drum', drum: 'clap', pat: BACK, vol: -4, rev: 0.2 },
      { t: 'drum', drum: 'snap', pat: '..x...x...x...x.', vol: -15, pan: 0.3 },
      { t: 'drum', drum: 'hat', pat: OFF8, vol: -15, pan: -0.25 },
      { t: 'drum', drum: 'snare', pat: null, over: { 7: '............xxXX', 15: '........x.x.XrXX' }, vol: -10 },
      { t: 'drum', drum: 'crash', pat: null, over: { 0: CR, 8: CR }, vol: -14 },
      { t: 'bass', inst: 'bassSynth', pat: 'R.8.R.8.R.8.R.8.', vol: -5 },
      { t: 'arp', inst: 'bubble', pat: '0.2.4.2.0.2.4.2.', voice: 72, nv: 3, vol: -12, dly: 0.3, pan: 0.2 },
      { t: 'chord', inst: 'padBright', pat: 'x---------------', voice: 64, vol: -15, rev: 0.35 },
      { t: 'mel', inst: 'leadChip', mel: BODEN_MEL, vol: -4, rev: 0.2, dly: 0.15 },
      { t: 'mel', inst: 'musicbox', mel: BODEN_MEL, tr: 12, on: [[8, 16]], vol: -17, pan: -0.3, rev: 0.2 },
    ],
    intense: [
      { t: 'drum', drum: 'hat', pat: H16, vol: -18, pan: 0.3 },
      { t: 'drum', drum: 'tamb', pat: BACK, vol: -15, pan: -0.35 },
      { t: 'arp', inst: 'pluckSquare', pat: '0123012301230123', voice: 84, nv: 3, vol: -19, pan: -0.25, dly: 0.25 },
      { t: 'drum', drum: 'crash', pat: null, over: { 4: CR, 12: CR }, vol: -15 },
      { t: 'drum', drum: 'kick', pat: null, over: { 3: '............x.x.', 7: '..........x.x.x.', 11: '............x.x.', 15: '..........x.x.x.' }, vol: -6 },
    ],
  },

  farbschlacht: {
    id: 'farbschlacht', bpm: 104, bars: 16, swing: 0.1, loud: -17,
    chords: 'Em7 | A7 | Em7 | A7 | Em7 | A7 | Em7 | A7 | Cmaj7 | Bm7 | Am7 | D7 | Cmaj7 | Bm7 | Am7 | B7',
    rev: { rt: 1.2, damp: 5500, size: 0.8 },
    tracks: [
      { t: 'drum', drum: 'kick', pat: 'x.x...x...x..x..', vol: -4, opt: { f0: 130, f1: 45, decay: 0.26 } },
      { t: 'drum', drum: 'snare', pat: '....X..o.o..X..o', vol: -6, opt: { decay: 0.14 }, rev: 0.12, over: { 7: '....X..o.o..XrXX', 15: '....X..o.o.oXrXX' } },
      { t: 'drum', drum: 'hat', pat: H16, vol: -15, pan: 0.25 },
      { t: 'drum', drum: 'ohat', pat: '..............x.', vol: -16, pan: 0.25 },
      { t: 'drum', drum: 'crash', pat: null, over: { 0: CR, 8: CR }, vol: -15 },
      { t: 'mel', inst: 'bassSlap', mel: FARB_BASS, vol: -4, gate: 0.7 },
      { t: 'chord', inst: 'clav', pat: 'x..x..x...x..x..', voice: 64, nv: 3, gate: 0.4, vol: -12, pan: -0.3 },
      { t: 'chord', inst: 'brassStab', pat: null, voice: 67, gate: 0.6, vol: -10, pan: 0.2, rev: 0.2,
        over: { 3: '..........X..X..', 7: '..........X..X.X', 11: 'X.......X..X....', 15: 'X...X...X.X.X...' } },
      { t: 'chord', inst: 'epiano', pat: 'x.....x...x.....', voice: 64, on: [[8, 16]], vol: -14, pan: 0.3, rev: 0.2 },
      { t: 'mel', inst: 'trumpet', mel: FARB_MEL, vol: -4, rev: 0.2 },
    ],
    intense: [
      { t: 'drum', drum: 'conga', pat: 'x..x..x.x..x.x..', vol: -12, pan: -0.4 },
      { t: 'drum', drum: 'cowbell', pat: 'x...x...x...x...', vol: -20, pan: 0.4 },
      { t: 'drum', drum: 'tamb', pat: '..x...x...x...x.', vol: -16, pan: 0.3 },
      { t: 'chord', inst: 'brassStab', pat: null, voice: 67, gate: 0.6, vol: -12, pan: -0.2, rev: 0.2,
        over: { 1: '..........X..X..', 5: '..........X..X..', 9: 'X.......X..X....', 13: 'X.......X..X....' } },
    ],
  },

  juwelen: {
    id: 'juwelen', bpm: 116, bars: 16, loud: -17,
    chords: 'Dm | Bb | F | C | Dm | Bb | F | C | Gm | Bb | F | C | Gm | Bb | Asus4 | A',
    rev: { rt: 2.0, damp: 7000, size: 1.1 }, dly: { beats: 0.75, fb: 0.35, lp: 4200 },
    tracks: [
      { t: 'drum', drum: 'kick', pat: 'x.....x.x.......', vol: -5, opt: { f0: 130, f1: 46, decay: 0.28 } },
      { t: 'drum', drum: 'rim', pat: BACK, vol: -10, rev: 0.25 },
      { t: 'drum', drum: 'shaker', pat: S16, vol: -17, pan: 0.3 },
      { t: 'drum', drum: 'triangle', pat: null, over: { 0: CR, 4: CR, 8: CR, 12: CR }, vol: -17, pan: -0.3 },
      { t: 'bass', inst: 'bassSynth', pat: 'R--.R.5.R--.R.8.', vol: -6 },
      { t: 'chord', inst: 'pad', pat: 'x---------------', voice: 60, vol: -13, rev: 0.4 },
      { t: 'arp', inst: 'vibes', pat: '0.1.2.1.3.2.1.2.', voice: 67, nv: 3, vol: -13, rev: 0.3, dly: 0.2, pan: -0.2 },
      { t: 'mel', inst: 'celesta', mel: JUWEL_MEL, tr: -12, vol: -5, rev: 0.3, dly: 0.12 },
      { t: 'mel', inst: 'glock', mel: JUWEL_MEL, vol: -18, pan: 0.3, rev: 0.3 },
    ],
    intense: [
      { t: 'drum', drum: 'hat', pat: H16, vol: -18, pan: -0.3 },
      { t: 'drum', drum: 'kick', pat: K4, vol: -8 },
      { t: 'arp', inst: 'musicbox', pat: '0123432101234321', voice: 79, nv: 3, vol: -19, dly: 0.3, pan: 0.35 },
      { t: 'drum', drum: 'crash', pat: null, over: { 0: CR, 8: CR }, vol: -16 },
    ],
  },

  bombe: {
    id: 'bombe', bpm: 148, bars: 16, shuffle: 0.333, loud: -17,
    chords: 'Gm | D7 | Gm | D7 | Cm | Gm | D7 | Gm | Eb | D7 | Gm | Gm/F | Cm | Gm | D7 | D7',
    rev: { rt: 1.3, damp: 5000, size: 0.9 },
    tracks: [
      { t: 'drum', drum: 'kick', pat: K4, vol: -4, opt: { f0: 150, f1: 48, decay: 0.24 } },
      { t: 'drum', drum: 'clap', pat: BACK, vol: -4, rev: 0.2 },
      { t: 'drum', drum: 'hat', pat: H8, vol: -14, pan: 0.25 },
      { t: 'drum', drum: 'snare', pat: null, over: { 7: '....x...x.x.XrXX', 15: 'x.x.x.x.XrXrXXXX' }, vol: -9 },
      { t: 'drum', drum: 'crash', pat: null, over: { 0: CR, 8: CR }, vol: -14 },
      { t: 'bass', inst: 'bassTuba', pat: 'R...5...R...5...', lo: 31, vol: -4, gate: 0.7 },
      { t: 'chord', inst: 'epiano', pat: '..x...x...x...x.', voice: 62, nv: 3, gate: 0.3, vol: -12, pan: -0.25 },
      { t: 'chord', inst: 'brassStab', pat: null, voice: 67, gate: 0.6, vol: -10, pan: 0.2, rev: 0.15,
        over: { 3: '..........X...X.', 7: 'X...X.......X...', 11: '..........X...X.', 15: 'X..X..X.X.X.X...' } },
      { t: 'mel', inst: 'accordion', mel: BOMB_MEL, vol: 1, rev: 0.15 },
      { t: 'mel', inst: 'calliope', mel: BOMB_MEL, tr: -12, on: [[8, 16]], vol: -10, pan: -0.3 },
    ],
    intense: [
      { t: 'drum', drum: 'snare', pat: '..x...x...x...x.', vol: -15, pan: -0.2 },
      { t: 'drum', drum: 'tamb', pat: BACK, vol: -15, pan: 0.35 },
      { t: 'chord', inst: 'tremStrings', pat: 'x---------------', voice: 67, nv: 3, vol: -17, rev: 0.3 },
      { t: 'drum', drum: 'crash', pat: null, over: { 4: CR, 12: CR }, vol: -15 },
    ],
  },

  laser: {
    id: 'laser', bpm: 126, bars: 16, pump: 0.65, loud: -17,
    chords: 'Bm | G | D | A | Bm | G | D | A | Em | G | D | A | Em | G | A | A',
    rev: { rt: 1.8, damp: 6500 }, dly: { beats: 0.75, fb: 0.38, lp: 4000 },
    tracks: [
      { t: 'drum', drum: 'kick', pat: K4, vol: -3, opt: { f0: 170, f1: 45, decay: 0.32 } },
      { t: 'drum', drum: 'clap', pat: BACK, vol: -4, rev: 0.25 },
      { t: 'drum', drum: 'ohat', pat: OFF8, vol: -14, pan: 0.2, opt: { decay: 0.12 } },
      { t: 'drum', drum: 'crash', pat: null, over: { 0: CR, 8: CR }, vol: -14 },
      { t: 'bass', inst: 'bassSynth', pat: 'R.R.R.R.R.R.R.R.', vol: -5, pump: true },
      { t: 'chord', inst: 'padBright', pat: 'x---------------', voice: 64, vol: -12, rev: 0.3, pump: true },
      { t: 'arp', inst: 'pluckSoft', pat: '0120120120120120', voice: 71, nv: 3, vol: -12, dly: 0.35, pump: true, pan: -0.2 },
      { t: 'mel', inst: 'leadSuper', mel: LASER_MEL, vol: -3, rev: 0.2, dly: 0.2 },
    ],
    intense: [
      { t: 'drum', drum: 'hat', pat: H16, vol: -17, pan: -0.25 },
      { t: 'arp', inst: 'pluckSquare', pat: '0.2.1.2.0.2.1.2.', voice: 83, nv: 3, vol: -16, pan: 0.3, dly: 0.25 },
      { t: 'drum', drum: 'crash', pat: null, over: { 4: CR, 12: CR }, vol: -15 },
      { t: 'drum', drum: 'riser', pat: null, over: { 7: CR, 15: CR }, opt: { len: 1.85 }, vol: -14 },
      { t: 'drum', drum: 'snare', pat: null, over: { 15: 'x.x.x.x.xxxxrrrr' }, vol: -12 },
    ],
  },

  turmbau: {
    id: 'turmbau', bpm: 100, bars: 16, shuffle: 0.25, loud: -17,
    chords: 'G | Em | C | D | G | Em | C | D | C | D | Bm | Em | C | D | G | D7',
    rev: { rt: 1.4, damp: 6000, size: 0.9 },
    tracks: [
      { t: 'drum', drum: 'kick', pat: 'x.......x.......', vol: -5, opt: { f0: 120, f1: 45, decay: 0.3 } },
      { t: 'drum', drum: 'snare', pat: BACK, vol: -8, opt: { decay: 0.1, tone: 220 }, rev: 0.15 },
      { t: 'drum', drum: 'clave', pat: 'x..x..x...x.x...', vol: -13, pan: -0.35 },
      { t: 'drum', drum: 'shaker', pat: 'x.x.x.x.x.x.x.x.', vol: -17, pan: 0.3 },
      { t: 'bass', inst: 'bassUpright', pat: 'R...5.R.R...5...', lo: 31, vol: -4 },
      { t: 'chord', inst: 'ukulele', pat: 'd...d.u...u.d.u.', voice: 64, nv: 4, strum: 0.012, vol: -9, pan: 0.15 },
      { t: 'mel', inst: 'whistle', mel: TURM_MEL, vol: -8, rev: 0.25 },
      { t: 'mel', inst: 'glock', mel: TURM_MEL, on: [[8, 16]], vol: -19, pan: -0.3, rev: 0.25 },
    ],
    intense: [
      { t: 'drum', drum: 'bongo', pat: 'x.x..x.xx.x..x.x', vol: -13, pan: -0.4 },
      { t: 'drum', drum: 'tamb', pat: BACK, vol: -16, pan: 0.35 },
      { t: 'arp', inst: 'marimba', pat: '0121012101210121', voice: 72, nv: 3, vol: -16, pan: 0.25 },
      { t: 'drum', drum: 'crash', pat: null, over: { 0: CR, 8: CR }, vol: -16 },
    ],
  },

  schnellzieher: {
    id: 'schnellzieher', bpm: 138, bars: 16, loud: -17,
    chords: 'Am | G | F | E | Am | G | F | E | C | G | Am | E | C | G | F | E',
    rev: { rt: 1.9, damp: 5000, size: 1.1 }, dly: { beats: 0.75, fb: 0.3, lp: 3000 },
    tracks: [
      { t: 'drum', drum: 'kick', pat: 'x.....x.x.......', vol: -5, opt: { f0: 130, f1: 46, decay: 0.3 } },
      { t: 'drum', drum: 'snare', pat: BACK, vol: -8, opt: { decay: 0.12 } },
      { t: 'drum', drum: 'castanet', pat: '....x.xx....x.xx', vol: -11, pan: 0.35 },
      { t: 'bass', inst: 'guitarTwang', pat: 'R.RR5.55R.RR5.55', lo: 40, gate: 0.6, vol: -8, pan: -0.2, rev: 0.2 },
      { t: 'bass', inst: 'bassUpright', pat: 'R.......5.......', lo: 33, vol: -6 },
      { t: 'chord', inst: 'strings', pat: 'x-------x-------', voice: 60, on: [[8, 16]], vol: -14, rev: 0.35 },
      { t: 'arp', inst: 'bell', pat: null, over: { 0: '0...............', 8: '0...............' }, voice: 69, nv: 3, vol: -12, rev: 0.4 },
      { t: 'mel', inst: 'whistle', mel: WEST_MEL, vol: -6, rev: 0.3, dly: 0.12 },
      { t: 'mel', inst: 'trumpet', mel: WEST_MEL, tr: -12, on: [[8, 16]], vol: -5, rev: 0.3 },
    ],
    intense: [
      { t: 'drum', drum: 'tom', pat: 'X.xxX.xxX.xxX.xx', vol: -13, pan: -0.3, opt: { f: 110 } },
      { t: 'chord', inst: 'tremStrings', pat: 'x---------------', voice: 64, nv: 3, vol: -16, rev: 0.3 },
      { t: 'drum', drum: 'timpani', pat: null, opt: { midi: 40 }, vol: -12, over: { 3: 'X.......X.x.X.x.', 7: 'X.......X.x.XxXx', 11: 'X.......X.x.X.x.', 15: 'X...X...X.x.XxXx' } },
      { t: 'drum', drum: 'crash', pat: null, over: { 0: CR, 8: CR }, vol: -15 },
    ],
  },

  kart: {
    id: 'kart', bpm: 156, bars: 16, loud: -16,
    chords: 'E | B | C#m | A | E | B | A | A | C#m | A | E | B | C#m | A | B | B',
    rev: { rt: 1.2, damp: 5500, size: 0.8 }, dly: { beats: 0.75, fb: 0.25, lp: 3500 },
    tracks: [
      { t: 'drum', drum: 'kick', pat: 'x.......x.x.....', vol: -3, opt: { f0: 140, f1: 50, decay: 0.24, drive: 2 } },
      { t: 'drum', drum: 'snare', pat: BACK, vol: -5, opt: { decay: 0.15 }, rev: 0.15, over: { 7: '....X.......XXXX', 15: '....X...X.X.XrXX' } },
      { t: 'drum', drum: 'hat', pat: H8, vol: -14, pan: 0.2 },
      { t: 'drum', drum: 'crash', pat: null, over: { 0: CR, 4: CR, 8: CR, 12: CR }, vol: -12 },
      { t: 'bass', inst: 'bassRock', pat: 'R.R.R.R.R.R.R.R.', lo: 28, vol: -4 },
      { t: 'chord', inst: 'powerChord', power: true, lo: 40, pat: 'X.x.x.X.x.x.X.x.', gate: 0.8, vol: -9 },
      { t: 'mel', inst: 'leadSaw', mel: KART_MEL, vol: -4, rev: 0.15, dly: 0.15 },
    ],
    intense: [
      { t: 'drum', drum: 'ride', pat: H16, vol: -24, pan: -0.25 },
      { t: 'drum', drum: 'kick', pat: 'x.x.x.x.x.x.x.x.', vol: -9 },
      { t: 'drum', drum: 'tamb', pat: BACK, vol: -15, pan: 0.35 },
      { t: 'arp', inst: 'pluckSoft', pat: '0123012301230123', voice: 76, nv: 3, vol: -16, pan: 0.3 },
      { t: 'drum', drum: 'crash', pat: null, over: { 2: CR, 6: CR, 10: CR, 14: CR }, vol: -14 },
    ],
  },

  lava: {
    id: 'lava', bpm: 128, bars: 16, loud: -17,
    chords: 'Cm | Ab | Bb | Cm | Cm | Ab | Bb | G | Ab | Bb | Cm | Cm | Ab | Bb | G | G7',
    rev: { rt: 1.4, damp: 5000, size: 1 },
    tracks: [
      { t: 'drum', drum: 'kick', pat: K4, vol: -4, opt: { f0: 140, f1: 45, decay: 0.28 } },
      { t: 'drum', drum: 'clap', pat: BACK, vol: -6, rev: 0.2 },
      { t: 'drum', drum: 'conga', pat: 'x..x..x.x.xx..x.', vol: -9, pan: -0.35 },
      { t: 'drum', drum: 'bongo', pat: '..x...x...x.x.x.', vol: -12, pan: 0.35 },
      { t: 'drum', drum: 'shaker', pat: S16, vol: -16, pan: 0.2 },
      { t: 'drum', drum: 'timbale', pat: null, vol: -10, pan: 0.2, over: { 3: '..........X.X.XX', 7: '........X.X.XXXX', 11: '..........X.X.XX', 15: 'X.X.X.XXX.XXXXXX' } },
      { t: 'bass', inst: 'bassSynth', pat: 'R..R..R.R..R..R.', lo: 36, vol: -4 },
      { t: 'chord', inst: 'pad', pat: 'x---------------', voice: 55, vol: -14, rev: 0.3 },
      { t: 'chord', inst: 'brassStab', pat: 'X.....X.....X...', voice: 60, on: [[8, 16]], gate: 0.6, vol: -11, pan: -0.2 },
      { t: 'mel', inst: 'trumpet', mel: LAVA_MEL, vol: -6, rev: 0.2 },
      { t: 'mel', inst: 'brass', mel: LAVA_MEL, tr: -12, vol: -11, pan: 0.2 },
    ],
    intense: [
      { t: 'drum', drum: 'taiko', pat: 'X.......X...X...', vol: -9 },
      { t: 'drum', drum: 'cowbell', pat: 'x.x.x.x.x.x.x.x.', vol: -19, pan: 0.4 },
      { t: 'drum', drum: 'conga', pat: '.x.x.x.x.x.x.x.x', vol: -15, pan: -0.4, opt: { f: 250 } },
      { t: 'drum', drum: 'crash', pat: null, over: { 0: CR, 8: CR }, vol: -15 },
    ],
  },
};
