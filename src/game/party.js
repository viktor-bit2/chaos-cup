// Party (tournament) bookkeeping: rounds, game order, points and standings.
import { PLACE_POINTS, MINIGAMES } from '../config.js';
import { rng } from '../engine/util.js';

export class Party {
  // players: [{ idx, name, color, hat, face, bot, skill, device, local, peer }]
  // mode: 'cup' (fixed number of random rounds) | 'free' (players pick each game)
  constructor({ players, mode = 'cup', rounds = 5, games = MINIGAMES.map((g) => g.id), seed = (Math.random() * 2 ** 31) | 0 }) {
    this.players = players;
    this.mode = mode;
    this.rounds = rounds;
    this.games = games.length ? games.slice() : MINIGAMES.map((g) => g.id);
    this.rand = rng(seed);
    this.round = 0;                     // number of finished rounds
    this.points = players.map(() => 0);
    this.wins = players.map(() => 0);
    this.history = [];                  // { id, places, gains }
    this.bag = [];
    this.lastGame = null;
  }

  get over() { return this.mode === 'cup' && this.round >= this.rounds; }
  get n() { return this.players.length; }

  // Random next game without repeats until every selected game was played once.
  nextGame() {
    if (!this.bag.length) {
      this.bag = this.rand.shuffle(this.games.slice());
      if (this.bag.length > 1 && this.bag[0] === this.lastGame) this.bag.push(this.bag.shift());
    }
    const id = this.bag.shift();
    this.lastGame = id;
    return id;
  }

  // Places (1-based, may tie) -> points gained.
  apply(id, places) {
    const gains = places.map((pl) => PLACE_POINTS[pl - 1] ?? 0);
    gains.forEach((g, i) => { this.points[i] += g; if (places[i] === 1) this.wins[i]++; });
    this.history.push({ id, places: places.slice(), gains });
    this.round++;
    return gains;
  }

  // Current ranking: [{ i, points, wins, rank }] sorted best first (ties share the rank).
  standings() {
    const order = this.players.map((p, i) => i).sort((a, b) => this.points[b] - this.points[a] || this.wins[b] - this.wins[a] || a - b);
    let rank = 1;
    return order.map((i, k) => {
      if (k > 0) { const j = order[k - 1]; if (this.points[i] !== this.points[j] || this.wins[i] !== this.wins[j]) rank = k + 1; }
      return { i, points: this.points[i], wins: this.wins[i], rank };
    });
  }

  played(id) { return this.history.filter((h) => h.id === id).length; }

  toJSON() { return { mode: this.mode, rounds: this.rounds, round: this.round, points: this.points, wins: this.wins, games: this.games, hist: this.history.map((h) => h.id) }; }
}
