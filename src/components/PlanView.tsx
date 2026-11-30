import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Check, AlertTriangle, GripVertical, ArrowUp, ArrowDown, Plus, Pencil, Presentation } from 'lucide-react';
import { addDays, differenceInCalendarDays, format, isSameDay, isValid, parseISO, startOfDay } from 'date-fns';
import clsx from 'clsx';
import type { ActionItem, ActionItemStatus, ProjectPhase, ReleaseData } from '../types';
import {
  countWorkingDays,
  getGanttTimelineRange,
  isGoLivePhase,
  isNonWorkingDay,
  isOverdue,
  phaseColor,
  projectWorkDays,
  phaseTreeWorkDays,
  sortGanttReleases,
  statusColors,
  newActionItemId,
  toISODate,
} from '../utils';
import type { NewPhase, StatusOption } from '../api';
import { GanttPhaseBar } from './GanttPhaseBar';
import { ActionItemMarker, groupByDue } from './ActionItemMarker';
import { StatusPicker } from './StatusPicker';
import { FinishFlag } from './FinishFlag';
import { EditDialog, type EditTarget } from './EditDialog';
import { ExportDialog } from './ExportDialog';

interface Props {
  data: ReleaseData[];
  statusOptions: StatusOption[];
  onProjectClick?: (release: ReleaseData) => void;
  onPhaseChange?: (release: ReleaseData, phaseId: number, patch: Partial<NewPhase>) => void;
  onStatusChange?: (release: ReleaseData, status: string) => void;
  onActionItemsChange?: (release: ReleaseData, items: ActionItem[]) => void;
  /** Move project `dragId` before/after project `targetId` (same order as the Gantt). */
  onReorder?: (dragId: number, targetId: number, place: 'before' | 'after') => void;
  /** Save name / type / status of a project. */
  onProjectEdit?: (release: ReleaseData, patch: Pick<ReleaseData, 'name' | 'type' | 'status'>) => void;
  onPhaseDelete?: (release: ReleaseData, phaseId: number) => void;
  /** Move an action item to another place: any phase of any project ('' = no phase), before/after another item. */
  onMoveActionItem?: (itemId: string, toProjectId: number, toPhase: string, targetItemId?: string, place?: 'before' | 'after') => void;
  /** Add a new (empty) phase at the end of a project, or a sub-phase under `parent`. */
  onPhaseAdd?: (release: ReleaseData, name: string, parent?: ProjectPhase) => void;
  onProjectDelete?: (release: ReleaseData) => void;
  /** Drag & drop a phase before / after / inside another phase of the same project. */
  onPhaseMoveTo?: (release: ReleaseData, phaseId: number, targetId: number, place: 'before' | 'after' | 'inside') => void;
  /** PIC filter: when set, only phases / sub-phases / action items of these people are listed. */
  picFilter?: string[];
}

// --- Sticky section headers ---
// The table header, each project row and each phase row stick to the top while their rows scroll
// underneath. Their (variable, wrapping) heights are kept in CSS variables so the next level knows
// where to stick: --hdr-h (table header), --proj-h (project row), --ph0-h (top-level phase row).

const observed = new WeakSet<Element>();
/** Keeps CSS variable `name` on `target(el)` equal to `el`'s height. */
function trackHeight(el: HTMLElement | null, name: string, target: (el: HTMLElement) => HTMLElement | null) {
  if (!el || observed.has(el)) return;
  observed.add(el);
  const ro = new ResizeObserver(() => {
    if (!el.isConnected) return ro.disconnect();
    target(el)?.style.setProperty(name, `${el.offsetHeight}px`);
  });
  ro.observe(el);
}
/**
 * Weekend / holiday stripes and the today line as one CSS background, for the opaque sticky rows
 * (project and phase rows) that would otherwise hide the shared stripes layer behind them.
 */
const TimelineBgContext = createContext<string | undefined>(undefined);

const STICKY_PROJECT = 'calc(var(--hdr-h, 70px))';
const STICKY_PHASE = 'calc(var(--hdr-h, 70px) + var(--proj-h, 41px))';
const STICKY_SUB = 'calc(var(--hdr-h, 70px) + var(--proj-h, 41px) + var(--ph0-h, 41px))';

// --- Dragging phases (within a project) ---

interface PhaseDnD {
  drag: { projectId: number; phaseId: number } | null;
  over: { phaseId: number; place: DropPlace } | null;
  start: (projectId: number, phaseId: number) => void;
  setOver: (over: { phaseId: number; place: DropPlace }) => void;
  end: () => void;
  move: (project: ReleaseData, phaseId: number, targetId: number, place: DropPlace) => void;
}
const PhaseDnDContext = createContext<PhaseDnD | null>(null);

// --- Action item status ---

export const ITEM_STATUSES: { value: ActionItemStatus; label: string; cls: string }[] = [
  { value: 'todo', label: 'To do', cls: 'bg-gray-100 text-gray-700 border-gray-300' },
  { value: 'in_progress', label: 'In progress', cls: 'bg-blue-100 text-blue-800 border-blue-300' },
  { value: 'blocked', label: 'Blocked', cls: 'bg-amber-100 text-amber-900 border-amber-300' },
  { value: 'done', label: 'Done', cls: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
];
export const itemStatus = (i: ActionItem): ActionItemStatus => (i.done ? 'done' : i.status && i.status !== 'done' ? i.status : 'todo');

// --- Dragging action items (between phases and projects) ---

type DropPlace = 'before' | 'after' | 'inside';
interface ItemDnD {
  dragId: string | null;
  over: { key: string; place: DropPlace } | null;
  start: (id: string) => void;
  setOver: (over: { key: string; place: DropPlace }) => void;
  end: () => void;
}
const ItemDnDContext = createContext<ItemDnD | null>(null);

const DROP_CLASS: Record<DropPlace, string> = {
  before: 'shadow-[inset_0_3px_0_#2563eb]',
  after: 'shadow-[inset_0_-3px_0_#2563eb]',
  inside: 'ring-2 ring-inset ring-blue-500',
};

/**
 * Makes a row a drop target while an action item is being dragged. `split` rows (items) drop
 * before/after themselves by the cursor's half; others (phase, "no phase") take the item inside.
 */
function useItemDrop(key: string, split: boolean, onDrop: (place: DropPlace) => void) {
  const dnd = useContext(ItemDnDContext);
  if (!dnd?.dragId) return { props: {}, className: '' };
  const placeOf = (e: DragEvent<HTMLElement>): DropPlace => {
    if (!split) return 'inside';
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2 ? 'before' : 'after';
  };
  return {
    props: {
      onDragOver: (e: DragEvent<HTMLElement>) => {
        e.preventDefault();
        e.stopPropagation();
        const place = placeOf(e);
        if (dnd.over?.key !== key || dnd.over.place !== place) dnd.setOver({ key, place });
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        e.preventDefault();
        e.stopPropagation();
        onDrop(placeOf(e));
        dnd.end();
      },
    },
    className: dnd.over?.key === key ? DROP_CLASS[dnd.over.place] : '',
  };
}

/** Pencil shown when the row is hovered; opens the edit dialog. */
function EditButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      title={label}
      onClick={e => {
        e.stopPropagation();
        onClick();
      }}
      className="flex-none p-1 rounded-md text-gray-500 hover:text-blue-700 hover:bg-blue-100"
    >
      <Pencil className="w-3.5 h-3.5" />
    </button>
  );
}

