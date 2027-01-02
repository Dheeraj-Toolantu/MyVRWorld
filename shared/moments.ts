/** Moments: photos and short videos players share, in a feed and in the world itself. */
export type MomentAudience = 'me' | 'friends' | 'everyone';
export type MomentTab = 'everyone' | 'friends' | 'mine' | 'theme';
export const REACTIONS = ['love', 'laugh', 'wow', 'clap', 'fire'] as const;
export type Reaction = (typeof REACTIONS)[number];
export const REACTION_FACE: Record<Reaction, [string, string]> = { love: ['❤️', 'Love'], laugh: ['😂', 'Funny'], wow: ['😮', 'Wow'], clap: ['👏', 'Well done'], fire: ['🔥', 'Cool'] };
export const PHOTO_PX = 1280, PHOTO_MAX = 1_500_000, VIDEO_MAX = 30 * 1024 * 1024, VIDEO_SECONDS = 60, CAPTION_MAX = 280, COMMENT_MAX = 200, PIN_DAYS = 7;
/** A new theme every day, the same for everybody. */
const THEMES: [string, string][] = [['Golden hour', 'Show the light of the morning or the evening'], ['My ride', 'A car, a bike, a bus, anything that moves you'], ['Best view', 'The place you could look at all day'], ['Tiny things', 'Get close to something small'], ['Home sweet home', 'The corner you like best'], ['Good food', 'What is on your plate?'], ['Out and about', 'Somewhere you went today'], ['Colour hunt', 'One bright colour, as much of it as you can'], ['Strike a pose', 'You, or your avatar, at your most dramatic'], ['Pets and wildlife', 'Any animal will do'], ['Look up', 'Sky, towers, trees'], ['Handmade', 'Something you or a friend made'], ['Reflections', 'Water, glass or a mirror'], ['Made me smile', 'The best part of your day']];
export const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);
export const themeOf = (day: string): { day: string; name: string; text: string } => { const [name, text] = THEMES[Math.floor(Date.parse(`${day}T00:00:00Z`) / 86400000) % THEMES.length]; return { day, name, text }; };
export interface Moment {
  id: string; kind: 'photo' | 'video'; by: { id: string; name: string }; mine: boolean; audience: MomentAudience; caption: string; theme: string | null; w: number; h: number; seconds: number | null; at: string;
  /** address of the photo, or of the still picture of a video; only works for the person it was made for */ photo: string; video?: string;
  place: string | null; counts: Partial<Record<Reaction, number>>; my: Reaction | null; comments: number; /** set for its author while staff look at it */ held?: boolean;
}
export interface Pin { id: string; kind: 'photo' | 'video'; name: string; caption: string; photo: string; video?: string; w: number; h: number; x: number; z: number }
