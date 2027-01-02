import type { FacePack } from '../../../shared/face.ts';
import type { Appearance, Slot } from '../../../shared/catalogue.ts';
/** Screens are plain data. The page and the in-VR panel each draw the same description, so both always have the same features. */
export type PreviewSpec = { appearance: Appearance; outfit: Partial<Record<Slot, string>>; face?: FacePack | null; close?: boolean } | { car: string; custom: Record<string, string> };
export interface Card { title: string; sub?: string; meta?: string; thumb?: string; swatch?: string; icon?: string; badge?: string; tone?: Tone; on?: () => void; selected?: boolean; dim?: boolean; actions?: Btn[] }
/** A shared picture or video in a frame, with what was said about it. */
export interface Post { k: 'post'; photo: string | HTMLCanvasElement; video?: string; w: number; h: number; alt: string; text?: string; by?: string; sub?: string; badge?: string; on?: () => void; actions?: Btn[] }
export type Tone = 'plain' | 'good' | 'warn' | 'soft';
export interface Btn { k: 'btn'; label: string; on: () => void; kind?: 'primary' | 'plain' | 'danger' | 'quiet'; /** shown as the reason it cannot be used */ off?: string | false; icon?: string; busy?: boolean; id?: string; /** spoken name, when the label is a symbol */ name?: string }
export type W =
  | { k: 'h'; text: string } | { k: 'p'; text: string; tone?: Tone } | Btn | { k: 'row'; items: Btn[] } | ({ k: 'card' } & Card) | { k: 'grid'; items: Card[]; cols?: number }
  | { k: 'stats'; items: [string, string][] } | { k: 'bar'; label: string; have: number; need: number; text?: string } | { k: 'toggle'; label: string; value: boolean; on: (v: boolean) => void; note?: string }
  | { k: 'choice'; label?: string; value: string; options: [string, string][]; on: (v: string) => void } | { k: 'range'; label: string; min: number; max: number; step: number; value: number; text: (v: number) => string; on: (v: number) => void }
  | { k: 'input'; id: string; label: string; value: string; on: (v: string) => void; type?: 'text' | 'password' | 'search'; max?: number; hint?: string; enter?: () => void; auto?: string } | { k: 'swatches'; label: string; colors: string[]; names?: string[]; value: number; on: (i: number) => void }
  | { k: 'canvas'; h: number; draw: (g: CanvasRenderingContext2D, w: number, h: number) => void; click?: (x: number, y: number) => void; label: string } | { k: 'preview'; h: number; spec: PreviewSpec } | Post | { k: 'loading'; text: string } | { k: 'log'; items: { who?: string; text: string; mine?: boolean; on?: () => void }[] };
export interface Screen { title: string; sub?: string; wide?: boolean; fixed?: boolean; body: W[] }
export const h = (text: string): W => ({ k: 'h', text }), p = (text: string, tone?: Tone): W => ({ k: 'p', text, tone }), btn = (label: string, on: () => void, o: Partial<Btn> = {}): Btn => ({ k: 'btn', label, on, ...o }), row = (...items: (Btn | false | undefined | null)[]): W => ({ k: 'row', items: items.filter(Boolean) as Btn[] }), card = (c: Card): W => ({ k: 'card', ...c }), grid = (items: Card[], cols?: number): W => ({ k: 'grid', items, cols }), stats = (...items: [string, string][]): W => ({ k: 'stats', items });
export const vc = (n: number) => `${Math.round(n).toLocaleString('en-GB')} VC`;
export const ago = (t: string | number) => { const s = (Date.now() - new Date(t).getTime()) / 1000; return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); };
export const until = (t: string | number) => { const s = Math.max(0, (new Date(t).getTime() - Date.now()) / 1000); return s < 3600 ? `${Math.ceil(s / 60)} min` : s < 86400 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h`; };