/** Row actions float over the right edge of the name cell on hover, so they never squeeze the text. */
const HOVER_TOOLS = 'absolute right-1 top-1 hidden items-center gap-0.5 rounded-md bg-white/95 shadow-sm ring-1 ring-gray-200 px-0.5 z-10';

// Sheet-style plan of every project: one table (# / name / PIC / dates / work days / MD) next to a
// day-by-day timeline. Large type and plain labels so anyone can read it.
const DAY = 28;
const ROW = 'min-h-10';
const COLS = 'grid grid-cols-[48px_minmax(0,1fr)_112px_104px_72px_72px_52px]';
/** The table never takes more than half the screen. */
const LEFT_W_CSS = 'min(50vw, 860px)';
const LEFT_W = 'var(--left-w)';

const d = (s?: string) => {
  if (!s) return null;
  const x = parseISO(s);
  return isValid(x) ? x : null;
};
const fmt = (s?: string) => {
  const x = d(s);
  return x ? format(x, 'dd/MM/yy') : '–';
};

export function PlanView({
  data,
  statusOptions,
  onProjectClick,
  onPhaseChange,
  onStatusChange,
  onActionItemsChange,
  onReorder,
  onProjectEdit,
  onPhaseDelete,
  onMoveActionItem,
  onPhaseAdd,
  onProjectDelete,
  onPhaseMoveTo,
  picFilter = [],
}: Props) {
  const [phaseDrag, setPhaseDrag] = useState<PhaseDnD['drag']>(null);
  const [phaseOver, setPhaseOver] = useState<PhaseDnD['over']>(null);
  const phaseDnd: PhaseDnD | null = onPhaseMoveTo
    ? {
        drag: phaseDrag,
        over: phaseOver,
        start: (projectId, phaseId) => setPhaseDrag({ projectId, phaseId }),
        setOver: setPhaseOver,
        end: () => {
          setPhaseDrag(null);
          setPhaseOver(null);
        },
        move: onPhaseMoveTo,
      }
    : null;
  const [editing, setEditing] = useState<EditTarget | null>(null);
  const [exporting, setExporting] = useState<ReleaseData | null>(null);
  const [itemDrag, setItemDrag] = useState<string | null>(null);
  const [itemOver, setItemOver] = useState<ItemDnD['over']>(null);
  const dnd: ItemDnD | null = onMoveActionItem
    ? {
        dragId: itemDrag,
        over: itemOver,
        start: setItemDrag,
        setOver: setItemOver,
        end: () => {
          setItemDrag(null);
          setItemOver(null);
        },
      }
    : null;
  const projects = useMemo(() => sortGanttReleases(data), [data]);
  const today = startOfDay(new Date());
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  /** Phases (and sub-phases) whose rows below them are hidden. */
  const [collapsedPhases, setCollapsedPhases] = useState<Set<number>>(new Set());
  const togglePhase = (id: number) =>
    setCollapsedPhases(s => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const toggle = (id: number) =>
    setCollapsed(s => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const { startDate, endDate } = useMemo(() => getGanttTimelineRange(projects), [projects]);
  const days = useMemo(
    () => Array.from({ length: differenceInCalendarDays(endDate, startDate) + 1 }, (_, i) => addDays(startDate, i)),
    [startDate, endDate]
  );
  const months = useMemo(() => {
    const out: { label: string; count: number }[] = [];
    for (const day of days) {
      const label = format(day, 'MMMM yyyy');
      if (out.at(-1)?.label === label) out.at(-1)!.count++;
      else out.push({ label, count: 1 });
    }
    return out;
  }, [days]);
  const timelineW = days.length * DAY;
  const x = (date: Date) => differenceInCalendarDays(date, startDate) * DAY;
  const todayX = x(today);
  const timelineBg = useMemo(() => {
    const stops: string[] = [];
    const off = 'rgba(226,232,240,0.8)';
    days.forEach((day, i) => {
      if (isNonWorkingDay(day)) stops.push(`transparent ${i * DAY}px`, `${off} ${i * DAY}px`, `${off} ${(i + 1) * DAY}px`, `transparent ${(i + 1) * DAY}px`);
    });
    const line = todayX + DAY / 2 - 1;
    const todayLine = `linear-gradient(to right, transparent ${line}px, #ef4444 ${line}px, #ef4444 ${line + 2}px, transparent ${line + 2}px)`;
    return stops.length ? `${todayLine}, linear-gradient(to right, ${stops.join(', ')})` : todayLine;
  }, [days, todayX]);

  // Open with today near the left edge of the timeline
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = Math.max(0, todayX - 7 * DAY);
  }, [todayX]);

  const lateCount = projects.filter(isOverdue).length;

  // Project drag & drop (starts only from the grip, so text and bars stay clickable)
  const [armedId, setArmedId] = useState<number | null>(null);
  const [dragId, setDragId] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<{ id: number; place: 'before' | 'after' } | null>(null);
  const endDrag = () => {
    setArmedId(null);
    setDragId(null);
    setDropAt(null);
  };

  return (
    <div
      className="flex-1 min-h-0 flex flex-col bg-white text-[13px] text-gray-900"
      style={{ '--left-w': LEFT_W_CSS } as React.CSSProperties}
    >
      {/* Toolbar: legend + expand/collapse */}
      <div className="flex-none border-b border-gray-200 px-6 py-2.5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-gray-600">
        <span>
          <b className="text-gray-900">{projects.length}</b> projects
        </span>
        {lateCount > 0 && (
          <span className="flex items-center gap-1 text-red-700 font-medium">
            <AlertTriangle className="w-4 h-4" /> {lateCount} past Go-live
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <FinishFlag className="w-4 h-5" /> Go-live
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-4 h-3 rounded-sm bg-slate-700" /> Weekend / holiday
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-0.5 h-4 bg-red-500" /> Today
        </span>
        <span className="text-gray-400">Drag a bar to change its dates · click a project name for details</span>
        <div className="ml-auto flex gap-1">
          <button type="button" onClick={() => {
              setCollapsed(new Set());
              setCollapsedPhases(new Set());
            }} className="px-2.5 py-1 rounded-md hover:bg-gray-100 text-gray-700">
            Expand all
          </button>
          <button
            type="button"
            onClick={() => setCollapsed(new Set(projects.map(p => p.id)))}
            className="px-2.5 py-1 rounded-md hover:bg-gray-100 text-gray-700"
          >
            Collapse all
          </button>
        </div>
      </div>

      <TimelineBgContext.Provider value={timelineBg}>
      <ItemDnDContext.Provider value={dnd}>
      <PhaseDnDContext.Provider value={phaseDnd}>
      <div ref={scroller} className="flex-1 min-h-0 overflow-auto">
        <div className="relative" style={{ width: `calc(${LEFT_W} + ${timelineW}px)` }}>
          {/* Header */}
          <div
            ref={el => trackHeight(el, '--hdr-h', e => e.parentElement)}
            className="sticky top-0 z-30 flex bg-white border-b-2 border-gray-300 shadow-sm"
          >
            <div
              className={clsx(COLS, 'sticky left-0 z-40 bg-gray-100 border-r-2 border-gray-300 items-end text-xs font-semibold text-gray-700')}
              style={{ width: LEFT_W }}
            >
              <span className="px-2 py-2">#</span>
              <span className="px-2 py-2">Project / Phase</span>
              <span className="px-2 py-2">Status</span>
              <span className="px-2 py-2">Who (PIC)</span>
              <span className="px-2 py-2">Start</span>
              <span className="px-2 py-2">End</span>
              <span className="px-2 py-2 text-center leading-tight">Work days</span>
            </div>
            <div style={{ width: timelineW }}>
              <div className="flex h-7 border-b border-gray-200">
                {months.map(m => (
                  <div
                    key={m.label}
                    className="flex-none text-sm font-semibold text-gray-800 border-r border-gray-300 flex items-center whitespace-nowrap"
                    style={{ width: m.count * DAY }}
                  >
                    {/* Sticks just right of the table while its month is on screen */}
                    <span className="sticky px-2 bg-white" style={{ left: `calc(${LEFT_W} + 4px)` }}>
                      {m.label}
                    </span>
                  </div>
                ))}
              </div>
              <div className="flex">
                {days.map(day => {
                  const off = isNonWorkingDay(day);
                  const isToday = isSameDay(day, today);
                  return (
                    <div
                      key={day.toISOString()}
                      className={clsx(
                        'flex-none flex flex-col items-center py-0.5 border-r border-gray-200 leading-tight',
                        off && 'bg-slate-700 text-white',
                        isToday && 'bg-red-500 text-white font-bold'
                      )}
                      style={{ width: DAY }}
                    >
                      <span className="text-[11px]">{format(day, 'EEEEE')}</span>
                      <span className="text-[13px] font-semibold tabular-nums">{format(day, 'd')}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Weekend / holiday columns and the today line, behind the rows */}
          <div className="absolute pointer-events-none z-[1]" style={{ left: LEFT_W, top: 0, bottom: 0, width: timelineW }}>
            {days.map((day, i) =>
              isNonWorkingDay(day) ? <div key={i} className="absolute top-0 bottom-0 bg-slate-200/80" style={{ left: i * DAY, width: DAY }} /> : null
            )}
            <div className="absolute top-0 bottom-0 w-0.5 bg-red-500 z-10" style={{ left: todayX + DAY / 2 - 1 }} />
          </div>

          {projects.length === 0 && (
            <div className="sticky left-0 px-6 py-10 text-gray-500" style={{ width: LEFT_W }}>
              No projects match the filters.
            </div>
          )}

          {projects.map((project, i) => (
            <ProjectBlock
              key={project.id}
              num={i + 1}
              move={
                onReorder
                  ? {
                      armed: armedId === project.id,
                      dragging: dragId === project.id,
                      indicator: dragId !== null && dragId !== project.id && dropAt?.id === project.id ? dropAt.place : null,
                      onArm: () => setArmedId(project.id),
                      onDisarm: () => dragId === null && setArmedId(null),
                      onDragStart: () => setDragId(project.id),
                      onDragOver: place => dragId !== null && setDropAt({ id: project.id, place }),
                      onDrop: () => {
                        if (dragId !== null && dropAt && dragId !== dropAt.id) onReorder(dragId, dropAt.id, dropAt.place);
                        endDrag();
                      },
                      onDragEnd: endDrag,
                      onUp: i > 0 ? () => onReorder(project.id, projects[i - 1].id, 'before') : undefined,
                      onDown: i < projects.length - 1 ? () => onReorder(project.id, projects[i + 1].id, 'after') : undefined,
                    }
                  : undefined
              }
              project={project}
              collapsed={collapsed.has(project.id)}
              onToggle={() => toggle(project.id)}
              collapsedPhases={collapsedPhases}
              picFilter={picFilter}
              onTogglePhase={togglePhase}
              today={today}
              startDate={startDate}
              timelineW={timelineW}
              x={x}
              statusOptions={statusOptions}
              onProjectClick={onProjectClick}
              onPhaseChange={onPhaseChange}
              onStatusChange={onStatusChange}
              onActionItemsChange={onActionItemsChange}
              onEdit={setEditing}
              onExport={setExporting}
              onMoveActionItem={onMoveActionItem}
              onPhaseAdd={onPhaseAdd}
            />
          ))}
          <div className="h-16 sticky left-0 z-[25] shadow-[0_-1px_0_#e5e7eb] bg-white border-r-2 border-gray-300" style={{ width: LEFT_W }} />
        </div>
      </div>

      </PhaseDnDContext.Provider>
      </ItemDnDContext.Provider>
      </TimelineBgContext.Provider>

      {exporting && <ExportDialog project={exporting} onClose={() => setExporting(null)} />}

      {editing && (
        <EditDialog
          target={editing}
          statusOptions={statusOptions}
          onSaveProject={(project, patch) => onProjectEdit?.(project, patch)}
          onSavePhase={(project, phaseId, patch) => onPhaseChange?.(project, phaseId, patch)}
          onDeletePhase={onPhaseDelete}
          onDeleteProject={onProjectDelete}
          onSaveItem={(project, item) =>
            onActionItemsChange?.(project, (project.actionItems ?? []).map(i => (i.id === item.id ? item : i)))
          }
          onDeleteItem={(project, id) => onActionItemsChange?.(project, (project.actionItems ?? []).filter(i => i.id !== id))}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

interface Move {
  armed: boolean;
  dragging: boolean;
  indicator: 'before' | 'after' | null;
  onArm: () => void;
  onDisarm: () => void;
  onDragStart: () => void;
  onDragOver: (place: 'before' | 'after') => void;
  onDrop: () => void;
  onDragEnd: () => void;
  onUp?: () => void;
  onDown?: () => void;
}

interface BlockProps {
  num: number;
  move?: Move;
  project: ReleaseData;
  collapsed: boolean;
  collapsedPhases: Set<number>;
  picFilter: string[];
  onTogglePhase: (id: number) => void;
  onToggle: () => void;
  today: Date;
  startDate: Date;
  timelineW: number;
  x: (d: Date) => number;
  statusOptions: StatusOption[];
  onProjectClick?: Props['onProjectClick'];
  onPhaseChange?: Props['onPhaseChange'];
  onStatusChange?: Props['onStatusChange'];
  onActionItemsChange?: Props['onActionItemsChange'];
  onEdit?: (target: EditTarget) => void;
  onExport?: (project: ReleaseData) => void;
  onMoveActionItem?: Props['onMoveActionItem'];
  onPhaseAdd?: Props['onPhaseAdd'];
}

/** One project: a header row (like "Phase 1 · Designing" in the sheet), its phases, and their action items. */
function ProjectBlock({
  num,
  move,
  project,
  collapsed,
  collapsedPhases,
  picFilter,
  onTogglePhase,
  onToggle,
  today,
  startDate,
  timelineW,
  x,
  statusOptions,
  onProjectClick,
  onPhaseChange,
  onStatusChange,
  onActionItemsChange,
  onEdit,
  onExport,
  onMoveActionItem,
  onPhaseAdd,
}: BlockProps) {
  const [addingPhase, setAddingPhase] = useState(false);
  /** Parent phase whose "new sub-phase" field is open. */
  const [addingSub, setAddingSub] = useState<number | null>(null);
  const allItems = project.actionItems ?? [];
  const timelineBg = useContext(TimelineBgContext);
  // PIC filter: keep that person's action items, and phases they own or that lead to their work
  const picks = new Set(picFilter.map(o => o.trim()));
  const mine = (owner: string) => !picks.size || picks.has(owner.trim());
  const items = picks.size ? allItems.filter(a => mine(a.owner)) : allItems;
  const showPhase = (ph: ProjectPhase): boolean =>
    !picks.size ||
    mine(ph.owner) ||
    items.some(a => a.phase === String(ph.id)) ||
    project.phases.some(c => c.parentId === ph.id && showPhase(c));
  const phaseIds = new Set(project.phases.map(p => String(p.id)));
  const otherItems = items.filter(a => !a.phase || !phaseIds.has(a.phase));
  const overdue = isOverdue(project);
  const first = d(project.firstWorkDate);
  const last = d(project.lastWorkDate);
  // Every Go-live in the project (phases and sub-phases), one flag per day
  const goLives = (() => {
    const byDay = new Map<string, { date: Date; names: string[] }>();
    for (const ph of project.phases) {
      if (!isGoLivePhase(ph)) continue;
      const day = d(ph.end || ph.start);
      if (!day) continue;
      const parent = ph.parentId != null ? project.phases.find(x => x.id === ph.parentId) : undefined;
      const key = toISODate(day);
      const entry = byDay.get(key) ?? { date: day, names: [] };
      entry.names.push(parent ? `${parent.name} › ${ph.name}` : ph.name);
      byDay.set(key, entry);
    }
    return [...byDay.values()].sort((a, b) => +a.date - +b.date);
  })();

  // What the project is waiting on: the next open action item (earliest due first, undated last),
  // or — when none is open — the phase running today.
  const open = items.filter(a => !a.done).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  const next = open[0];
  const runningPhase = project.phases.find(p => {
    const s = d(p.start), e = d(p.end);
    return !isGoLivePhase(p) && !!s && !!e && s <= today && today <= e;
  });
  const focus = next
    ? { kind: 'action' as const, text: next.text, pic: next.owner, due: next.due, late: !!d(next.due) && d(next.due)! < today }
    : runningPhase
      ? { kind: 'phase' as const, text: `${runningPhase.name} in progress`, pic: runningPhase.owner, due: runningPhase.end, late: false }
      : null;

  // Action item markers on the project's own row; hovering one shows what, who and when
  const dayGroups = groupByDue(items);

  const setItemStatus = (item: ActionItem, status: ActionItemStatus) =>
    onActionItemsChange?.(project, allItems.map(i => (i.id === item.id ? { ...i, status, done: status === 'done' } : i)));
  const toggleDone = (item: ActionItem) => setItemStatus(item, item.done ? 'todo' : 'done');
  const dndCtx = useContext(ItemDnDContext);
  const dragIdRef = () => dndCtx?.dragId ?? null;
  /** Where the "new action item" row is open: a phase id, '' for no phase, or null. */
  const [adding, setAddingTo] = useState<string | null>(null);
  const setAdding = (v: boolean) => setAddingTo(v ? '' : null);
  const noPhaseDrop = useItemDrop(`nophase:${project.id}`, false, () => {
    const id = dragIdRef();
    if (id) onMoveActionItem?.(id, project.id, '');
  });
  // Phases as a tree: top-level phases, each followed by its sub-phases (numbered 1.3.1, 1.3.2 …)
  const phaseIdSet = new Set(project.phases.map(p => p.id));
  // Numbers come from the full list, so a PIC filter doesn't renumber what's left
  const allTop = project.phases.filter(p => p.parentId == null || !phaseIdSet.has(p.parentId));
  const topPhases = allTop.filter(showPhase);
  const allChildrenOf = (id: number) => project.phases.filter(p => p.parentId === id);
  const childrenOf = (id: number) => allChildrenOf(id).filter(showPhase);
  const renderPhase = (phase: ProjectPhase, label: string, depth: number): ReactNode => {
    const kids = childrenOf(phase.id);
    const phaseItems = items.filter(a => a.phase === String(phase.id));
    const folded = collapsedPhases.has(phase.id);
    const expand = () => folded && onTogglePhase(phase.id);
    return (
      // A block per phase so its sticky row stays inside its own section
      <div key={phase.id}>
        <PhaseLine
          project={project}
          phase={phase}
          num={label}
          depth={depth}
          stickyTop={depth === 0 ? STICKY_PHASE : STICKY_SUB}
          rowRef={depth === 0 ? el => trackHeight(el, '--ph0-h', e => e.parentElement) : undefined}
          fold={
            kids.length || phaseItems.length
              ? { folded, hidden: kids.length + phaseItems.length, onToggle: () => onTogglePhase(phase.id) }
              : undefined
          }
          hasChildren={kids.length > 0}
          workDays={phaseTreeWorkDays(project.phases, phase, project.actionItems)}
          startDate={startDate}
          timelineW={timelineW}
          onPhaseChange={onPhaseChange}
          onEdit={onEdit ? () => onEdit({ kind: 'phase', project, phase }) : undefined}
          onAddItem={
            onActionItemsChange
              ? () => {
                  expand();
                  setAddingTo(String(phase.id));
                }
              : undefined
          }
          onAddSub={
            onPhaseAdd && depth === 0 && !isGoLivePhase(phase)
              ? () => {
                  expand();
                  setAddingSub(phase.id);
                }
              : undefined
          }
          onDropItem={onMoveActionItem ? id => onMoveActionItem(id, project.id, String(phase.id)) : undefined}
        />
        {newItemFor(String(phase.id))}
        {!folded &&
          phaseItems.map(item => (
            <ItemLine
              key={item.id}
              item={item}
              indent={depth}
              today={today}
              startDate={startDate}
              timelineW={timelineW}
              onToggleDone={onActionItemsChange ? () => toggleDone(item) : undefined}
              onStatus={onActionItemsChange ? st => setItemStatus(item, st) : undefined}
              onEdit={onEdit ? () => onEdit({ kind: 'item', project, item }) : undefined}
              onDropItem={onMoveActionItem ? (id, place) => onMoveActionItem(id, project.id, item.phase ?? '', item.id, place) : undefined}
            />
          ))}
        {!folded && kids.map(c => renderPhase(c, `${label}.${allChildrenOf(phase.id).indexOf(c) + 1}`, depth + 1))}
        {addingSub === phase.id && onPhaseAdd && (
          <div className="relative z-[2] flex border-b border-gray-200 min-h-9">
            <div
              className={clsx(COLS, 'sticky left-0 z-[25] py-1 shadow-[0_1px_0_#e5e7eb,0_-1px_0_#e5e7eb] bg-white border-r-2 border-gray-300 items-center')}
              style={{ width: LEFT_W }}
            >
              <span />
              <span className="pr-2 pl-7" style={{ gridColumn: 'span 3' }}>
                <PhaseNameInput
                  placeholder={`Sub-phase of ${phase.name} — press Enter`}
                  onDone={name => {
                    setAddingSub(null);
                    if (name) onPhaseAdd(project, name, phase);
                  }}
                />
              </span>
            </div>
            <div style={{ width: timelineW }} />
          </div>
        )}
      </div>
    );
  };

  const newItemFor = (phase: string) =>
    adding === phase && onActionItemsChange ? (
      <NewItemLine
        timelineW={timelineW}
        onCancel={() => setAddingTo(null)}
        onSave={fields => {
          onActionItemsChange(project, [...allItems, { id: newActionItemId(), done: false, phase, ...fields }]);
          setAddingTo(null);
        }}
      />
    ) : null;
  return (
    <div
      draggable={move?.armed}
      onDragStart={e => {
        if (!move?.armed) return;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(project.id));
        move.onDragStart();
      }}
      onDragOver={
        move
          ? e => {
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              move.onDragOver(e.clientY < r.top + r.height / 2 ? 'before' : 'after');
            }
          : undefined
      }
      onDrop={
        move
          ? e => {
              e.preventDefault();
              move.onDrop();
            }
          : undefined
      }
      onDragEnd={move?.onDragEnd}
      className={clsx(
        'relative',
        move?.dragging && 'opacity-40',
        move?.indicator === 'before' && 'shadow-[inset_0_4px_0_#2563eb]',
        move?.indicator === 'after' && 'shadow-[inset_0_-4px_0_#2563eb]'
      )}
    >
      {/* Project header row */}
      <div
        ref={el => trackHeight(el, '--proj-h', e => e.parentElement)}
        className={clsx('sticky z-[22] flex border-y border-violet-200 bg-violet-50 group/proj', ROW)}
        style={{ top: STICKY_PROJECT }}
      >
        <div className={clsx(COLS, 'sticky left-0 z-[25] py-1 shadow-[0_1px_0_#e5e7eb,0_-1px_0_#e5e7eb] bg-violet-100 border-r-2 border-gray-300 items-center')} style={{ width: LEFT_W }}>
          <span className="flex items-center gap-0.5 pl-1 font-bold text-violet-900 tabular-nums">
            {move && (
              <span
                title="Drag to move this project up or down"
                onMouseDown={move.onArm}
                onMouseUp={move.onDisarm}
                className="flex-none p-0.5 rounded text-violet-400 hover:text-violet-900 hover:bg-violet-200 cursor-grab active:cursor-grabbing"
              >
                <GripVertical className="w-4 h-4" />
              </span>
            )}
            {num}
          </span>
          <div className="relative flex items-start gap-1.5 px-2 min-w-0">
            <button
              type="button"
              onClick={onToggle}
              className="flex-none p-0.5 rounded text-violet-900 hover:bg-violet-200"
              title={collapsed ? 'Show phases' : 'Hide phases'}
            >
              {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            <div className="min-w-0 leading-snug">
              <button
                type="button"
                onClick={() => onProjectClick?.(project)}
                className="font-bold text-violet-950 break-words hover:underline text-left"
              >
                {project.name}
              </button>
              {overdue && <span className="ml-1.5 inline-block px-1.5 rounded text-xs font-bold bg-red-100 text-red-700">LATE</span>}
            </div>
            {(onEdit || move || onExport) && (
              <span className={clsx(HOVER_TOOLS, 'group-hover/proj:flex')}>
                {onEdit && <EditButton label="Edit project" onClick={() => onEdit({ kind: 'project', project })} />}
                {onExport && (
                  <button
                    type="button"
                    title="Export timeline slide (.pptx)"
                    onClick={() => onExport(project)}
                    className="p-1 rounded-md text-gray-500 hover:text-blue-700 hover:bg-blue-100"
                  >
                    <Presentation className="w-3.5 h-3.5" />
                  </button>
                )}
                {move && (
                  <>
                    <button
                      type="button"
                      title="Move up"
                      disabled={!move.onUp}
                      onClick={move.onUp}
                      className="p-1 rounded text-violet-800 hover:bg-violet-100 disabled:opacity-30 disabled:hover:bg-transparent"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      title="Move down"
                      disabled={!move.onDown}
                      onClick={move.onDown}
                      className="p-1 rounded text-violet-800 hover:bg-violet-100 disabled:opacity-30 disabled:hover:bg-transparent"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </button>
                  </>
                )}
              </span>
            )}
          </div>
          <span className="px-2 text-xs">
            <StatusPicker
              value={project.status}
              options={statusOptions}
              className={statusColors[project.status] || 'bg-gray-100 text-gray-800 border-gray-200'}
              onChange={onStatusChange ? status => onStatusChange(project, status) : undefined}
            />
          </span>
          <span
            className={clsx('px-2 break-words font-semibold', focus?.late ? 'text-red-700' : 'text-gray-900')}
            title={focus?.pic ? `PIC: ${focus.pic}` : undefined}
          >
            {focus?.pic || ''}
          </span>
          <span className="px-2 tabular-nums whitespace-nowrap text-sm text-gray-700">{fmt(project.firstWorkDate)}</span>
          <span className="px-2 tabular-nums whitespace-nowrap text-sm text-gray-700">{fmt(project.lastWorkDate)}</span>
          {/* Work days of the whole project = sum of its phases (same as the detail modal) */}
          <span className="px-2 text-center tabular-nums font-bold">{projectWorkDays(project) || '–'}</span>
        </div>
        <div className="relative" style={{ width: timelineW, backgroundImage: timelineBg }}>
          {first && last && (
            <div
              className="absolute top-1/2 -translate-y-1/2 z-[2] h-2.5 rounded-full bg-violet-300"
              style={{ left: x(first), width: (differenceInCalendarDays(last, first) + 1) * DAY }}
            />
          )}
          {dayGroups.map(g => (
            <ActionItemMarker
              key={g.due}
              due={g.due}
              items={g.items}
              timelineStartDate={startDate}
              dayWidth={DAY}
              hideDate
              onClick={collapsed ? onToggle : undefined}
            />
          ))}
          {goLives.map(g => (
            <div
              key={g.date.toISOString()}
              className="absolute top-1/2 -translate-y-[70%] z-10 flex items-start gap-1"
              style={{ left: x(g.date) + DAY / 2 - 4 }}
              title={`Go-live ${format(g.date, 'd MMM yyyy')}\n${g.names.join('\n')}`}
            >
              <FinishFlag className="w-5 h-6" />
              <span
                className={clsx(
                  'text-xs font-bold whitespace-nowrap leading-tight',
                  overdue && toISODate(g.date) === project.releaseDate ? 'text-red-700' : 'text-gray-800'
                )}
              >
                Go-live
                <br />
                <span className="font-semibold text-gray-500">{format(g.date, 'd MMM yy')}</span>
              </span>
            </div>
          ))}
        </div>
      </div>

      {!collapsed && (
        <>
          {topPhases.map(phase => renderPhase(phase, `${num}.${allTop.indexOf(phase) + 1}`, 0))}
          {onPhaseAdd && (
            <div className="relative z-[2] flex border-b border-gray-200 min-h-9">
              <div
                className={clsx(COLS, 'sticky left-0 z-[25] py-1 shadow-[0_1px_0_#e5e7eb,0_-1px_0_#e5e7eb] bg-white border-r-2 border-gray-300 items-center')}
                style={{ width: LEFT_W }}
              >
                <span />
                <span className="px-2 flex items-center gap-2" style={{ gridColumn: 'span 3' }}>
                  {addingPhase ? (
                    <PhaseNameInput
                      onDone={name => {
                        setAddingPhase(false);
                        if (name) onPhaseAdd(project, name);
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAddingPhase(true)}
                      className="flex items-center gap-1 px-2 py-0.5 -ml-2 rounded-md text-sm font-medium text-violet-700 hover:bg-violet-50"
                    >
                      <Plus className="w-4 h-4" /> Add phase
                    </button>
                  )}
                </span>
              </div>
              <div style={{ width: timelineW }} />
            </div>
          )}
          {(otherItems.length > 0 || onActionItemsChange) && (
            <>
              <div className={clsx('relative z-[2] flex border-b border-gray-200 bg-gray-50 min-h-9', noPhaseDrop.className)} {...noPhaseDrop.props}>
                <div
                  className={clsx(COLS, 'sticky left-0 z-[25] py-1 shadow-[0_1px_0_#e5e7eb,0_-1px_0_#e5e7eb] bg-gray-50 border-r-2 border-gray-300 items-center text-sm font-semibold text-gray-600')}
                  style={{ width: LEFT_W }}
                >
                  <span />
                  <span className="px-2 flex items-center gap-3 whitespace-nowrap">
                    {otherItems.length > 0 ? 'Other action items' : 'Action items (no phase)'}
                    {onActionItemsChange && adding !== '' && (
                      <button
                        type="button"
                        onClick={() => setAdding(true)}
                        className="flex items-center gap-1 px-2 py-0.5 rounded-md text-blue-700 font-medium hover:bg-blue-50"
                      >
                        <Plus className="w-4 h-4" /> Add action item
                      </button>
                    )}
                  </span>
                </div>
                <div style={{ width: timelineW }} />
              </div>
              {newItemFor('')}
              {otherItems.map(item => (
                <ItemLine
                  key={item.id}
                  item={item}
                  today={today}
                  startDate={startDate}
                  timelineW={timelineW}
                  onToggleDone={onActionItemsChange ? () => toggleDone(item) : undefined}
                    onStatus={onActionItemsChange ? st => setItemStatus(item, st) : undefined}
                  onEdit={onEdit ? () => onEdit({ kind: 'item', project, item }) : undefined}
                  onDropItem={onMoveActionItem ? (id, place) => onMoveActionItem(id, project.id, '', item.id, place) : undefined}
                />
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}

function PhaseLine({
  project,
  phase,
  num,
  depth = 0,
  stickyTop,
  rowRef,
  fold,
  hasChildren = false,
  workDays: totalDays,
  startDate,
  timelineW,
  onPhaseChange,
  onEdit,
  onAddItem,
  onAddSub,
  onDropItem,
}: {
  project: ReleaseData;
  phase: ProjectPhase;
  num: string;
  depth?: number;
  /** Sticks the row at this offset from the top while its section scrolls. */
  stickyTop?: string;
  rowRef?: (el: HTMLDivElement | null) => void;
  /** Present when the phase has sub-phases or action items to show / hide. */
  fold?: { folded: boolean; hidden: number; onToggle: () => void };
  /** Dates come from the sub-phases: bar is read-only. */
  hasChildren?: boolean;
  workDays?: number;
  startDate: Date;
  timelineW: number;
  onPhaseChange?: Props['onPhaseChange'];
  onEdit?: () => void;
  onAddItem?: () => void;
  onAddSub?: () => void;
  onDropItem?: (itemId: string) => void;
}) {
  const dnd = useContext(ItemDnDContext);
  const drop = useItemDrop(`phase:${phase.id}`, false, () => dnd?.dragId && onDropItem?.(dnd.dragId));
  const goLive = isGoLivePhase(phase);
  const timelineBg = useContext(TimelineBgContext);

  // Phase drag & drop: top/bottom of a row = before/after it, middle of a top-level phase = become its sub-phase
  const pdnd = useContext(PhaseDnDContext);
  const pd = pdnd?.drag;
  const isTarget = !!pd && pd.projectId === project.id && pd.phaseId !== phase.id;
  const movingHasKids = !!pd && project.phases.some(p => p.parentId === pd.phaseId);
  const allowInside = isTarget && depth === 0 && !goLive && !movingHasKids;
  const blocked = isTarget && movingHasKids && phase.parentId != null; // a parent can't go between sub-phases
  const phasePlace = (e: DragEvent<HTMLElement>): DropPlace => {
    const r = e.currentTarget.getBoundingClientRect();
    const rel = (e.clientY - r.top) / r.height;
    if (allowInside && rel > 0.3 && rel < 0.7) return 'inside';
    return rel < 0.5 ? 'before' : 'after';
  };
  const phaseDrop =
    pdnd && isTarget && !blocked
      ? {
          onDragOver: (e: DragEvent<HTMLElement>) => {
            e.preventDefault();
            e.stopPropagation();
            const place = phasePlace(e);
            if (pdnd.over?.phaseId !== phase.id || pdnd.over.place !== place) pdnd.setOver({ phaseId: phase.id, place });
          },
          onDrop: (e: DragEvent<HTMLElement>) => {
            e.preventDefault();
            e.stopPropagation();
            pdnd.move(project, pd!.phaseId, phase.id, phasePlace(e));
            pdnd.end();
          },
        }
      : {};
  const phaseDropClass = pdnd?.over?.phaseId === phase.id && isTarget ? DROP_CLASS[pdnd.over.place] : '';
  const color = phaseColor(phase.color);
  const workDays = totalDays ?? countWorkingDays(phase.start || phase.end, phase.end || phase.start);
  // Dates from sub-phases or action items are shown, not stored: that bar is read-only and faded
  const derived = hasChildren || !!phase.derivedDates;
  const canCreate = !!onPhaseChange && !derived && !phase.start && !phase.end;
  const editBar = onPhaseChange && !derived;
  return (
    <div
      ref={rowRef}
      style={stickyTop ? { top: stickyTop } : undefined}
      className={clsx(
        'flex border-b border-gray-200 group/row',
        ROW,
        stickyTop && (depth ? 'sticky z-[20]' : 'sticky z-[21]'),
        goLive ? 'bg-emerald-50' : 'bg-white',
        onDropItem && drop.className,
        phaseDropClass,
        pd?.phaseId === phase.id && 'opacity-40'
      )}
      {...(onDropItem ? drop.props : {})}
      {...phaseDrop}
    >
      <div
        className={clsx(COLS, 'sticky left-0 z-[25] py-1 shadow-[0_1px_0_#e5e7eb,0_-1px_0_#e5e7eb] border-r-2 border-gray-300 items-center', goLive ? 'bg-emerald-50' : 'bg-white')}
        style={{ width: LEFT_W }}
      >
        <span className="px-2 tabular-nums whitespace-nowrap text-gray-600">{num}</span>
        <span className="relative flex items-center gap-1.5 px-2 min-w-0" style={{ paddingLeft: 4 + depth * 20 }}>
          {pdnd && (
            <span
              draggable
              onDragStart={e => {
                e.stopPropagation();
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', `phase:${phase.id}`);
                pdnd.start(project.id, phase.id);
              }}
              onDragEnd={() => pdnd.end()}
              title="Drag to move this phase (drop in the middle of a phase to make it a sub-phase)"
              className="flex-none -ml-1 text-gray-300 hover:text-gray-700 cursor-grab active:cursor-grabbing opacity-0 group-hover/row:opacity-100"
            >
              <GripVertical className="w-3.5 h-3.5" />
            </span>
          )}
          {fold ? (
            <button
              type="button"
              onClick={fold.onToggle}
              title={fold.folded ? 'Show sub-phases and action items' : 'Hide sub-phases and action items'}
              className="flex-none p-0.5 rounded text-gray-500 hover:text-gray-900 hover:bg-gray-200"
            >
              {fold.folded ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          ) : (
            <span className="flex-none w-[18px]" />
          )}
          {goLive ? (
            <FinishFlag className="flex-none w-3.5 h-4" />
          ) : (
            <span className={clsx('flex-none rounded-sm', depth ? 'w-2.5 h-2.5 opacity-80' : 'w-3 h-3', color.bg)} />
          )}
          <span className={clsx('break-words min-w-0', goLive && 'font-bold', hasChildren && 'font-semibold', depth > 0 && 'text-gray-700')}>
            {phase.name}
            {fold?.folded && <span className="ml-1.5 text-xs font-normal text-gray-400">({fold.hidden} hidden)</span>}
          </span>
          {(onEdit || onAddItem || onAddSub) && (
            <span className={clsx(HOVER_TOOLS, 'top-1/2 -translate-y-1/2 group-hover/row:flex')}>
              {onEdit && <EditButton label="Edit phase" onClick={onEdit} />}
              {onAddItem && (
                <button
                  type="button"
                  title={`Add action item to ${phase.name}`}
                  onClick={onAddItem}
                  className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-xs font-medium text-blue-700 hover:bg-blue-100"
                >
                  <Plus className="w-3.5 h-3.5" /> Action
                </button>
              )}
              {onAddSub && (
                <button
                  type="button"
                  title={`Add a sub-phase under ${phase.name}`}
                  onClick={onAddSub}
                  className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-xs font-medium text-violet-700 hover:bg-violet-100"
                >
                  <Plus className="w-3.5 h-3.5" /> Sub-phase
                </button>
              )}
            </span>
          )}
        </span>
        <span />
        <span className="px-2 break-words font-medium text-gray-800" title={phase.owner}>
          {phase.owner || <span className="text-gray-400 font-normal">–</span>}
        </span>
        <span className="px-2 tabular-nums whitespace-nowrap text-gray-700">{goLive ? '' : fmt(phase.start)}</span>
        <span className="px-2 tabular-nums whitespace-nowrap text-gray-700">{fmt(goLive ? phase.end || phase.start : phase.end)}</span>
        <span className="px-2 text-center tabular-nums font-semibold">{goLive ? '' : workDays || '–'}</span>
      </div>
      <div
        className={clsx('relative', canCreate && 'cursor-copy hover:bg-gray-100/70')}
        style={{ width: timelineW, backgroundImage: timelineBg }}
        title={canCreate ? (goLive ? 'Click a day to plant the Go-live flag' : `Click to add ${phase.name} dates`) : undefined}
        onClick={
          canCreate
            ? e => {
                const day = addDays(startDate, Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / DAY));
                onPhaseChange!(project, phase.id, { start: toISODate(day), end: toISODate(goLive ? day : addDays(day, 4)) });
              }
            : undefined
        }
      >
        <GanttPhaseBar
          name={phase.name}
          startDate={phase.start}
          endDate={phase.end}
          owner={phase.owner}
          md={phase.md}
          timelineStartDate={startDate}
          dayWidth={DAY}
          finish={goLive}
          colorClass={derived ? clsx(color.bg, 'opacity-50') : color.bg}
          onChange={editBar ? (start, end) => onPhaseChange!(project, phase.id, { start, end }) : undefined}
          onClear={editBar ? () => onPhaseChange!(project, phase.id, { start: '', end: '' }) : undefined}
        />
      </div>
    </div>
  );
}

function ItemLine({
  item,
  indent = 0,
  today,
  startDate,
  timelineW,
  onToggleDone,
  onStatus,
  onEdit,
  onDropItem,
}: {
  item: ActionItem;
  today: Date;
  startDate: Date;
  timelineW: number;
  onToggleDone?: () => void;
  onStatus?: (status: ActionItemStatus) => void;
  onEdit?: () => void;
  onDropItem?: (itemId: string, place: 'before' | 'after') => void;
  indent?: number;
}) {
  const dnd = useContext(ItemDnDContext);
  const drop = useItemDrop(`item:${item.id}`, true, place => {
    if (dnd?.dragId && dnd.dragId !== item.id && place !== 'inside') onDropItem?.(dnd.dragId, place);
  });
  const canDrag = !!dnd && Number(item.id) > 0;
  const due = d(item.due);
  const start = d(item.start) && due && d(item.start)! <= due ? d(item.start) : null;
  const itemDays = due ? countWorkingDays(item.start || item.due, item.due) : 0;
  // Action items named "Go-live …" are milestones: a flag on their (end) date
  const goLive = isGoLivePhase({ name: item.text });
  const late = !item.done && !!due && due < today;
  return (
    <div
      className={clsx('relative z-[2] flex border-b border-gray-100 min-h-9 group/row', dnd?.dragId === item.id && 'opacity-40', onDropItem && drop.className)}
      {...(onDropItem ? drop.props : {})}
    >
      <div
        className={clsx(COLS, 'sticky left-0 z-[25] py-1 shadow-[0_1px_0_#e5e7eb,0_-1px_0_#e5e7eb] bg-white border-r-2 border-gray-300 items-center text-[13px]')}
        style={{ width: LEFT_W }}
      >
        <span />
        <span className="relative flex items-center gap-2 pl-4 pr-2 min-w-0" style={{ paddingLeft: 16 + indent * 20 }}>
          <span
            draggable={canDrag}
            onDragStart={e => {
              e.stopPropagation();
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', item.id);
              dnd?.start(item.id);
            }}
            onDragEnd={() => dnd?.end()}
            title={canDrag ? 'Drag to move to another phase or project' : undefined}
            className={clsx(
              'flex-none w-4 text-gray-300',
              canDrag && 'cursor-grab active:cursor-grabbing hover:text-gray-700 opacity-0 group-hover/row:opacity-100'
            )}
          >
            {canDrag && <GripVertical className="w-4 h-4" />}
          </span>
          <button
            type="button"
            disabled={!onToggleDone}
            title={item.done ? 'Mark as not done' : 'Mark as done'}
            onClick={onToggleDone}
            className={clsx(
              'flex-none w-[18px] h-[18px] rounded border-2 flex items-center justify-center',
              item.done ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-gray-400 hover:border-emerald-500'
            )}
          >
            {item.done && <Check className="w-3 h-3" strokeWidth={3} />}
          </button>
          {goLive && <FinishFlag className="flex-none w-3.5 h-4" />}
          <span className={clsx('break-words min-w-0', goLive && 'font-semibold', item.done ? 'text-gray-400 line-through' : 'text-gray-800')} title={item.text}>
            {item.text}
          </span>
          {late && <span className="flex-none px-1.5 py-0.5 rounded text-[11px] font-bold bg-red-100 text-red-700">LATE</span>}
          {onEdit && (
            <span className={clsx(HOVER_TOOLS, 'top-1/2 -translate-y-1/2 group-hover/row:flex')}>
              <EditButton label="Edit action item" onClick={onEdit} />
            </span>
          )}
        </span>
        <span className="px-2">
          {(() => {
            const st = ITEM_STATUSES.find(x => x.value === itemStatus(item))!;
            return (
              <span className="relative inline-flex max-w-full">
                <select
                  value={st.value}
                  disabled={!onStatus}
                  onChange={e => onStatus?.(e.target.value as ActionItemStatus)}
                  title="Change status"
                  className={clsx(
                    'appearance-none max-w-full pl-2.5 pr-6 py-0.5 rounded-full border text-xs font-medium cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500/30',
                    st.cls
                  )}
                >
                  {ITEM_STATUSES.map(x => (
                    <option key={x.value} value={x.value}>
                      {x.label}
                    </option>
                  ))}
                </select>
                <ChevronDown className="absolute right-1.5 top-1/2 -translate-y-1/2 w-3 h-3 pointer-events-none opacity-70" />
              </span>
            );
          })()}
        </span>
        <span className="px-2 break-words text-gray-700" title={item.owner}>
          {item.owner || <span className="text-gray-400">–</span>}
        </span>
        <span className="px-2 tabular-nums whitespace-nowrap text-gray-700">{item.start ? fmt(item.start) : ''}</span>
        <span className={clsx('px-2 tabular-nums whitespace-nowrap', late ? 'text-red-700 font-semibold' : 'text-gray-700')}>{fmt(item.due)}</span>
        <span className="px-2 text-center tabular-nums text-gray-700">{itemDays || ''}</span>
      </div>
      <div className="relative" style={{ width: timelineW }}>
        {goLive && due ? (
          <div
            className="absolute top-1/2 -translate-y-[60%] z-[4] flex items-start gap-1 pointer-events-none"
            style={{ left: differenceInCalendarDays(due, startDate) * DAY + DAY / 2 - 4 }}
            title={`${item.text}${item.owner ? ` — ${item.owner}` : ''}\n${fmt(item.due)}`}
          >
            <FinishFlag className={clsx('w-5 h-6', item.done && 'opacity-50')} />
            <span className={clsx('text-[11px] font-bold leading-tight whitespace-nowrap', late ? 'text-red-700' : 'text-gray-800')}>
              Go-live
              <br />
              <span className="font-semibold text-gray-500">{format(due, 'd MMM yy')}</span>
            </span>
          </div>
        ) : start && due && start < due ? (
          // Start–end range: a slim bar in the status colour
          <div
            title={`${item.text}${item.owner ? ` — ${item.owner}` : ''}\n${fmt(item.start)} – ${fmt(item.due)}`}
            className={clsx(
              'absolute top-1/2 -translate-y-1/2 z-[3] h-4 rounded-full',
              item.done ? 'bg-gray-300' : late ? 'bg-red-400' : itemStatus(item) === 'blocked' ? 'bg-amber-400' : 'bg-blue-400'
            )}
            style={{
              left: differenceInCalendarDays(start, startDate) * DAY + 2,
              width: (differenceInCalendarDays(due, start) + 1) * DAY - 4,
            }}
          />
        ) : (
          item.due && <ActionItemMarker due={item.due} items={[item]} timelineStartDate={startDate} dayWidth={DAY} hideDate />
        )}
      </div>
    </div>
  );
}

/** Inline row for a new action item: what, who (PIC), start and end dates. Enter saves, Esc cancels. */
function NewItemLine({
  timelineW,
  onSave,
  onCancel,
}: {
  timelineW: number;
  onSave: (fields: Pick<ActionItem, 'text' | 'owner' | 'start' | 'due'>) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState('');
  const [owner, setOwner] = useState('');
  const [start, setStart] = useState('');
  const [due, setDue] = useState('');
  const input =
    'px-2 py-1 border border-gray-300 rounded-md text-[13px] bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500';
  const bad = !!start && !!due && start > due;
  return (
    <form
      className="relative z-[2] flex border-b border-blue-200 bg-blue-50/60"
      onSubmit={e => {
        e.preventDefault();
        if (text.trim() && !bad) onSave({ text: text.trim(), owner: owner.trim(), start, due: due || start });
      }}
      onKeyDown={e => e.key === 'Escape' && onCancel()}
    >
      <div
        className="sticky left-0 z-[25] py-1.5 pl-14 pr-2 bg-blue-50 border-r-2 border-gray-300 flex flex-wrap items-center gap-1.5 shadow-[0_1px_0_#e5e7eb,0_-1px_0_#e5e7eb]"
        style={{ width: LEFT_W }}
      >
        <input autoFocus className={clsx(input, 'flex-1 min-w-[180px]')} placeholder="What needs to be done?" value={text} onChange={e => setText(e.target.value)} />
        <input className={clsx(input, 'w-28')} placeholder="PIC" value={owner} onChange={e => setOwner(e.target.value)} />
        <label className="flex items-center gap-1 text-xs text-gray-600">
          Start
          <input type="date" className={input} value={start} onChange={e => setStart(e.target.value)} />
        </label>
        <label className="flex items-center gap-1 text-xs text-gray-600">
          End
          <input type="date" className={clsx(input, bad && 'border-red-400')} min={start || undefined} value={due} onChange={e => setDue(e.target.value)} />
        </label>
        <button
          type="submit"
          disabled={!text.trim() || bad}
          className="px-2.5 py-1 rounded-md text-xs font-medium text-white bg-[#01082F] hover:bg-[#1a2150] disabled:opacity-40"
        >
          Save
        </button>
        <button type="button" onClick={onCancel} className="px-2 py-1 rounded-md text-xs text-gray-600 hover:bg-gray-100">
          Cancel
        </button>
      </div>
      <div style={{ width: timelineW }} />
    </form>
  );
}

/** Name field for a new phase: Enter (or clicking away) adds it, Esc cancels. */
function PhaseNameInput({ onDone, placeholder }: { onDone: (name: string | null) => void; placeholder?: string }) {
  const [value, setValue] = useState('');
  return (
    <input
      autoFocus
      placeholder={placeholder ?? 'Phase name, e.g. Hypercare — press Enter'}
      value={value}
      onChange={e => setValue(e.target.value)}
      onBlur={() => onDone(value.trim() || null)}
      onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setValue('');
          onDone(null);
        }
      }}
      className="w-full max-w-sm px-2 py-1 border border-violet-400 rounded-md text-[13px] bg-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
    />
  );
}
