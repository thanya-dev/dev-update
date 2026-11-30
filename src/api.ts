import type { ActionItemStatus, ProjectPhase, ReleaseData } from './types';
import { supabase } from './supabase';

// Project data lives in Supabase tables: manday, project_phases, project_status, action_items.
// (Usage/tracking data in usageSources.ts still comes from Sheety.)

type DbRow = Record<string, unknown>;

function check<T>({ data, error }: { data: T; error: { message: string } | null }): T {
  if (error) throw new Error(`Supabase: ${error.message}`);
  return data;
}

// --- manday ---

/** ReleaseData field -> manday column (phases, totals and the release date are not stored on manday). */
const RELEASE_COLUMNS = {
  name: 'name',
  type: 'type',
  status: 'status',
  gallery: 'gallery',
  sortOrder: 'sort_order',
} as const satisfies Partial<Record<keyof ReleaseData, string>>;

type ReleaseField = keyof typeof RELEASE_COLUMNS;
const RELEASE_FIELDS = Object.keys(RELEASE_COLUMNS) as ReleaseField[];

/** The app treats empty values as '' (as Sheety did), the DB stores them as null. */
function fromDbRelease(r: DbRow): ReleaseData {
  const out: Record<string, unknown> = { id: Number(r.id) };
  for (const f of RELEASE_FIELDS) out[f] = r[RELEASE_COLUMNS[f]] ?? '';
  out.phases = ((r.project_phases as DbRow[] | undefined) ?? []).map(fromDbPhase).sort(byPosition);
  // Filled in by withDerivedTotals (utils.ts); releaseDate comes from the Go-live phase
  out.releaseDate = '';
  out.totalMd = 0;
  out.firstWorkDate = '';
  out.lastWorkDate = '';
  return out as unknown as ReleaseData;
}

/** Only manday columns are sent (phases, totals, actionItems are dropped); '' becomes null. */
function toDbRelease(patch: Partial<ReleaseData>): DbRow {
  const out: DbRow = {};
  for (const f of RELEASE_FIELDS) {
    if (!(f in patch)) continue;
    const v = patch[f];
    out[RELEASE_COLUMNS[f]] = v === '' || v === undefined ? null : v;
  }
  return out;
}

export async function fetchReleases(): Promise<ReleaseData[]> {
  const rows = check(await supabase.from('manday').select('*, project_phases(*)').order('id'));
  return (rows ?? []).map(fromDbRelease);
}

export type NewPhase = Omit<ProjectPhase, 'id' | 'projectId'>;

/** Creates the project, then its phases. */
export async function createRelease(row: Omit<ReleaseData, 'id' | 'phases'>, phases: NewPhase[]): Promise<ReleaseData> {
  const created = fromDbRelease(check(await supabase.from('manday').insert(toDbRelease(row)).select().single()) as DbRow);
  if (phases.length) {
    const inserted = check(
      await supabase.from('project_phases').insert(phases.map(p => toDbPhase({ ...p, projectId: created.id }))).select()
    );
    created.phases = (inserted ?? []).map(fromDbPhase).sort(byPosition);
  }
  return created;
}

export async function updateRelease(id: number, patch: Partial<ReleaseData>): Promise<void> {
  const body = toDbRelease(patch);
  if (!Object.keys(body).length) return;
  check(await supabase.from('manday').update(body).eq('id', id));
}

/** Its phases and action items are removed by the foreign keys (on delete cascade). */
export async function deleteRelease(id: number): Promise<void> {
  check(await supabase.from('manday').delete().eq('id', id));
}

// --- project_phases ---

const byPosition = (a: ProjectPhase, b: ProjectPhase) => a.position - b.position || a.id - b.id;

function fromDbPhase(r: DbRow): ProjectPhase {
  return {
    id: Number(r.id),
    projectId: Number(r.project_id),
    name: String(r.name ?? ''),
    color: String(r.color ?? 'slate'),
    owner: String(r.owner ?? ''),
    start: String(r.start_date ?? ''),
    end: String(r.end_date ?? ''),
    md: Number(r.md) || 0,
    autoMd: r.auto_md === true,
    position: Number(r.position) || 0,
    parentId: r.parent_id == null ? null : Number(r.parent_id),
  };
}

