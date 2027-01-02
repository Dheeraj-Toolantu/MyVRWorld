/** A player's own face, made on their device from a photo: a small picture with everything but the face painted over, and the shape of the face. */
export interface FacePack { v: 1; /** JPEG data address, square */ img: string; /** base64 of 468 points, each x, y, z in 1/10000 of the face width, then u, v in 1/10000 of the picture */ pts: string; skin: string }
export type FaceAudience = 'me' | 'friends' | 'everyone';
export const FACE_POINTS = 468, FACE_PTS_CHARS = (FACE_POINTS * 5 * 2 * 4) / 3, FACE_IMG_MAX = 48000, FACE_PX = 256;
/** Checks the header of a JPEG and returns its size in pixels. */
export function jpegSize(b: Uint8Array): [number, number] | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < b.length && b[i] === 0xff;) { const m = b[i + 1]; if (m >= 0xc0 && m <= 0xc2) return [(b[i + 7] << 8) | b[i + 8], (b[i + 5] << 8) | b[i + 6]]; i += 2 + ((b[i + 2] << 8) | b[i + 3]); }
  return null;
}
