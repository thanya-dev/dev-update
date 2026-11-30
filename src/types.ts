export interface ProjectPhase {
  id: number;
  projectId: number;
  name: string;
  /** Key into PHASE_COLORS (utils.ts). */
  color: string;
  owner: string;
  /** yyyy-MM-dd, may be empty */
  start: string;
  end: string;
  md: number;
  /** When true, md is always the working days between start and end. */
  autoMd: boolean;
  position: number;
  /** Parent phase id for a sub-phase; null for a top-level phase. A parent's dates come from its sub-phases. */
  parentId: number | null;
  /** Set by the app when start/end were filled in from sub-phases or action items (not stored). */
  derivedDates?: boolean;
}

export interface ReleaseData {
  id: number;
  /** The Go-live phase's date (derived in the app, not stored). */
  releaseDate: string;
  name: string;
  type: string;
  status: string;
  gallery?: string;
  /** Manual display order; empty = after ordered rows, by id. */
  sortOrder?: number | string;
  /** The project's own phases, in display order. */
  phases: ProjectPhase[];
  /** Derived from phases in the app (sum of MD / earliest start / latest end) — not stored. */
  totalMd: number;
  firstWorkDate: string;
  lastWorkDate: string;
  /** Attached in the app from the action_items table. */
  actionItems?: ActionItem[];
}

export type ActionItemStatus = 'todo' | 'in_progress' | 'blocked' | 'done';

export interface ActionItem {
  id: string;
  text: string;
  owner: string;
  /** Optional first day (yyyy-MM-dd); empty = a one-day item on `due`. */
  start?: string;
  /** End / due date (yyyy-MM-dd), may be empty */
  due: string;
  done: boolean;
  /** todo | in_progress | blocked | done — `done` is true exactly when status is 'done'. */
  status?: ActionItemStatus;
  /** project_phases.id as a string, or '' for items not tied to a phase. */
  phase?: string;
}

export interface ProjectReport {
  date: string;
  email: string;
  mode: string;
  countaOfProject: number;
}

export interface SearchByBriefReport {
  date: string;
  email: string;
  countaOfEmail: number;
}

export interface ContentIdeaCoPilotReport {
  date: string;
  event: string;
  countaOfEvent: number;
}

