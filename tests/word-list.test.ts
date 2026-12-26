// This file necessarily contains offensive words.

import { expect, it } from 'vitest';
import { isAbusive } from '../src/server/word-list.js';

const ABUSE = [
  // Plain
  'fuck you', 'you are a motherfucker', 'what an asshole', 'Bitch please', 'bastards', 'he is a cunt',
  'madarchod', 'teri behenchod team', 'bhosdike', 'chutiya umpire', 'gaandu', 'randi', 'harami saala', 'haramzade', 'lodu', 'BKL',
  'मादरचोद', 'तू चूतिया है', 'भोसड़ी के', 'गांडू', 'रण्डी', 'हरामी', 'भेनचोद', 'लौड़ा',
  // Capitals and repeated letters
  'FUCK', 'FuCkInG hell', 'fuuuuuck', 'shiiiit', 'biiitch', 'MADARCHOOOOD', 'chutiyaaaa', 'चूूूतिया',
  // Symbols and numbers for letters
  'f*ck', 'f**k off', 'fvck', 'sh1t', '$h!t', 'b!tch', '@sshole', 'a$$hole', 'm@darch0d', 'chut!ya', 'g@ndu', 'r4ndi', 'b1tch3s', 'fu(k',
  // Separated letters
  'f u c k', 'f.u.c.k you', 'f-u-c-k', 'F  U  C  K', 'f_u_c_k', 'fu ck you', 'f uck', 'you b i t c h', 'c h u t i y a', 'm a d a r c h o d',
  'madar chod', 'bhen chod', 'mother fucker', 'mother-fucker', 'ch.uti.ya', 'चू ति या', 'मादर चोद', 'ff uu cc kk',
  // Invisible characters, accents and other alphabets
  'f\u200buck', 'fu\u00adck', 'c\u200dh\u2060utiya', 'चू\u200cतिया', 'fück', 'ｆｕｃｋ', '𝐟𝐮𝐜𝐤', 'fuсk', 'shіt',
  // Joined to other words or signs
  'youfuckingidiot', 'shit!!!', '"bitch"', 'wow!shit', '#madarchod', 'chutiya,',
  // Threats
  'go kill yourself', 'I will kill you', 'jaan se maar dunga', 'kys',
];

const FINE = [
  // Cricket
  'silly point', 'fine leg', 'out for a duck', 'maiden over', 'kill the chase', 'golden duck!', 'short leg and silly mid off',
  'bowled him with a googly', 'what a shot, sixer!', 'chhakka!', 'chakka maara', 'chauka', 'catch chod diya', 'chhod do bhai', 'cover drive',
  'Kohli 50* (32)', '4 5 5 6 4', 'needs 45 off 5', '4,5,5', 'that\'s hit for six', 'it s hit hard', 'he was on the bench ODI and T20',
  'bench od', 'a chink in his armour', 'keeper cum batter', 'death overs', 'body line', 'dead ball', 'balls', 'hit wicket', 'he will murder this bowling',
  'cut shot', 'leg cutter', 'niggle in his hamstring', 'he will kill it in the death overs', 'googly', 'dot ball', 'full toss', 'no ball!!', 'strike rate 145.55',
  // Words that contain a bad one
  'class act', 'pass the ball', 'grass on the pitch', 'assist', 'assassin', 'bass', 'embarrassing', 'Scunthorpe', 'cocktail', 'cockpit',
  'peacock', 'Dickwella', 'Dickson', 'Hancock', 'Sussex v Essex', 'therapist', 'grape', 'shiitake', 'analysis', 'title', 'Titans',
  'chutney', 'chuttiyan', 'aaj chutti hai', 'chutti ya match', 'Gandhi', 'gandharva', 'Randeep', 'random', 'rand', 'brand', 'haram', 'Hariharan',
  'land', 'landed', 'London', 'jantu', 'bhookh', 'kamini', 'kaminey se kam', 'sit', 'as so on', 'is it so', 'batch', 'botch', 'butcher', 'pitch',
  // Criticism and Hindi
  'worst over ever, drop him', 'bakwas batting', 'pathetic fielding', 'kya bakwas khel rahe ho', 'bekar team',
  'क्या शॉट है', 'छक्का', 'चौका', 'कैच छोड़ दिया', 'गेंदबाज़ी', 'गाड़ी', 'लड़का', 'लोड मत लो', 'छुट्टी', 'चटनी', 'कमी', 'झट से', 'रन दो', 'गोल्डन डक',
  '🏏🔥🔥', '👏👏👏', '!!!', '****', '12345', '...', '@everyone', '$$$', '+1', 'https://example.com/a-b_c',
];

// "kaminey" is on the list, so it is only in the abuse examples.
const CLEAN = FINE.filter((text) => text !== 'kaminey se kam');

it('has at least 60 examples', () => {
  expect(ABUSE.length + CLEAN.length).toBeGreaterThanOrEqual(60);
  expect(isAbusive('kaminey')).toBe(true);
});
it.each(ABUSE)('blocks %j', (text) => expect(isAbusive(text)).toBe(true));
it.each(CLEAN)('allows %j', (text) => expect(isAbusive(text)).toBe(false));

it('stays fast for the worst 300 characters', () => {
  for (const unit of ['a', 's', 'f ', 'fu', '*', '$', 'f*', 'chu ', 'i1!|', 'मा', 'a$s ', 'x@', 'ma', '1l']) {
    const text = unit.repeat(300).slice(0, 300);
    const started = performance.now();
    isAbusive(text);
    expect(performance.now() - started, unit).toBeLessThan(60);
  }
});
