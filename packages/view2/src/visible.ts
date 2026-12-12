// Text a run or an agent wrote, as the page shows it. A character that shows as nothing or moves
// the text around, such as a right-to-left override, could reorder or hide the words the person
// reads before they answer, so each one shows as its code instead.

/** Every character that shows as nothing or moves the text around, and the line separators. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]/gu;

const code = (char: string) => `\\u{${char.codePointAt(0)!.toString(16)}}`;

/** The text with each hidden character as its code, such as \u{202e}. */
export const visible = (text: string): string => text.replace(HIDDEN, code);

/** The same, but line breaks and tabs stay, for text that shows on several lines. */
export const visibleLines = (text: string): string => text.replace(HIDDEN, (char) => (char === "\n" || char === "\t" ? char : code(char)));
