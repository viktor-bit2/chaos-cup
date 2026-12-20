// Global game configuration and content lists.
export const GAME_TITLE = 'Chaos Cup';
export const VERSION = '1.0.0';
export const MAX_PLAYERS = 4;

export const COLORS = [
  { id: 'red', name: 'Rot', hex: '#ff4757', belly: '#ffd6cf', dark: '#b8202f' },
  { id: 'blue', name: 'Blau', hex: '#3d7eff', belly: '#d8e6ff', dark: '#1e4fc2' },
  { id: 'green', name: 'Grün', hex: '#2fcf6f', belly: '#d9f8e4', dark: '#14924a' },
  { id: 'yellow', name: 'Gelb', hex: '#ffc83a', belly: '#fff5d6', dark: '#c98f00' },
  { id: 'purple', name: 'Lila', hex: '#9d5cff', belly: '#ebdeff', dark: '#6a2fd0' },
  { id: 'orange', name: 'Orange', hex: '#ff8a3d', belly: '#ffe4cf', dark: '#c95412' },
  { id: 'pink', name: 'Pink', hex: '#ff6fb8', belly: '#ffe2f0', dark: '#cf3584' },
  { id: 'cyan', name: 'Türkis', hex: '#1fd3c3', belly: '#d4faf6', dark: '#0f9488' },
];

export const HATS = [
  { id: 'none', name: 'Ohne' },
  { id: 'crown', name: 'Krone' },
  { id: 'party', name: 'Partyhut' },
  { id: 'tophat', name: 'Zylinder' },
  { id: 'cap', name: 'Basecap' },
  { id: 'viking', name: 'Wikinger' },
  { id: 'headphones', name: 'Kopfhörer' },
  { id: 'flower', name: 'Blume' },
  { id: 'wizard', name: 'Zauberhut' },
  { id: 'propeller', name: 'Propeller' },
  { id: 'halo', name: 'Heiligenschein' },
  { id: 'bunny', name: 'Hasenohren' },
  { id: 'cowboy', name: 'Cowboyhut' },
  { id: 'chef', name: 'Kochmütze' },
  { id: 'beanie', name: 'Bommelmütze' },
];

export const FACES = [
  { id: 'happy', name: 'Fröhlich' },
  { id: 'cool', name: 'Lässig' },
  { id: 'cheeky', name: 'Frech' },
  { id: 'sleepy', name: 'Verschlafen' },
];

export const BOT_NAMES = ['Brummi', 'Flitzi', 'Knolle', 'Wuschel', 'Pixel', 'Zappel', 'Mampf', 'Bobbel', 'Krümel', 'Fussel', 'Schnuffi', 'Turbo'];

export const BOT_LEVELS = [
  { id: 'easy', name: 'Leicht', skill: 0.25 },
  { id: 'medium', name: 'Mittel', skill: 0.55 },
  { id: 'hard', name: 'Schwer', skill: 0.85 },
];

// Points per placement (index = place-1)
export const PLACE_POINTS = [3, 2, 1, 0];

export const ROUND_OPTIONS = [3, 5, 7, 10];

// Minigame registry: metadata here, code is lazy-loaded from ./minigames/<id>.js
export const MINIGAMES = [
  { id: 'sumo', title: 'Sumo-Scholle', short: 'Rempelt euch von der schmelzenden Eisscholle!', color: '#55c7ff', icon: 'ice' },
  { id: 'bodenlos', title: 'Bodenlos', short: 'Die Fliesen zerbröseln unter euren Füßen.', color: '#b66bff', icon: 'hex' },
  { id: 'farbschlacht', title: 'Farbschlacht', short: 'Färbt die Arena in eurer Farbe!', color: '#ff5fa2', icon: 'paint' },
  { id: 'juwelen', title: 'Juwelenjagd', short: 'Sammelt Kristalle, weicht Bomben aus!', color: '#3ee6c4', icon: 'gem' },
  { id: 'bombe', title: 'Heiße Bombe', short: 'Wer die Bombe beim Knall hat, fliegt raus.', color: '#ff7a2f', icon: 'bomb' },
  { id: 'laser', title: 'Laser-Karussell', short: 'Springt über und duckt euch unter den Lasern!', color: '#ff3df0', icon: 'laser' },
  { id: 'turmbau', title: 'Turmbau', short: 'Stapelt den höchsten Turm!', color: '#ffc83a', icon: 'tower' },
  { id: 'schnellzieher', title: 'Schnellzieher', short: 'Wer nach dem Signal zuerst drückt, gewinnt.', color: '#e8a04a', icon: 'draw' },
  { id: 'kart', title: 'Turbo-Kart', short: 'Mini-Rennen über drei Runden!', color: '#4cd964', icon: 'kart' },
  { id: 'lava', title: 'Lava steigt', short: 'Springt nach oben, bevor euch die Lava erwischt!', color: '#ff4b1f', icon: 'lava' },
];

// Minigames included in this build. ?games=a,b limits the selection (testing), ?games=all forces every game.
export const READY_GAMES = ['sumo', 'bodenlos', 'farbschlacht', 'juwelen', 'bombe', 'laser', 'turmbau', 'schnellzieher', 'kart', 'lava'];

export const SIM_HZ = 60;
export const NET_HZ = 30;