function toDbPhase(patch: Partial<ProjectPhase>): DbRow {
  const out: DbRow = {};
  if ('projectId' in patch) out.project_id = patch.projectId;
  if ('name' in patch) out.name = patch.name;
  if ('color' in patch) out.color = patch.color;
  if ('owner' in patch) out.owner = patch.owner ?? '';
  if ('start' in patch) out.start_date = patch.start || null;
  if ('end' in patch) out.end_date = patch.end || null;
  if ('md' in patch) out.md = Number(patch.md) || 0;
  if ('autoMd' in patch) out.auto_md = !!patch.autoMd;
  if ('position' in patch) out.position = patch.position ?? 0;
  // Only sent for sub-phases, so top-level phases still save before migration 005 is applied
  if (patch.parentId != null) out.parent_id = patch.parentId;
  return out;
}

export async function createPhase(projectId: number, phase: NewPhase): Promise<ProjectPhase> {
  const created = check(await supabase.from('project_phases').insert(toDbPhase({ ...phase, projectId })).select().single());
  return fromDbPhase(created);
}

export async function updatePhase(id: number, patch: Partial<NewPhase>): Promise<void> {
  const body = toDbPhase(patch);
  if (!Object.keys(body).length) return;
  check(await supabase.from('project_phases').update(body).eq('id', id));
}

/** Action items in this phase are kept and become "no phase" (on delete set null). */
export async function deletePhase(id: number): Promise<void> {
  check(await supabase.from('project_phases').delete().eq('id', id));
}

// --- project_status ---

export interface StatusOption {
  status: string;
  description: string;
}

export async function fetchStatusOptions(): Promise<StatusOption[]> {
  const rows = check(await supabase.from('project_status').select('status, description').order('position'));
  return (rows ?? []).map(r => ({ status: String(r.status).trim(), description: String(r.description ?? '') }));
}

// --- action_items ---

export interface ActionItemRow {
  id: number;
  projectId: number;
  text: string;
  owner: string;
  /** '' = one-day item on `due` */
  start: string;
  due: string;
  done: boolean;
  status: ActionItemStatus;
  order: number;
  /** project_phases.id as a string, '' = no phase. */
  phase: string;
}

type ActionItemFields = Omit<ActionItemRow, 'id'>;

function fromDbActionItem(r: DbRow): ActionItemRow {
  return {
    id: Number(r.id),
    projectId: Number(r.project_id),
    text: String(r.text ?? ''),
    owner: String(r.owner ?? ''),
    start: String(r.start_date ?? ''),
    due: String(r.due ?? ''),
    done: r.done === true,
    status: (r.status as ActionItemStatus) || (r.done === true ? 'done' : 'todo'),
    order: Number(r.order) || 0,
    phase: r.phase_id == null ? '' : String(r.phase_id),
  };
}

function toDbActionItem(patch: Partial<ActionItemFields>): DbRow {
  const out: DbRow = {};
  if ('projectId' in patch) out.project_id = patch.projectId;
  if ('text' in patch) out.text = patch.text;
  if ('owner' in patch) out.owner = patch.owner ?? '';
  if ('due' in patch) out.due = patch.due || null;
  if ('start' in patch) out.start_date = patch.start || null;
  if ('done' in patch) out.done = !!patch.done;
  if ('status' in patch && patch.status) out.status = patch.status;
  if ('order' in patch) out.order = patch.order ?? 0;
  if ('phase' in patch) out.phase_id = patch.phase ? Number(patch.phase) : null;
  return out;
}

export async function fetchActionItems(): Promise<ActionItemRow[]> {
  const rows = check(await supabase.from('action_items').select('*'));
  return (rows ?? []).map(fromDbActionItem).filter(r => r.text.trim());
}

export async function createActionItem(fields: ActionItemFields): Promise<ActionItemRow> {
  const created = check(await supabase.from('action_items').insert(toDbActionItem(fields)).select().single());
  return fromDbActionItem(created);
}

export async function updateActionItem(id: number, patch: Partial<ActionItemFields>): Promise<void> {
  const body = toDbActionItem(patch);
  if (!Object.keys(body).length) return;
  check(await supabase.from('action_items').update(body).eq('id', id));
}

export async function deleteActionItem(id: number): Promise<void> {
  check(await supabase.from('action_items').delete().eq('id', id));
}
