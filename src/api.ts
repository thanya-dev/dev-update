import type { ReleaseData } from './types';
import { supabase } from './supabase';

// Project data lives in Supabase tables: manday, project_status, action_items.
// (Usage/tracking data in usageSources.ts still comes from Sheety.)

type DbRow = Record<string, unknown>;

function check<T>({ data, error }: { data: T; error: { message: string } | null }): T {
  if (error) throw new Error(`Supabase: ${error.message}`);
  return data;
}

// --- manday ---

/** ReleaseData field -> manday column. */
const RELEASE_COLUMNS = {
  releaseDate: 'release_date',
  name: 'name',
  type: 'type',
  status: 'status',
  totalMd: 'total_md',
  firstWorkDate: 'first_work_date',
  lastWorkDate: 'last_work_date',
  reqOwner: 'req_owner',
  reqStart: 'req_start',
  reqEnd: 'req_end',
  reqMd: 'req_md',
  designOwner: 'design_owner',
  designStart: 'design_start',
  designEnd: 'design_end',
  designMd: 'design_md',
  devOwner: 'dev_owner',
  devStart: 'dev_start',
  devEnd: 'dev_end',
  devMd: 'dev_md',
  testUatOwner: 'test_uat_owner',
  testUatStart: 'test_uat_start',
  testUatEnd: 'test_uat_end',
  testUatMd: 'test_uat_md',
  gallery: 'gallery',
  sortOrder: 'sort_order',
} as const satisfies Partial<Record<keyof ReleaseData, string>>;

type ReleaseField = keyof typeof RELEASE_COLUMNS;
const RELEASE_FIELDS = Object.keys(RELEASE_COLUMNS) as ReleaseField[];

/** The app treats empty cells as '' (as Sheety did), the DB stores them as null. */
function fromDbRelease(r: DbRow): ReleaseData {
  const out: Record<string, unknown> = { id: Number(r.id) };
  for (const f of RELEASE_FIELDS) out[f] = r[RELEASE_COLUMNS[f]] ?? '';
  return out as unknown as ReleaseData;
}

/** Only known columns are sent (actionItems etc. are dropped); '' becomes null. */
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
  const rows = check(await supabase.from('manday').select('*').order('id'));
  return (rows ?? []).map(fromDbRelease);
}

export async function createRelease(row: Omit<ReleaseData, 'id'>): Promise<ReleaseData> {
  const created = check(await supabase.from('manday').insert(toDbRelease(row)).select().single());
  return fromDbRelease(created);
}

export async function updateRelease(id: number, patch: Partial<ReleaseData>): Promise<void> {
  const body = toDbRelease(patch);
  if (!Object.keys(body).length) return;
  check(await supabase.from('manday').update(body).eq('id', id));
}

/** Its action items are removed by the foreign key (on delete cascade). */
export async function deleteRelease(id: number): Promise<void> {
  check(await supabase.from('manday').delete().eq('id', id));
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
  due: string;
  done: boolean;
  order: number;
  phase: string;
}

type ActionItemFields = Omit<ActionItemRow, 'id'>;

function fromDbActionItem(r: DbRow): ActionItemRow {
  return {
    id: Number(r.id),
    projectId: Number(r.project_id),
    text: String(r.text ?? ''),
    owner: String(r.owner ?? ''),
    due: String(r.due ?? ''),
    done: r.done === true,
    order: Number(r.order) || 0,
    phase: String(r.phase ?? '').trim(),
  };
}

function toDbActionItem(patch: Partial<ActionItemFields>): DbRow {
  const out: DbRow = {};
  if ('projectId' in patch) out.project_id = patch.projectId;
  if ('text' in patch) out.text = patch.text;
  if ('owner' in patch) out.owner = patch.owner ?? '';
  if ('due' in patch) out.due = patch.due || null;
  if ('done' in patch) out.done = !!patch.done;
  if ('order' in patch) out.order = patch.order ?? 0;
  if ('phase' in patch) out.phase = patch.phase ?? '';
  return out;
}

/** `hasPhaseColumn` is kept for App's API; the table always has the column. */
export async function fetchActionItems(): Promise<{ rows: ActionItemRow[]; hasPhaseColumn: boolean }> {
  const rows = check(await supabase.from('action_items').select('*'));
  return { rows: (rows ?? []).map(fromDbActionItem).filter(r => r.text.trim()), hasPhaseColumn: true };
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
