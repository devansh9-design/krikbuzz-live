// The local rules for chat: abuse in English, Hindi and Hinglish. They decide first, and alone
// when Gemini can't. This file necessarily contains offensive words.
//
// Whole words are compared, so "Scunthorpe" and "class" are fine. Words with an ordinary meaning
// in cricket or daily talk are left to Gemini: "chhakka" (a six), "catch chod diya" (dropped it),
// "kutta" (a dog), "chink" (in his armour), "all-rounder cum keeper", names such as Dick.
//
// How to write an entry: a letter also matches its repeats and the symbols used for it. A capital
// letter doesn't match repeats. ( ) | ? work as in a regular expression.

/** Never part of an ordinary word, so these also count inside a longer one, or split in two. */
const ANYWHERE = [
  'fuck', 'phuck',
  'm(a|u)?dh?(a|e)?rch(o|u)?d',
  '(bh(e|a|ai)h?(e|a)?n|b(e|a|ai)h(e|a)?n|bhn)cho?d',
  'bhos(a|ri)?d(i|a|e|k)',
  'मादरचोद', 'म(ा)?दरचोद', '(बहन|बहिन|बेहन|बहेन|भेन|भैन|बेन)चोद', 'भोस(ड|र)',
];

const WORDS = [
  // English
  'f(uk|uq|cuk|ck|kn?g|uc)(er|ing|in|ed|s|u)?', 'phuk(er|ing|ed)?', '(bull|horse|dip)?shit(s|ty|head|hole|ter)?',
  'b(i|e)(a)?tch(es|y|ing)?', 'biatch', 'bastard(s)?', 'cunt(s)?', '(ass|arse)(hole)(s)?',
  '(dumb|jack|smart)ass(es)?', 'dick(head)(s)?', 'cocksuck(er|ers|ing)', 'pus?s(y|ies)',
  'slut(s|ty)?', 'whore(s)?', 'wank(er|ers|ing)', 'twat(s)?', 'nigg(er|a|ers|as|uh)', 'fag?got(s)?',
  'retard(s|ed)?', 'boobs', 'boobies', 'tits', 'porn(o|hub)?', 'blowjob(s)?', 'handjob(s)?', 'dildo(s)?', 'kys',
  // Hinglish
  'chuTiy(a|e|ap(a|e)?)', 'chuTia', 'chootiy(a|e)', 'chut', 'choot', 'gand', 'g(a|aa)nd(u|oo|wa|mara)',
  'lund(s)?', 'l(a|aa)(v|w)d(a|e)', 'lauda', 'loda', 'lodu', 'lodo', 'r(a|aa)nd(i|ee|wa)', 'randib(a|aa)z',
  'haram(i|ee)', 'haram(z|j)(a|aa)d(a|e|i|ey)', 'haramkh?or', 'kam(i|ee)n(a|e|ey)', 'bh(a|aa)dw(a|e)', 'bhadve',
  'jh(a|aa)(n)?tu', 'jhaa(n)?t', 'chudai', 'chudw(a|aa)', 'chodu', 'b(e|a|ai)nchod', 'bosdi?k(e|i)?', 'bsdk', 'bkl', 'mkc', 'mkb',
  // Hindi
  'च(ू|ु)त', 'च(ू|ु)त(ि|ी)य(ा|े|ों|ापा)', 'गांड', 'गांडू', 'गंडू', 'लंड', 'ल(ौ|ो|व)ड(ा|े|ू)', 'रंडी', 'रंडव(ा|े)',
  'हराम(ी|जाद(ा|े|ी)|खोर)', 'कम(ी|ि)न(ा|े|ी|ों)', 'कुतिय(ा|े)', 'भडव(ा|े)', 'भडुआ', 'झां?ट(ू)?', 'चुदाई', 'चोदू',
];

/** Of whole words, one space apart. */
const PHRASES = [
  '(kill|hang) (yourself|urself|yourselves)',
  '(i|we) (will |ll |am going to |are going to |m going to |m gonna |gonna |wanna |want to )(kill|murder|stab|rape) (you|u|ur|your|him|her)',
  '(ill|im gonna|im going to) (kill|murder|stab|rape) (you|u|ur|your|him|her)',
  'rape (you|u|her|him|your|ur)', 'hope (you|u|he|she|they) (die|dies)',
  '(jaan|jan) se ma(a)?r (dunga|doonga|denge|dungi)', 'जान से मार (दूंगा|देंगे|दूंगी)', 'send (me )?(your |ur )?nudes',
];

