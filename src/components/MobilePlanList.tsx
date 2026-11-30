import { useState } from 'react';
import { ChevronDown, ChevronRight, Check, Pencil } from 'lucide-react';
import { format, isValid, parseISO, startOfDay } from 'date-fns';
import clsx from 'clsx';
import type { ActionItem, ActionItemStatus, ProjectPhase, ReleaseData } from '../types';
import type { NewPhase, StatusOption } from '../api';
import { isGoLivePhase, isOverdue, phaseColor, phaseTreeWorkDays, projectWorkDays, sortGanttReleases, statusColors } from '../utils';
import { StatusPicker } from './StatusPicker';
import { FinishFlag } from './FinishFlag';
import { EditDialog, type EditTarget } from './EditDialog';
import { ITEM_STATUSES, itemStatus } from './PlanView';

interface Props {
  data: ReleaseData[];
  statusOptions: StatusOption[];
  onProjectClick?: (release: ReleaseData) => void;
  onStatusChange?: (release: ReleaseData, status: string) => void;
  onActionItemsChange?: (release: ReleaseData, items: ActionItem[]) => void;
  onPhaseChange?: (release: ReleaseData, phaseId: number, patch: Partial<NewPhase>) => void;
  onProjectEdit?: (release: ReleaseData, patch: Pick<ReleaseData, 'name' | 'type' | 'status'>) => void;
  onPhaseDelete?: (release: ReleaseData, phaseId: number) => void;
  onProjectDelete?: (release: ReleaseData) => void;
  /** PIC filter: only that person's phases / action items are listed. */
  picFilter?: string[];
}

const d = (s?: string) => {
  if (!s) return null;
  const x = parseISO(s);
  return isValid(x) ? x : null;
};
const short = (s?: string) => {
  const x = d(s);
  return x ? format(x, 'd MMM') : '';
};
const range = (a?: string, b?: string) => {
  const s = short(a || b);
  const e = short(b || a);
  return !s ? 'No dates' : s === e ? s : `${s} – ${e}`;
};

/**
 * Gantt Chart on phones: one card per project (status, Go-live, PIC, work days, progress);
 * tap to open its phases, sub-phases and action items as a list. Status and done can be changed
 * in place; ✏️ opens the same edit dialog as on desktop.
 */
