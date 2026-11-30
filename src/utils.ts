import { parseISO, min, max, isValid, startOfMonth, endOfMonth, isAfter, addMonths, addDays, format } from 'date-fns';
import type { ActionItem, ProjectPhase, ReleaseData } from './types';

export function formatMD(md: any): string {
  if (md === undefined || md === null) return '0.0';
  const num = Number(md);
  if (isNaN(num)) return '0.0';
  return num.toFixed(1);
}

// --- Gantt Chart Utilities ---

export const PUBLIC_HOLIDAYS_2026 = [
  '2026-01-01',
  '2026-01-02',
  '2026-03-03',
  '2026-04-06',
  '2026-04-13',
  '2026-04-14',
  '2026-04-15',
  '2026-05-01',
  '2026-05-04',
  '2026-06-01',
  '2026-06-03',
  '2026-07-28',
  '2026-07-29',
  '2026-08-12',
  '2026-10-13',
  '2026-10-23',
  '2026-12-07',
  '2026-12-10',
  '2026-12-31'
];

const HOLIDAY_SET = new Set(PUBLIC_HOLIDAYS_2026);

export const isNonWorkingDay = (d: Date) =>
  d.getDay() === 0 || d.getDay() === 6 || HOLIDAY_SET.has(format(d, 'yyyy-MM-dd'));

/** Working days from start to end inclusive, skipping weekends and PUBLIC_HOLIDAYS_2026. 0 if either date is missing. */
export function countWorkingDays(start?: string, end?: string): number {
  if (!start || !end) return 0;
  let d = parseISO(start);
  const last = parseISO(end);
  if (!isValid(d) || !isValid(last)) return 0;
  let n = 0;
  for (; d <= last; d = addDays(d, 1)) if (!isNonWorkingDay(d)) n++;
  return n;
}

export function getGanttTimelineRange(data: ReleaseData[]) {
  const allDates: Date[] = [];
  
  data.forEach(r => {
    if (r.firstWorkDate) allDates.push(parseISO(r.firstWorkDate));
    if (r.lastWorkDate) allDates.push(parseISO(r.lastWorkDate));
    if (r.releaseDate) allDates.push(parseISO(r.releaseDate));
    
    r.phases.forEach(p => {
      if (p.start) allDates.push(parseISO(p.start));
      if (p.end) allDates.push(parseISO(p.end));
    });
    // Keep action-item markers on the chart
    r.actionItems?.forEach(a => a.due && allDates.push(parseISO(a.due)));
  });

  const validDates = allDates.filter(d => isValid(d));
  
  if (validDates.length === 0) {
    const now = new Date();
    return { startDate: startOfMonth(now), endDate: endOfMonth(now) };
  }

  // Add some padding (start of earliest month, end of latest month)
  const earliest = startOfMonth(min(validDates));
  // One extra month at the end leaves room to drag bars forward.
  const latest = endOfMonth(addMonths(max(validDates), 1));
  
  return { startDate: earliest, endDate: latest };
}

export function sortGanttReleases(data: ReleaseData[]): ReleaseData[] {
  const order = (r: ReleaseData) => {
    const n = Number(r.sortOrder);
    return r.sortOrder !== '' && r.sortOrder != null && Number.isFinite(n) ? n : Infinity;
  };
  return [...data].sort((a, b) => order(a) - order(b) || (Number(a.id) || 0) - (Number(b.id) || 0));
}

export function checkDateConflicts(release: ReleaseData) {
  if (!release.releaseDate || !release.lastWorkDate) return { hasPostReleaseWork: false };
  
  const relDate = parseISO(release.releaseDate);
  const lastWork = parseISO(release.lastWorkDate);
  
  const hasPostReleaseWork = isValid(relDate) && isValid(lastWork) && isAfter(lastWork, relDate);
  
  return { hasPostReleaseWork };
}


// --- Project editing helpers ---

/** Phase colour palette. Keys are stored in project_phases.color; class names are literal so Tailwind keeps them. */
export const PHASE_COLORS: Record<string, { label: string; bg: string; hex: string }> = {
  purple: { label: 'Purple', bg: 'bg-purple-500', hex: '#a855f7' },
  blue: { label: 'Blue', bg: 'bg-blue-500', hex: '#3b82f6' },
  orange: { label: 'Orange', bg: 'bg-orange-500', hex: '#f97316' },
  green: { label: 'Green', bg: 'bg-green-500', hex: '#22c55e' },
  teal: { label: 'Teal', bg: 'bg-teal-500', hex: '#14b8a6' },
  pink: { label: 'Pink', bg: 'bg-pink-500', hex: '#ec4899' },
  amber: { label: 'Amber', bg: 'bg-amber-500', hex: '#f59e0b' },
  cyan: { label: 'Cyan', bg: 'bg-cyan-500', hex: '#06b6d4' },
  red: { label: 'Red', bg: 'bg-red-500', hex: '#ef4444' },
  slate: { label: 'Gray', bg: 'bg-slate-500', hex: '#64748b' },
};

