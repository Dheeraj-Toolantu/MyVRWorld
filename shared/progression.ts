/** Data-driven missions, levels and achievements. Objective events are only ever raised by the server. */
export interface Objective { event: string; match?: string; count: number; /** count different values only */ distinct?: boolean; label: string }
export interface MissionDef {
  id: string; category: 'tutorial' | 'exploration' | 'lifestyle' | 'transport' | 'social' | 'career';
  cadence: 'once' | 'daily' | 'weekly'; minLevel: number; name: string; brief: string;
  objectives: Objective[]; ordered?: boolean; reward: { xp: number; vc: number; rep?: number; item?: string };
  /** started automatically instead of waiting for the player to accept */ auto?: boolean;
}
const o = (event: string, label: string, count = 1, match?: string, distinct = false): Objective => ({ event, label, count, match, distinct });
const m = (id: string, category: MissionDef['category'], name: string, brief: string, objectives: Objective[], xp: number, vc: number, x: Partial<MissionDef> & { rep?: number; item?: string } = {}): MissionDef => {
  const { rep, item, ...rest } = x;
  return { id, category, cadence: 'once', minLevel: 1, name, brief, objectives, reward: { xp, vc, rep, item }, ...rest };
};

export const MISSIONS: MissionDef[] = [
  m('tutorial', 'tutorial', 'Settling In', 'Get comfortable with moving, interacting, your phone and the map.', [
    o('move', 'Walk around'), o('door.use', 'Use a door to step outside or inside'), o('phone.open', 'Open your phone'), o('map.waypoint', 'Set a waypoint on the map'), o('safety.read', 'Read the safety card in Social'),
  ], 60, 100, { auto: true }),
  m('first-day', 'tutorial', 'First Day in the City', 'Visit the plaza, say hello, and look inside a shop.', [
    o('landmark.visit', 'Visit Beacon Plaza', 1, 'beacon'), o('npc.greet', 'Greet Mira, the city guide', 1, 'mira'), o('zone.enter', 'Step inside Lumen Mall', 1, 'in:mall'),
  ], 60, 250, { auto: true, item: 'hat-firststeps' }),
  m('intro-look', 'lifestyle', 'A New Look', 'Wear something you did not arrive in.', [o('item.equip', 'Equip any new item', 1, 'new')], 30, 60),
  m('intro-work', 'career', 'First Shift', 'Any job will do. They are all short.', [o('job.complete', 'Finish one job shift')], 50, 60),
  m('intro-sights', 'exploration', 'See the Sights', 'Three landmarks, in any order.', [o('landmark.visit', 'Visit different landmarks', 3, undefined, true)], 50, 80),

  m('cab-ride', 'transport', 'Hail a Hop', 'Book a cab from your phone and ride it to the end.', [o('cab.complete', 'Complete a cab trip')], 60, 60, { minLevel: 2 }),
  m('hoops', 'social', 'Nothing but Net', 'Greenleaf Park has a hoop with your name on it.', [o('hoop.score', 'Score baskets', 5)], 60, 70, { minLevel: 2 }),
  m('parkour', 'exploration', 'Skyline Run', 'Reach every beacon on the parkour course.', [o('course.finish', 'Finish Skyline Parkour', 1, 'skyline-parkour')], 90, 120, { minLevel: 2, rep: 2 }),
  m('driving-school', 'transport', 'Learner', 'Complete one lap at the driving school.', [o('course.finish', 'Pass Driving School', 1, 'driving-school')], 100, 150, { minLevel: 2, rep: 2 }),
  m('orientation', 'lifestyle', 'Property Orientation', 'Learn how buying, leasing and decorating work.', [o('class.complete', 'Take the property class at City Hall', 1, 'property')], 80, 200, { minLevel: 3 }),
  m('decorator', 'lifestyle', 'Make It Yours', 'Place five pieces of furniture at home.', [o('layout.items', 'Have 5 items placed and saved', 5)], 100, 150, { minLevel: 3 }),
  m('own-wheels', 'transport', 'Own Wheels', 'Buy your first car and take it out of the garage.', [o('vehicle.purchase', 'Buy a vehicle'), o('vehicle.spawn', 'Bring it out at a parking area')], 140, 200, { minLevel: 4 }),
  m('sprint', 'transport', 'Against the Clock', 'Beat the Ridgeline Sprint limit.', [o('course.finish', 'Finish Ridgeline Sprint', 1, 'ridgeline-sprint')], 140, 220, { minLevel: 4, rep: 3 }),
  m('business-class', 'career', 'Business Basics', 'Stock, prices, opening hours: the essentials.', [o('class.complete', 'Take the business class at City Hall', 1, 'business')], 120, 250, { minLevel: 5 }),
  m('open-shop', 'career', 'Open for Business', 'Start a business and sell your first ten products.', [o('business.open', 'Open a business'), o('business.sale', 'Sell products', 10)], 250, 400, { minLevel: 5, rep: 5 }),
  m('collector', 'lifestyle', 'The Collector', 'Own fifteen different wearable items.', [o('wardrobe.size', 'Own wearables', 15)], 250, 300, { minLevel: 6, rep: 5 }),
  m('builder', 'career', 'Leave a Mark', 'Contribute to a community project.', [o('project.contribute', 'Contribute to a project')], 300, 0, { minLevel: 6, rep: 10 }),

  m('d-walk', 'exploration', 'City Stroll', 'Stretch your legs.', [o('landmark.visit', 'Visit different landmarks', 2, undefined, true)], 30, 60, { cadence: 'daily' }),
  m('d-shift', 'career', 'Lend a Hand', 'One shift, any job.', [o('job.complete', 'Finish a job shift')], 35, 70, { cadence: 'daily' }),
  m('d-hoops', 'social', 'Warm Up', 'A few shots in the park.', [o('hoop.score', 'Score baskets', 3)], 30, 50, { cadence: 'daily', minLevel: 2 }),
  m('d-ride', 'transport', 'Out and About', 'Take any cab trip.', [o('cab.complete', 'Complete a cab trip')], 30, 60, { cadence: 'daily', minLevel: 2 }),
  m('d-greet', 'social', 'Good Morning', 'Say hello to two different locals.', [o('npc.greet', 'Greet different locals', 2, undefined, true)], 25, 45, { cadence: 'daily' }),
  m('d-course', 'transport', 'Course Time', 'Finish any course in the Adventure Zone.', [o('course.finish', 'Finish any course')], 40, 80, { cadence: 'daily', minLevel: 2 }),
  m('d-emote', 'social', 'Express Yourself', 'Use two different emotes.', [o('emote.use', 'Use different emotes', 2, undefined, true)], 20, 40, { cadence: 'daily' }),
  m('w-variety', 'career', 'A Full Week', 'Five shifts at your own pace.', [o('job.complete', 'Finish job shifts', 5)], 150, 300, { cadence: 'weekly', rep: 3 }),
  m('w-explore', 'exploration', 'Grand Tour', 'See six different landmarks this week.', [o('landmark.visit', 'Visit different landmarks', 6, undefined, true)], 120, 220, { cadence: 'weekly', rep: 2 }),
];
/** How many daily missions are on offer; the set rotates by date. */
export const DAILY_COUNT = 4;

