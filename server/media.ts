import { AppError, bad } from './errors.ts';

/** Checks uploaded files and removes what they say about the person: camera, time and, above all, where they were. Nothing here decodes pictures. */
const broken = () => bad('BAD_FILE', 'That file cannot be read. Please try another one.');
/** Keeps only what is needed to draw a JPEG: no EXIF, GPS, comments, previews or anything after its end. */
export function cleanJpeg(b: Buffer, max = 2048): { data: Buffer; w: number; h: number } {
  if (b.length < 20 || b[0] !== 0xff || b[1] !== 0xd8) throw broken(); const out = [b.subarray(0, 2)]; let i = 2, w = 0, h = 0;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const m = b[i + 1]; if (m === 0xff) { i++; continue; } const n = 2 + b.readUInt16BE(i + 2); if (n < 4 || i + n > b.length) throw broken();
    if (m >= 0xc0 && m <= 0xc2) { if (n < 11) throw broken(); h = b.readUInt16BE(i + 5); w = b.readUInt16BE(i + 7); }
    if (m === 0xda) { // the picture itself runs to the first end marker; 0xff inside it is always followed by 0 or a restart marker
      let e = i; for (;;) { e = b.indexOf(0xff, e + 1); if (e < 0 || e + 1 >= b.length) throw broken(); if (b[e + 1] === 0xd9) break; if (b[e + 1] >= 0xe0 && b[e + 1] <= 0xfe) throw broken(); }
      if (w < 16 || h < 16 || w > max || h > max) throw bad('BAD_SIZE', 'That picture is too large or too small.'); out.push(b.subarray(i, e + 2)); return { data: Buffer.concat(out), w, h };
    }
    if (!(m > 0xe0 && m <= 0xef) && m !== 0xfe) out.push(b.subarray(i, i + n)); i += n;
  }
  throw broken();
}
const PARENTS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf', 'mvex']), PRIVATE = new Set(['udta', 'meta', 'uuid']);
/** Blanks the description boxes of an MP4 or MOV in place, so the video data does not move. */
function cleanMp4(b: Buffer): number {
  let seconds = 0, video = false, depth = 0;
  const walk = (from: number, to: number) => {
    if (++depth > 12) throw broken();
    for (let i = from; i < to;) {
      if (i + 8 > to) { if (from === 0 || to - i >= 8) throw broken(); break; } let n = b.readUInt32BE(i), head = 8; const type = b.toString('latin1', i + 4, i + 8);
      if (n === 1) { if (i + 16 > to) throw broken(); n = Number(b.readBigUInt64BE(i + 8)); head = 16; } else if (n === 0) n = to - i; if (n < head || i + n > to) throw broken(); const at = i + head, end = i + n;
      if (PRIVATE.has(type)) { b.write('free', i + 4, 'latin1'); b.fill(0, at, end); }
      else if (type === 'mvhd' && end - at >= 32) { const long = b[at] === 1, scale = b.readUInt32BE(at + (long ? 20 : 12)), d = long ? Number(b.readBigUInt64BE(at + 24)) : b.readUInt32BE(at + 16); seconds = scale ? d / scale : 0; b.fill(0, at + 4, at + (long ? 20 : 12)); }
      else if ((type === 'tkhd' || type === 'mdhd') && end - at >= 20) b.fill(0, at + 4, at + (b[at] === 1 ? 20 : 12)); // dates
      else if (type === 'stsd' && end - at >= 16) { const c = b.toString('latin1', at + 12, at + 16); if (c === 'gpmd' || c === 'camm') throw bad('VIDEO_LOCATION', 'This video carries a record of where it was filmed. Please export it again without location data.'); if (/^(hvc1|hev1|dvh1|dvhe)$/.test(c)) throw bad('VIDEO_FORMAT', 'This video is in the HEVC format, which many browsers cannot play. On an iPhone choose Settings, Camera, Formats, Most Compatible.'); if (/^(avc1|avc3|av01|vp09|vp08)$/.test(c)) video = true; }
      else if (PARENTS.has(type)) walk(at, end);
      i = end;
    } depth--;
  };
  walk(0, b.length); if (!video) throw bad('VIDEO_FORMAT', 'This kind of video cannot be played in browsers. Please use an MP4.'); return seconds;
}
/** Blanks the tags, attachments, title, file name and date of a WebM. */
function cleanWebm(b: Buffer): void {
  const num = (i: number, keep: boolean): [number, number] => { let n = 1, m = 0x80; while (n <= 8 && !(b[i] & m)) { n++; m >>= 1; } if (n > 8 || i + n > b.length) throw broken(); let v = keep ? b[i] : b[i] & (m - 1), ones = !keep && v === m - 1; for (let k = 1; k < n; k++) { v = v * 256 + b[i + k]; if (b[i + k] !== 255) ones = false; } return [ones ? -1 : v, n]; };
  const empty = (i: number, end: number) => { b.fill(0, i, end); b[i] = 0xec; const n = end - i; if (n < 9) b[i + 1] = 0x80 | (n - 2); else b.writeBigUInt64BE((1n << 56n) | BigInt(n - 9), i + 1); }; // one "nothing here" element of the same length
  const INTO = new Set([0x18538067, 0x1549a966]), PERSONAL = new Set([0x1254c367, 0x1941a469, 0x7ba9, 0x7384, 0x4461]);
  let i = 0; while (i < b.length) {
    const [id, a] = num(i, true), [size, s] = num(i + a, false), at = i + a + s; if (INTO.has(id)) { i = at; continue; }
    if (size < 0) { if (b.indexOf(Buffer.from([0x12, 0x54, 0xc3, 0x67]), at) >= 0) throw bad('VIDEO_FORMAT', 'This video cannot be checked. Please use an MP4.'); return; }
    const end = at + size; if (end > b.length) throw broken(); if (PERSONAL.has(id)) empty(i, end); i = end;
  }
}
export function cleanVideo(b: Buffer): { type: 'mp4' | 'webm'; seconds: number } {
  if (b.length > 64 && b.toString('latin1', 4, 8) === 'ftyp') return { type: 'mp4', seconds: cleanMp4(b) };
  if (b.length > 64 && b.readUInt32BE(0) === 0x1a45dfa3) { cleanWebm(b); return { type: 'webm', seconds: 0 }; }
  throw new AppError(400, 'VIDEO_FORMAT', 'Please choose an MP4 or WebM video.');
}
