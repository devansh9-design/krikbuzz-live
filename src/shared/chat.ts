// The rules for a chat message's text, used by the server and the page.

export const MAX_CHAT_LENGTH = 300;

/** The text as it is sent and stored. */
export const cleanChatText = (text: string): string => text.trim();

/** Counts an emoji's code points, as PostgreSQL does, not UTF-16 units like `length`. */
export const chatLength = (text: string): number => [...cleanChatText(text)].length;

/** Characters that draw nothing, so a message of only these would look empty. */
const ONLY_INVISIBLE = /^[\s\p{Default_Ignorable_Code_Point}]*$/u;

export const isBlank = (text: string): boolean => ONLY_INVISIBLE.test(text);

export const isSendable = (text: string): boolean =>
  !isBlank(text) && chatLength(text) <= MAX_CHAT_LENGTH;
