import type { Appearance, Emote, Slot } from './catalogue.ts';
import type { Vec2 } from './world.ts';

/** World-space pose of a tracked VR head and hands, relative to the player's feet and yaw. */
export interface VrPose { h: number[]; l: number[]; r: number[] }
export interface PlayerInfo { id: string; name: string; level: number; appearance: Appearance; outfit: Partial<Record<Slot, string>>; presence: 'online' | 'busy'; /** version of a face shared with others */ face?: string; emote?: string }
export interface VehicleInfo { id: string; item: string; custom: Record<string, string>; label: string; kind: 'owned' | 'rental' | 'loan' | 'cab' }
/** [x, y, z, yaw] */
export type Pose = [number, number, number, number];
export interface PlayerState { id: string; p: Pose; a: number; veh?: string; vr?: VrPose; info?: PlayerInfo }
export interface VehicleState { id: string; p: Pose; s: number; drv?: string; info?: VehicleInfo }

export type C2S =
  | { t: 'auth'; token: string; vr?: boolean }
  | { t: 'move'; p: Pose; a: number; vr?: VrPose; veh?: { id: string; p: Pose; s: number }; tp?: boolean }
  | { t: 'enter'; zone: string }
  | { t: 'leave' }
  /** Travel to a real place. `view` starts a little back from it, facing it. */
  | { t: 'world'; lat: number; lon: number; view?: boolean }
  | { t: 'respawn' }
  | { t: 'chat'; ch: 'public' | 'party' | 'dm'; to?: string; text: string }
  | { t: 'emote'; e: Emote }
  | { t: 'greet'; npc: string }
  | { t: 'veh.enter'; id: string }
  | { t: 'veh.exit' }
  | { t: 'presence'; v: 'online' | 'busy' | 'invisible' }
  | { t: 'party.leave' }
  | { t: 'ping'; c: number };

export type Refresh = 'wallet' | 'missions' | 'inventory' | 'social' | 'properties' | 'vehicles' | 'job' | 'cab' | 'business' | 'me' | 'moments';
export interface CabView { id: string; status: 'arriving' | 'waiting' | 'riding'; cls: string; fare: number; destination: string; pickup: Vec2; drop: Vec2; path: Vec2[]; readyAt: number; vehicle: string; startedAt?: number; endsAt?: number }
export interface JobView { job: string; name: string; step: number; total: number; earned: number; /** station jobs */ ticket?: { name: string; seq: string[]; done: number }; /** route jobs */ target?: { name: string; x: number; z: number; what: string }; vehicle?: string; endsAt: number }
export interface CourseView { id: string; next: number; total: number; startedAt: number; endsAt: number }

export type S2C =
  | { t: 'welcome'; you: string; zone: string; pose: Pose; now: number; online: number }
  | { t: 'zone'; zone: string; pose: Pose; reason?: string }
  | { t: 'snap'; now: number; players: PlayerState[]; vehicles: VehicleState[]; gone: string[] }
  | { t: 'fix'; pose: Pose; reason: string }
  | { t: 'seat'; veh: string | null; drive: boolean }
  | { t: 'chat'; ch: 'public' | 'party' | 'dm' | 'system'; from?: string; name?: string; to?: string; text: string; at: number }
  | { t: 'emote'; id: string; e: string }
  | { t: 'greeted'; npc: string; line: string }
  | { t: 'toast'; kind: 'info' | 'good' | 'warn'; title: string; text?: string }
  | { t: 'refresh'; what: Refresh[] }
  | { t: 'job'; job: JobView | null }
  | { t: 'cab'; cab: CabView | null }
  | { t: 'course'; course: CourseView | null; result?: { finished: boolean; ms: number; reward: number; best: boolean } }
  | { t: 'party'; members: { id: string; name: string }[] }
  | { t: 'denied'; code: string; message: string }
  | { t: 'kicked'; message: string }
  | { t: 'pong'; c: number; now: number };