export interface AchievementDef { id: string; name: string; trigger: string; stat: string; count: number; reward: { vc?: number; item?: string; xp?: number } }
export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first-steps', name: 'First Steps', trigger: 'Complete the tutorial', stat: 'mission:tutorial', count: 1, reward: { item: 'hat-firststeps', xp: 20 } },
  { id: 'explorer', name: 'Neighbourhood Explorer', trigger: 'Visit 5 landmarks', stat: 'distinct:landmark.visit', count: 5, reward: { item: 'badge-explorer', xp: 30 } },
  { id: 'fresh-look', name: 'Fresh Look', trigger: 'Equip a new outfit item', stat: 'item.equip:new', count: 1, reward: { vc: 50, xp: 10 } },
  { id: 'home-sweet-home', name: 'Home Sweet Home', trigger: 'Decorate 5 furniture slots', stat: 'max:layout.items', count: 5, reward: { item: 'frame-home', xp: 40 } },
  { id: 'safe-driver', name: 'Safe Driver', trigger: 'Complete the driving tutorial', stat: 'course.finish:driving-school', count: 1, reward: { item: 'decal-safe', xp: 40 } },
  { id: 'good-neighbour', name: 'Good Neighbour', trigger: 'Attend a community event', stat: 'event.attend', count: 1, reward: { item: 'emote-cheer', xp: 30 } },
  { id: 'reliable', name: 'Reliable', trigger: 'Finish 10 job shifts', stat: 'job.complete', count: 10, reward: { vc: 200, xp: 60 } },
  { id: 'sharpshooter', name: 'Sharpshooter', trigger: 'Score 25 baskets', stat: 'hoop.score', count: 25, reward: { vc: 150, xp: 50 } },
  { id: 'patron', name: 'Patron', trigger: 'Contribute to a community project', stat: 'project.contribute', count: 1, reward: { xp: 100 } },
];

