// Invented teams and players. Each squad is listed in batting order.

export interface Player {
  name: string;
  bowls: boolean;
}

export interface Squad {
  team: string;
  wicketKeeper: string;
  players: Player[];
}

const bat = (name: string): Player => ({ name, bowls: false });
const bowl = (name: string): Player => ({ name, bowls: true });

export const HARBOUR_KITES: Squad = {
  team: 'Harbour Kites',
  wicketKeeper: 'Ishaan Quillmere',
  players: [
    bat('Rovan Teakwell'),
    bat('Ishaan Quillmere'),
    bat('Tobin Marrowby'),
    bat('Devrik Sandhollow'),
    bat('Kelan Oduvar'),
    bowl('Jasper Nettlecombe'),
    bowl('Varun Eastmarch'),
    bowl('Milo Thistlewick'),
    bowl('Zubin Farrowdale'),
    bowl('Corin Blackwater'),
    bowl('Hari Pellworth'),
  ],
};

export const GRANITE_FOXES: Squad = {
  team: 'Granite Foxes',
  wicketKeeper: 'Omri Fennimore',
  players: [
    bat('Lucan Brightmoor'),
    bat('Nikhil Stormcroft'),
    bat('Omri Fennimore'),
    bat('Dashiel Ravenhurst'),
    bat('Arjo Winterbeck'),
    bowl('Pravin Oakenshaw'),
    bowl('Silas Cragwell'),
    bowl('Tarek Hollowbrook'),
    bowl('Enzo Kestrelby'),
    bowl('Yuvan Copperfold'),
    bowl('Bram Lindenroy'),
  ],
};

export const COPPER_HERONS: Squad = {
  team: 'Copper Herons',
  wicketKeeper: 'Rehaan Mossgrove',
  players: [
    bat('Callum Tidewater'),
    bat('Aarav Hazelden'),
    bat('Rehaan Mossgrove'),
    bat('Fintan Umberley'),
    bat('Nerav Stonebridge'),
    bowl('Otis Larkmeadow'),
    bowl('Samar Vinterholt'),
    bowl('Desmond Quarrington'),
    bowl('Ilan Reedmarsh'),
    bowl('Kabir Ashbourne-Vale'),
    bowl('Wren Dunmallow'),
  ],
};

export const MIDNIGHT_BADGERS: Squad = {
  team: 'Midnight Badgers',
  wicketKeeper: 'Leander Frostwick',
  players: [
    bat('Advik Pinehurst'),
    bat('Magnus Thornbury'),
    bat('Sorrel Whitcastle'),
    bat('Leander Frostwick'),
    bat('Rishan Bellweather'),
    bowl('Gideon Marlpit'),
    bowl('Tavish Orchardson'),
    bowl('Naveen Gorsefield'),
    bowl('Barnaby Slatewell'),
    bowl('Eshan Willowmere'),
    bowl('Pascal Ironbridge'),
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
