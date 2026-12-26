// Removes emails and phone numbers from text before it goes to Gemini. It can't catch
// everything, which is why the page also asks fans not to share personal details.

const NAME = String.raw`[\p{L}\p{M}\p{N}._%+'-]+`;
const LABEL = String.raw`[\p{L}\p{M}\p{N}-]+`;
const ENDINGS = 'com|in|co|org|net|edu|gov|info|io|me|uk|au|pk|bd|lk';
/** Mail and UPI names that people write without an ending. */
const PROVIDERS = String.raw`gmail|g?oogle ?mail|yahoo|ymail|outlook|hotmail|live|icloud|rediff(?:mail)?|proton(?:mail)?|ok(?:axis|sbi|icici|hdfcbank)|ybl|ibl|axl|paytm|upi|apl`;
const AT = String.raw`\s*(?:@|[([{]\s*at\s*[)\]}])\s*`;
const DOT = String.raw`\s*[([{]?\s*(?:\.|\bdot\b)\s*[)\]}]?\s*`;

const EMAILS = [
  new RegExp(String.raw`${NAME}@${LABEL}(?:\.${LABEL})+`, 'gu'),
  // "name (at) example dot com", "name @ example . com"
  new RegExp(String.raw`${NAME}${AT}${LABEL}(?:${DOT}${LABEL})*?${DOT}(?:${ENDINGS})(?![\p{L}\p{N}])`, 'giu'),
  // "name at example dot com". With a full stop, it could be "look at him. In..."
  new RegExp(String.raw`${NAME}\s+at\s+${LABEL}(?:\s+dot\s+${LABEL})+`, 'giu'),
  // Not every "a@b", because "b@d" is more likely to be a disguised word.
  new RegExp(String.raw`${NAME}\s*@\s*(?:${PROVIDERS})(?![\p{L}\p{N}])`, 'giu'),
];

/** 7 digits or more in any script, with up to 3 spaces or signs between two of them. */
const PHONE = /[+(]*\p{Nd}(?:[\s().,/_+*:|~\p{Pd}]{0,3}\p{Nd}){6,}/gu;

export function redact(text: string): string {
  // Full-width letters become plain ones, and nothing invisible can split a number.
  let clean = text.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '');
  for (const email of EMAILS) clean = clean.replace(email, '[email]');
  return clean.replace(PHONE, '[phone]');
}