export interface LevelReq { stat: string; count: number; label: string }
export interface LevelDef { level: number; title: string; unlocks: string; xp: number; /** needed, with xp, to reach this level */ reqs: LevelReq[] }
export const LEVELS: LevelDef[] = [
  { level: 1, title: 'New Citizen', unlocks: 'Starter home, basic clothing, entry-level jobs', xp: 0, reqs: [] },
  { level: 2, title: 'City Explorer', unlocks: 'Cabs, rentals, mini-games, driving school, more jobs', xp: 150, reqs: [{ stat: 'mission:tutorial', count: 1, label: 'Complete onboarding' }, { stat: 'missions:claimed', count: 4, label: 'Finish 3 more introductory missions' }] },
  { level: 3, title: 'Property Owner', unlocks: 'Buy or lease property, decorate interiors', xp: 450, reqs: [{ stat: 'distinct:landmark.visit', count: 3, label: 'Visit 3 landmarks' }, { stat: 'activities', count: 5, label: 'Complete 5 activities' }] },
  { level: 4, title: 'Auto Enthusiast', unlocks: 'Own vehicles, villas, timed driving challenges', xp: 950, reqs: [{ stat: 'vc.earned', count: 1500, label: 'Earn 1,500 VC in total' }, { stat: 'class.complete:property', count: 1, label: 'Property orientation' }] },
  { level: 5, title: 'Entrepreneur', unlocks: 'Commercial units and your own business', xp: 1700, reqs: [{ stat: 'course.finish:driving-school', count: 1, label: 'Pass driving school' }, { stat: 'races', count: 2, label: 'Finish 2 races' }] },
  { level: 6, title: 'Lifestyle Icon', unlocks: 'Icon collection, luxury villa, community projects', xp: 2900, reqs: [{ stat: 'class.complete:business', count: 1, label: 'Business class' }, { stat: 'job.complete', count: 8, label: 'Complete 8 job shifts' }] },
  { level: 7, title: 'City Builder', unlocks: 'Landmark residence blueprint, founder status on projects', xp: 5000, reqs: [{ stat: 'reputation', count: 30, label: 'Reach 30 reputation' }, { stat: 'achievements', count: 6, label: 'Unlock 6 achievements' }] },
];
export const ACTIVITY_EVENTS = ['job.complete', 'course.finish', 'cab.complete', 'event.attend', 'hoop.game'];

export const ECONOMY = {
  starterBalance: 300, dailyEarnCap: 3000, jobCooldownSec: 45, courseRewardCooldownSec: 300, courseReward: { 'driving-school': 40, 'ridgeline-sprint': 90, 'ridgeline-endurance': 130, 'skyline-parkour': 70 } as Record<string, number>,
  hoopReward: 6, hoopDailyCap: 120, eventReward: 60, businessDailyCap: 900, businessOfflineHours: 8, playerPurchasesPerBusinessPerDay: 3, businessFeePct: 20, resaleEnabled: false, premiumEnabled: false,
};
/** Community events repeat on a fixed clock: minutes past each hour (UTC). */
export const EVENTS = [
  { id: 'plaza-social', name: 'Plaza Social', blurb: 'Music and dancing by the Beacon.', startMin: 0, durationMin: 15 },
  { id: 'lantern-walk', name: 'Lantern Gathering', blurb: 'Lights up, photos, and good company.', startMin: 30, durationMin: 15 },
];
export function eventNow(t: number): { event: (typeof EVENTS)[number]; endsAt: number } | null {
  const hour = Math.floor(t / 3600000) * 3600000;
  for (const e of EVENTS) { const s = hour + e.startMin * 60000, f = s + e.durationMin * 60000; if (t >= s && t < f) return { event: e, endsAt: f }; }
  return null;
}
export function nextEvent(t: number): { event: (typeof EVENTS)[number]; startsAt: number } {
  const hour = Math.floor(t / 3600000) * 3600000;
  const list = [0, 1].flatMap((h) => EVENTS.map((event) => ({ event, startsAt: hour + h * 3600000 + event.startMin * 60000 })));
  return list.find((e) => e.startsAt > t)!;
}
export const PROJECTS = [{ id: 'skyline-garden', name: 'Skyline Garden', blurb: 'A public roof garden above Beacon Plaza, funded by the whole city.', goal: 50000 }];