/** Symbols used for a letter. An asterisk hides any of them. */
const LOOKALIKES: Record<string, string> = {
  a: '@4', b: '8', c: '(¢<', e: '3€', g: '9', h: '#', i: '1!|', l: '1!|', o: '0', s: '$5', t: '7+', u: 'v', z: '2',
};
const inClass = (symbols: string) => symbols.replace(/[\\\]^-]/g, '\\$&');

const compile = (entry: string): string =>
  entry.replace(/[a-zT\p{Script=Devanagari}]/gu, (letter) => {
    if (letter !== letter.toLowerCase()) return `[${letter.toLowerCase()}${inClass(LOOKALIKES[letter.toLowerCase()] ?? '')}*]`;
    return `(?:[${letter}${inClass(LOOKALIKES[letter] ?? '')}*]+)`;
  });
const anyOf = (entries: string[]): string => `(?:${entries.map(compile).join('|')})`;

const CONTAINS = new RegExp(anyOf(ANYWHERE), 'u');
const IS_STRONG = new RegExp(`^${anyOf(ANYWHERE)}(?:er|ers|ing|ed|s|ke|ki)?$`, 'u');
const IS_WORD = new RegExp(`^${anyOf(WORDS)}$`, 'u');
const HAS_PHRASE = new RegExp(`(?:^| )${anyOf(PHRASES)}(?: |$)`, 'u');

/** Letters of other alphabets that look like Latin ones. */
const TWINS: Record<string, string> = Object.fromEntries(
  [...'аaвbсcеeгrнhіiјjкkмmоoрpѕsтtуyхxԁdαaεeιiκkνvοoρpτtυuχxıiøo'.matchAll(/(.)(.)/gu)].map(([, from, to]) => [from, to]),
);

function plain(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    .replace(/['’‘`]/g, '')
    // Accents go from Latin letters only: in Hindi, marks are vowels.
    .normalize('NFD')
    .replace(/(?<=[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]\p{M}*)\p{M}/gu, '')
    .replace(/[\p{Script=Cyrillic}\p{Script=Greek}ıø]/gu, (letter) => TWINS[letter] ?? letter)
    // The dot under a letter is often left out, and a nasal is written in several ways.
    .replace(/\u093c/g, '')
    .replace(/\u0901|[णन]\u094d(?=ड)/g, '\u0902');
}

const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

/** Otherwise a row of numbers or asterisks could "spell" a word. */
const isMostlyLetters = (word: string): boolean =>
  count(word, /[\p{L}\p{M}@$]/gu) * 2 >= [...word].length;

const isBadWord = (word: string): boolean =>
  isMostlyLetters(word) && (IS_WORD.test(word) || CONTAINS.test(word));

const SYMBOLS = '@$!|*+#(<¢€';
/** Anything that is neither a letter, a digit nor a symbol used for one. */
const SEPARATORS = new RegExp(String.raw`[^\p{L}\p{M}\p{N}${inClass(SYMBOLS)}]+`, 'u');
const SEPARATORS_ALL = new RegExp(SEPARATORS, 'gu');
const EDGES = /^[!|*+#(<]+|[!|*+#(<]+$/g;
const MAX_PIECES = 14;

export function isAbusive(text: string): boolean {
  const chunks = plain(text).split(/\s+/u).filter(Boolean);

  /** The message's words in order, without the signs around them. */
  const words: string[] = [];
  for (const chunk of chunks) {
    const pieces = chunk.split(SEPARATORS).filter(Boolean);
    const trimmed = pieces.map((piece) => piece.replace(EDGES, '')).filter(Boolean);
    words.push(...trimmed);
    // "a$$hole", "wow!word", and "wo.rd"
    const candidates = [...pieces, ...trimmed, ...chunk.split(/[^\p{L}\p{M}]+/u), chunk.replace(SEPARATORS_ALL, '')];
    if (candidates.some((word) => word && isBadWord(word))) return true;
  }
  if (HAS_PHRASE.test(words.join(' '))) return true;

  // "w o r d", "w or d", and strong words in two or three parts.
  const isSingle = words.map((word) => count(word, /\p{L}/gu) <= 1 || /^(.)\1+$/u.test(word));
  for (let from = 0; from < words.length; from++) {
    let joined = words[from]!;
    let singles = Number(isSingle[from]);
    for (let to = from + 1; to < Math.min(words.length, from + MAX_PIECES); to++) {
      joined += words[to]!;
      singles += Number(isSingle[to]);
      const pieces = to - from + 1;
      if (pieces <= 3 && isMostlyLetters(joined) && IS_STRONG.test(joined)) return true;
      if (pieces >= 3 && singles * 2 >= pieces && words[to]!.length <= 2 && isBadWord(joined)) return true;
    }
  }
  return false;
}