export function MobilePlanList({ data, statusOptions, picFilter = [], ...h }: Props) {
  const projects = sortGanttReleases(data);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState<EditTarget | null>(null);
  const toggle = (id: number) =>
    setOpen(s => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-gray-50 px-3 py-3 space-y-3">
      {projects.length === 0 && <p className="py-16 text-center text-gray-500">No projects match the filters.</p>}
      {projects.map((p, i) => (
        <ProjectCard
          key={p.id}
          num={i + 1}
          project={p}
          open={open.has(p.id)}
          onToggle={() => toggle(p.id)}
          statusOptions={statusOptions}
          picFilter={picFilter}
          onEdit={setEditing}
          {...h}
        />
      ))}

      {editing && (
        <EditDialog
          target={editing}
          statusOptions={statusOptions}
          onSaveProject={(project, patch) => h.onProjectEdit?.(project, patch)}
          onSavePhase={(project, phaseId, patch) => h.onPhaseChange?.(project, phaseId, patch)}
          onDeletePhase={h.onPhaseDelete}
          onDeleteProject={h.onProjectDelete}
          onSaveItem={(project, item) => h.onActionItemsChange?.(project, (project.actionItems ?? []).map(i => (i.id === item.id ? item : i)))}
          onDeleteItem={(project, id) => h.onActionItemsChange?.(project, (project.actionItems ?? []).filter(i => i.id !== id))}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function ProjectCard({
  num,
  project,
  open,
  onToggle,
  statusOptions,
  picFilter,
  onEdit,
  onProjectClick,
  onStatusChange,
  onActionItemsChange,
}: Omit<Props, 'data'> & {
  num: number;
  project: ReleaseData;
  open: boolean;
  onToggle: () => void;
  statusOptions: StatusOption[];
  picFilter: string[];
  onEdit: (t: EditTarget) => void;
}) {
  const allItems = project.actionItems ?? [];
  const picks = new Set(picFilter.map(o => o.trim()));
  const mine = (owner: string) => !picks.size || picks.has(owner.trim());
  const items = picks.size ? allItems.filter(a => mine(a.owner)) : allItems;
  const done = allItems.filter(a => a.done).length;
  const goLives = project.phases.filter(ph => isGoLivePhase(ph) && (ph.end || ph.start));
  const overdue = isOverdue(project);
  const owners = [...new Set(project.phases.map(ph => ph.owner.trim()).filter(Boolean))];

  const ids = new Set(project.phases.map(ph => ph.id));
  const showPhase = (ph: ProjectPhase): boolean =>
    !picks.size || mine(ph.owner) || items.some(a => a.phase === String(ph.id)) || project.phases.some(c => c.parentId === ph.id && showPhase(c));
  const top = project.phases.filter(ph => (ph.parentId == null || !ids.has(ph.parentId)) && showPhase(ph));
  const kidsOf = (id: number) => project.phases.filter(ph => ph.parentId === id && showPhase(ph));
  const other = items.filter(a => !a.phase || !ids.has(Number(a.phase)));

  // Writes always send the full list so filtered-out items are never treated as deleted
  const setItem = (item: ActionItem, status: ActionItemStatus) =>
    onActionItemsChange?.(project, allItems.map(i => (i.id === item.id ? { ...i, status, done: status === 'done' } : i)));

  const renderPhase = (ph: ProjectPhase, label: string, depth: number) => {
    const goLive = isGoLivePhase(ph);
    const days = phaseTreeWorkDays(project.phases, ph, project.actionItems);
    return (
      <div key={ph.id}>
        <div className={clsx('flex items-start gap-2 py-2 pr-1', depth ? 'pl-5' : '')}>
          <span className="flex-none w-7 pt-0.5 text-[11px] tabular-nums text-gray-400">{label}</span>
          {goLive ? <FinishFlag className="flex-none w-3.5 h-4 mt-0.5" /> : <span className={clsx('flex-none w-2.5 h-2.5 mt-1.5 rounded-sm', phaseColor(ph.color).bg)} />}
          <div className="flex-1 min-w-0">
            <div className={clsx('text-[14px] leading-snug break-words', goLive || kidsOf(ph.id).length ? 'font-semibold' : 'font-medium', 'text-gray-900')}>{ph.name}</div>
            <div className="mt-0.5 text-[12px] text-gray-500">
              {range(ph.start, ph.end)}
              {!goLive && days ? ` · ${days} work days` : ''}
              {ph.owner ? ` · ${ph.owner}` : ''}
            </div>
          </div>
          <button type="button" onClick={() => onEdit({ kind: 'phase', project, phase: ph })} className="flex-none p-2 -m-1 text-gray-400 active:text-blue-700" aria-label={`Edit ${ph.name}`}>
            <Pencil className="w-4 h-4" />
          </button>
        </div>
        {items
          .filter(a => a.phase === String(ph.id))
          .map(a => (
            <ItemRow key={a.id} item={a} indent={depth + 1} onStatus={st => setItem(a, st)} onEdit={() => onEdit({ kind: 'item', project, item: a })} />
          ))}
        {kidsOf(ph.id).map((c, j) => renderPhase(c, `${label}.${j + 1}`, depth + 1))}
      </div>
    );
  };

  return (
    <div className={clsx('rounded-2xl bg-white shadow-sm ring-1', overdue ? 'ring-red-200' : 'ring-black/5')}>
      {/* Header */}
      <div className="p-3.5">
        <div className="flex items-start gap-2">
          <span className="flex-none w-6 pt-0.5 text-sm font-bold text-violet-700 tabular-nums">{num}</span>
          <button type="button" onClick={() => onProjectClick?.(project)} className="flex-1 min-w-0 text-left text-[16px] font-bold leading-snug text-[#01082F] break-words">
            {project.name}
          </button>
          <button type="button" onClick={() => onEdit({ kind: 'project', project })} className="flex-none p-2 -m-1.5 text-gray-400 active:text-blue-700" aria-label="Edit project">
            <Pencil className="w-4 h-4" />
          </button>
        </div>
        <div className="mt-2 pl-8 flex flex-wrap items-center gap-2 text-[12px]">
          <StatusPicker
            value={project.status}
            options={statusOptions}
            className={statusColors[project.status] || 'bg-gray-100 text-gray-800 border-gray-200'}
            onChange={onStatusChange ? s => onStatusChange(project, s) : undefined}
          />
          {overdue && <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-bold">LATE</span>}
          {goLives.map(g => (
            <span key={g.id} className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-violet-50 text-violet-900 font-semibold">
              <FinishFlag className="w-3 h-3.5" /> {short(g.end || g.start)}
            </span>
          ))}
        </div>
        <div className="mt-2 pl-8 grid grid-cols-3 gap-2 text-[12px]">
          <Stat label="Dates" value={range(project.firstWorkDate, project.lastWorkDate)} />
          <Stat label="Work days" value={String(projectWorkDays(project) || '–')} />
          <Stat label="PIC" value={owners.join(', ') || '–'} />
        </div>
        {allItems.length > 0 && (
          <div className="mt-3 pl-8">
            <div className="flex justify-between text-[11px] text-gray-500 mb-1">
              <span>Action items</span>
              <span>
                {done}/{allItems.length} done
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden">
              <div className="h-full rounded-full bg-emerald-500" style={{ width: `${(done / allItems.length) * 100}%` }} />
            </div>
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={onToggle}
        className="w-full flex items-center justify-center gap-1 py-2.5 border-t border-gray-100 text-[13px] font-medium text-violet-700 active:bg-violet-50 rounded-b-2xl"
      >
        {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        {open ? 'Hide phases' : `Show ${top.length} phases`}
      </button>

      {open && (
        <div className="px-3 pb-3 divide-y divide-gray-100 border-t border-gray-100">
          {top.map((ph, k) => renderPhase(ph, `${num}.${k + 1}`, 0))}
          {other.length > 0 && (
            <div className="pt-2">
              <div className="py-1 text-[12px] font-semibold text-gray-500">Other action items</div>
              {other.map(a => (
                <ItemRow key={a.id} item={a} indent={0} onStatus={st => setItem(a, st)} onEdit={() => onEdit({ kind: 'item', project, item: a })} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] uppercase tracking-wide text-gray-400">{label}</div>
      <div className="font-semibold text-gray-800 break-words">{value}</div>
    </div>
  );
}

function ItemRow({ item, indent, onStatus, onEdit }: { item: ActionItem; indent: number; onStatus: (s: ActionItemStatus) => void; onEdit: () => void }) {
  const st = ITEM_STATUSES.find(x => x.value === itemStatus(item))!;
  const due = d(item.due);
  const late = !item.done && !!due && due < startOfDay(new Date());
  return (
    <div className="flex items-start gap-2.5 py-2" style={{ paddingLeft: 28 + indent * 20 }}>
      <button
        type="button"
        onClick={() => onStatus(item.done ? 'todo' : 'done')}
        className={clsx(
          'flex-none w-6 h-6 rounded-md border-2 flex items-center justify-center',
          item.done ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-gray-300'
        )}
        aria-label={item.done ? 'Mark as not done' : 'Mark as done'}
      >
        {item.done && <Check className="w-4 h-4" strokeWidth={3} />}
      </button>
      <div className="flex-1 min-w-0">
        <div className={clsx('text-[14px] leading-snug break-words', item.done ? 'text-gray-400 line-through' : 'text-gray-900')}>
          {isGoLivePhase({ name: item.text }) && <FinishFlag className="inline w-3 h-3.5 mr-1 align-[-2px]" />}
          {item.text}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-gray-500">
          <select
            value={st.value}
            onChange={e => onStatus(e.target.value as ActionItemStatus)}
            className={clsx('px-2 py-0.5 rounded-full border text-[12px] font-medium', st.cls)}
          >
            {ITEM_STATUSES.map(x => (
              <option key={x.value} value={x.value}>
                {x.label}
              </option>
            ))}
          </select>
          <span className={late ? 'text-red-700 font-semibold' : ''}>{range(item.start, item.due)}</span>
          {item.owner && <span>· {item.owner}</span>}
        </div>
      </div>
      <button type="button" onClick={onEdit} className="flex-none p-2 -m-1 text-gray-400 active:text-blue-700" aria-label="Edit action item">
        <Pencil className="w-4 h-4" />
      </button>
    </div>
  );
}
