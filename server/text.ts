const WORDS = ['fuck', 'shit', 'cunt', 'bitch', 'nigger', 'nigga', 'faggot', 'retard', 'whore', 'slut', 'kike', 'chink', 'paki'];
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };
/** First line of chat safety: strips control characters, slurs, links and contact details. Reports and moderators handle the rest. */
export function cleanText(s: string): string {
  let t = s.normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
  t = t.replace(/\b(?:https?:\/\/|www\.)\S+/gi, '[link removed]').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[contact removed]').replace(/\+?\d[\d\s().-]{7,}\d/g, '[contact removed]');
  return t.replace(/[\p{L}\p{N}@$!]+/gu, (w) => { const n = w.toLowerCase().replace(/[013457@$!]/g, (c) => LEET[c]); return WORDS.some((b) => n.includes(b)) ? '*'.repeat(w.length) : w; });
}
/** Display names allow letters, numbers, spaces and a little punctuation, and nothing the filter would change. */
export function validName(s: string): boolean { return /^[\p{L}\p{N}][\p{L}\p{N} _'-]{1,18}[\p{L}\p{N}]$/u.test(s) && cleanText(s) === s && !/admin|moderator|virtualverse|official/i.test(s); }
