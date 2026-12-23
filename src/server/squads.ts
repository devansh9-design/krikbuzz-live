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
