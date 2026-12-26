// Invented teams and players. Each squad is listed in batting order. Names, their order and who
// bowls must not change while a match is on: it is rebuilt from its stored balls with these squads.

import type { BattingType, BowlingType } from './probabilities.js';

export interface Player {
  name: string;
  bats: BattingType;
  /** Null for a player who doesn't bowl. */
  bowls: BowlingType | null;
}

export interface Squad {
  team: string;
  wicketKeeper: string;
  players: Player[];
}

const bat = (name: string, bats: BattingType): Player => ({ name, bats, bowls: null });
const bowl = (name: string, bowls: BowlingType, bats: BattingType = 'lower_order'): Player => ({ name, bats, bowls });

export const HARBOUR_KITES: Squad = {
  team: 'Harbour Kites',
  wicketKeeper: 'Ishaan Quillmere',
  players: [
    bat('Rovan Teakwell', 'opener'),
    bat('Ishaan Quillmere', 'opener'),
    bat('Tobin Marrowby', 'anchor'),
    bat('Devrik Sandhollow', 'anchor'),
    bat('Kelan Oduvar', 'finisher'),
    bowl('Jasper Nettlecombe', 'spin', 'finisher'),
    bowl('Varun Eastmarch', 'middle_overs', 'finisher'),
    bowl('Milo Thistlewick', 'spin'),
    bowl('Zubin Farrowdale', 'death_overs'),
    bowl('Corin Blackwater', 'new_ball'),
    bowl('Hari Pellworth', 'new_ball'),
  ],
};

export const GRANITE_FOXES: Squad = {
  team: 'Granite Foxes',
  wicketKeeper: 'Omri Fennimore',
  players: [
    bat('Lucan Brightmoor', 'opener'),
    bat('Nikhil Stormcroft', 'opener'),
    bat('Omri Fennimore', 'anchor'),
    bat('Dashiel Ravenhurst', 'anchor'),
    bat('Arjo Winterbeck', 'finisher'),
    bowl('Pravin Oakenshaw', 'spin', 'finisher'),
    bowl('Silas Cragwell', 'middle_overs', 'finisher'),
    bowl('Tarek Hollowbrook', 'spin'),
    bowl('Enzo Kestrelby', 'death_overs'),
    bowl('Yuvan Copperfold', 'new_ball'),
    bowl('Bram Lindenroy', 'new_ball'),
  ],
};

export const COPPER_HERONS: Squad = {
  team: 'Copper Herons',
  wicketKeeper: 'Rehaan Mossgrove',
  players: [
    bat('Callum Tidewater', 'opener'),
    bat('Aarav Hazelden', 'opener'),
    bat('Rehaan Mossgrove', 'anchor'),
    bat('Fintan Umberley', 'anchor'),
    bat('Nerav Stonebridge', 'finisher'),
    bowl('Otis Larkmeadow', 'spin', 'finisher'),
    bowl('Samar Vinterholt', 'middle_overs', 'finisher'),
    bowl('Desmond Quarrington', 'spin'),
    bowl('Ilan Reedmarsh', 'death_overs'),
    bowl('Kabir Ashbourne-Vale', 'new_ball'),
    bowl('Wren Dunmallow', 'new_ball'),
  ],
};

export const MIDNIGHT_BADGERS: Squad = {
  team: 'Midnight Badgers',
  wicketKeeper: 'Leander Frostwick',
  players: [
    bat('Advik Pinehurst', 'opener'),
    bat('Magnus Thornbury', 'opener'),
    bat('Sorrel Whitcastle', 'anchor'),
    bat('Leander Frostwick', 'anchor'),
    bat('Rishan Bellweather', 'finisher'),
    bowl('Gideon Marlpit', 'spin', 'finisher'),
    bowl('Tavish Orchardson', 'middle_overs', 'finisher'),
    bowl('Naveen Gorsefield', 'spin'),
    bowl('Barnaby Slatewell', 'death_overs'),
    bowl('Eshan Willowmere', 'new_ball'),
    bowl('Pascal Ironbridge', 'new_ball'),
  ],
};

export const SQUADS: readonly Squad[] = [
  HARBOUR_KITES,
  GRANITE_FOXES,
  COPPER_HERONS,
  MIDNIGHT_BADGERS,
];

export const VENUES: readonly string[] = [
  'Saltmarsh Oval',
  'Quarry Lane Ground',
  'Heronsgate Park',
  'Lantern Hill Stadium',
];

export function squadOf(team: string): Squad {
  const squad = SQUADS.find((candidate) => candidate.team === team);
  if (!squad) throw new Error(`There is no squad called ${team}`);
  return squad;
}