export const phaseColor = (key: string) => PHASE_COLORS[key] ?? PHASE_COLORS.slate;

/** Go-live phases are drawn as a finish line (checkered end + flag). Matched by name: "Go-live", "Go live", "GoLive". */
export const isGoLivePhase = (p: { name: string }) => /^\s*go[\s-]*live\b/i.test(p.name);

/** The project's Go-live phase — its date is the release date. */
export const findGoLivePhase = <P extends { name: string }>(phases: P[]) => phases.find(isGoLivePhase);

/** Go-live day: the phase's end, or its start when there is no end. '' when unset. */
export const goLiveDate = (p?: { start: string; end: string }) => (p ? p.end || p.start : '');

/** Next palette colour not yet used by the project (cycles when all are taken). */
export function nextPhaseColor(phases: Pick<ProjectPhase, 'color'>[]): string {
  const keys = Object.keys(PHASE_COLORS);
  return keys.find(k => !phases.some(p => p.color === k)) ?? keys[phases.length % keys.length];
}

export type PhaseTemplate = Pick<ProjectPhase, 'name' | 'color' | 'autoMd'>;

/** Phases a new project starts with; each project can add, rename or remove them afterwards. */
export const DEFAULT_PHASES: PhaseTemplate[] = [
  { name: 'Requirement', color: 'purple', autoMd: false },
  { name: 'Design', color: 'blue', autoMd: false },
  { name: 'Development', color: 'orange', autoMd: true },
  { name: 'Test / UAT', color: 'green', autoMd: false },
  { name: 'Go-live', color: 'teal', autoMd: false },
];

export const TYPE_OPTIONS = ['Feature', 'Improvement', 'Bug Fix'];

export const STATUS_OPTIONS = [
  'Not Started',
  'Requirement',
  'Design',
  'Development',
  'Testing / UAT',
  'Ready for Release',
  'Released',
  'On Hold',
  'Cancelled',
];

export const toISODate = (d: Date) => format(d, 'yyyy-MM-dd');

function validDate(s?: string): Date | null {
  if (!s) return null;
  const d = parseISO(s);
  return isValid(d) ? d : null;
}

/** First/last work date derived from the phase dates. Empty when no phase has dates. */
export function deriveWorkSpan(phases: Pick<ProjectPhase, 'start' | 'end'>[]): { firstWorkDate: string; lastWorkDate: string } {
  const starts = phases.map(p => validDate(p.start)).filter((d): d is Date => !!d);
  const ends = phases.map(p => validDate(p.end)).filter((d): d is Date => !!d);
  return {
    firstWorkDate: starts.length ? toISODate(min(starts)) : '',
    lastWorkDate: ends.length ? toISODate(max(ends)) : '',
  };
}

/** MD of a phase: working days for auto-MD phases with both dates, otherwise the stored value. */
export const phaseMd = (p: Pick<ProjectPhase, 'start' | 'end' | 'md' | 'autoMd'>) =>
  p.autoMd && p.start && p.end ? countWorkingDays(p.start, p.end) : Number(p.md) || 0;

/** Fills in each phase's effective MD and the project's totalMd / releaseDate (Go-live) / firstWorkDate / lastWorkDate. */
export function withDerivedTotals<T extends ReleaseData>(r: T): T {
  const items = r.actionItems ?? [];
  const own = r.phases.map(p => {
    const withMd = { ...p, md: phaseMd(p) };
    // A phase without sub-phases and without its own dates takes the span of its action items
    if (p.start || p.end || r.phases.some(c => c.parentId === p.id)) return withMd;
    const span = deriveWorkSpan(
      items.filter(a => a.phase === String(p.id)).map(itemRange)
    );
    return span.firstWorkDate ? { ...withMd, start: span.firstWorkDate, end: span.lastWorkDate, derivedDates: true } : withMd;
  });
  // A phase with sub-phases spans them and its own action items: earliest start, latest end; MD = sub-phases' sum
  const phases = own.map(p => {
    const kids = own.filter(c => c.parentId === p.id);
    if (!kids.length) return p;
    const span = deriveWorkSpan([...kids, ...items.filter(a => a.phase === String(p.id)).map(itemRange)]);
    return { ...p, start: span.firstWorkDate, end: span.lastWorkDate, md: kids.reduce((s, c) => s + c.md, 0), derivedDates: true };
  });
  const isParent = (p: ProjectPhase) => phases.some(c => c.parentId === p.id);
  const totalMd = Math.round(phases.filter(p => !isParent(p)).reduce((sum, p) => sum + p.md, 0) * 100) / 100;
  const releaseDate = goLiveDate(findGoLivePhase(phases));
  return { ...r, phases, totalMd, releaseDate, ...deriveWorkSpan(phases) };
}

/** Earliest and latest date a project touches, for date-range filtering. */
export function getProjectSpan(r: ReleaseData): { start: Date; end: Date } | null {
  const dates = [
    r.firstWorkDate, r.lastWorkDate, r.releaseDate,
    ...r.phases.flatMap(p => [p.start, p.end]),
  ].map(validDate).filter((d): d is Date => !!d);
  if (!dates.length) return null;
  return { start: min(dates), end: max(dates) };
}

export function isOverdue(r: ReleaseData): boolean {
  const rel = validDate(r.releaseDate);
  return !!rel && r.status !== 'Released' && r.status !== 'Cancelled' && rel < new Date();
}

export const newActionItemId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/**
 * Turns a Google Drive share link into a URL an <img> can load; other URLs pass through.
 * Handles .../file/d/<id>/view, ...open?id=<id>, ...uc?id=<id>. The file must be shared
 * as "Anyone with the link".
 */
export function toImageUrl(url: string): string {
  const u = url.trim();
  if (!/^https?:\/\/(drive|docs)\.google\.com\//.test(u)) return u;
  const id = u.match(/\/d\/([\w-]{10,})/)?.[1] ?? u.match(/[?&]id=([\w-]{10,})/)?.[1];
  return id ? `https://drive.google.com/thumbnail?id=${id}&sz=w2000` : u;
}

/** Badge colours for project statuses. */
export const statusColors: Record<string, string> = {
  'Not Started': 'bg-[#f1f3f4] text-gray-800 border-gray-200',
  'Requirement': 'bg-[#e9d5ff] text-purple-900 border-purple-300',
  'Design': 'bg-[#e9d5ff] text-purple-900 border-purple-300',
  'Development': 'bg-[#fde68a] text-amber-900 border-amber-300',
  'Testing / UAT': 'bg-[#fde68a] text-amber-900 border-amber-300',
  'Ready for Release': 'bg-[#bbf7d0] text-green-900 border-green-300',
  'Ready for Release...': 'bg-[#bbf7d0] text-green-900 border-green-300',
  'Released': 'bg-[#bbf7d0] text-green-900 border-green-300',
  'On Hold': 'bg-[#f1f3f4] text-gray-800 border-gray-200',
  'Cancelled': 'bg-[#fecaca] text-red-900 border-red-300',
  // Fallbacks for older data variations
  'Testing/UAT': 'bg-[#fde68a] text-amber-900 border-amber-300',
  'At Risk': 'bg-orange-200 text-orange-900 border-orange-300',
  'Delayed': 'bg-red-200 text-red-900 border-red-300',
};

/** Work days of a phase: working days between its dates (one-day phases count 1; no dates = 0). */
export const phaseWorkDays = (p: Pick<ProjectPhase, 'start' | 'end'>) => countWorkingDays(p.start || p.end, p.end || p.start);

/** Phases that have sub-phases (their numbers come from the sub-phases). */
export const hasSubPhases = (phases: Pick<ProjectPhase, 'id' | 'parentId'>[], id: number) => phases.some(p => p.parentId === id);

/** Working days (yyyy-MM-dd) covered by a dated phase; a one-sided date counts as a single day. */
function workingDaySet(p: Pick<ProjectPhase, 'start' | 'end'>, into: Set<string>) {
  const from = validDate(p.start || p.end);
  const to = validDate(p.end || p.start);
  if (!from || !to) return;
  for (let d = from; d <= to; d = addDays(d, 1)) if (!isNonWorkingDay(d)) into.add(toISODate(d));
}

/**
 * Work days of a phase on the calendar. A parent counts each working day once across the union of
 * its sub-phases' ranges, so sub-phases running at the same time are not double-counted
 * (MD is different: a parent's MD stays the sum of its sub-phases' effort).
 */
export const phaseTreeWorkDays = (phases: ProjectPhase[], p: ProjectPhase, items: ActionItem[] = []): number => {
  if (!hasSubPhases(phases, p.id)) return phaseWorkDays(p);
  const leaves = (id: number): ProjectPhase[] =>
    phases.filter(c => c.parentId === id).flatMap(c => (hasSubPhases(phases, c.id) ? leaves(c.id) : [c]));
  const days = new Set<string>();
  // Go-live sub-phases are milestone days, not work; the parent's own action items are work too
  leaves(p.id).filter(c => !isGoLivePhase(c)).forEach(c => workingDaySet(c, days));
  items.filter(a => a.phase === String(p.id)).forEach(a => workingDaySet(itemRange(a), days));
  return days.size;
};

/** Work days of a project: the sum over its top-level phases (a parent counted as its union), Go-live excluded. */
export const projectWorkDays = (r: Pick<ReleaseData, 'phases' | 'actionItems'>) => {
  const ids = new Set(r.phases.map(p => p.id));
  return r.phases
    .filter(p => !isGoLivePhase(p) && (p.parentId == null || !ids.has(p.parentId)))
    .reduce((sum, p) => sum + phaseTreeWorkDays(r.phases, p, r.actionItems), 0);
};

/** An action item as a date range: start (or due) to due (or start). */
function itemRange(a: Pick<ActionItem, 'start' | 'due'>) {
  return { start: a.start || a.due, end: a.due || a.start || '' };
}
