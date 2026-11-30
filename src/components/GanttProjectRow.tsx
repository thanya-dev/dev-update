import { useState } from 'react';
import { ChevronRight, ChevronDown, AlertTriangle, Trash2, ListTodo, Eraser, Pencil, GripVertical, Plus, ArrowUp, ArrowDown, MoreHorizontal } from 'lucide-react';
import { parseISO, differenceInCalendarDays, isValid, format, addDays } from 'date-fns';
import * as Tooltip from '@radix-ui/react-tooltip';
import clsx from 'clsx';
import type { ActionItem, ReleaseData } from '../types';
import { ActionItemsPanel } from './ActionItemsPanel';
import { ActionItemMarker, groupByDue } from './ActionItemMarker';
import { GanttPhaseBar } from './GanttPhaseBar';
import { checkDateConflicts, formatMD, isGoLivePhase, phaseColor, toISODate } from '../utils';
import { FinishFlag } from './FinishFlag';
import { PhaseEditForm } from './PhaseEditForm';
import { useDayDrag } from '../hooks/useDayDrag';
import { StatusPicker } from './StatusPicker';
import { ContextMenu, type ContextMenuItem } from './ContextMenu';
import type { NewPhase, StatusOption } from '../api';

export interface RowReorder {
  armed: boolean;
  dragging: boolean;
  indicator: 'before' | 'after' | null;
  onArm: () => void;
  onDisarm: () => void;
  onDragStart: () => void;
  onDragOver: (place: 'before' | 'after') => void;
  onDrop: () => void;
  onDragEnd: () => void;
}

interface GanttProjectRowProps {
  release: ReleaseData;
  timelineStartDate: Date;
  dayWidth: number;
  onProjectClick?: (release: ReleaseData) => void;
  onPhaseChange?: (release: ReleaseData, phaseId: number, patch: Partial<NewPhase>) => void;
  onPhaseAdd?: (release: ReleaseData, name: string) => void;
  onPhaseDelete?: (release: ReleaseData, phaseId: number) => void;
  onPhaseMove?: (release: ReleaseData, phaseId: number, dir: -1 | 1) => void;
  onReleaseDateChange?: (release: ReleaseData, date: string) => void;
  onDelete?: (release: ReleaseData) => void;
  statusOptions?: StatusOption[];
  onStatusChange?: (release: ReleaseData, status: string) => void;
  onNameChange?: (release: ReleaseData, name: string) => void;
  reorder?: RowReorder;
  onActionItemsChange?: (release: ReleaseData, items: ActionItem[]) => void;
  ownerSuggestions?: string[];
}

const statusColors: Record<string, string> = {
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

export function GanttProjectRow({
  release,
  timelineStartDate,
  dayWidth,
  onProjectClick,
  onPhaseChange,
  onPhaseAdd,
  onPhaseDelete,
  onPhaseMove,
  onReleaseDateChange,
  onDelete,
  statusOptions = [],
  onStatusChange,
  onNameChange,
  onActionItemsChange,
  ownerSuggestions,
  reorder,
}: GanttProjectRowProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [editingName, setEditingName] = useState(false);
  /** Phase whose "add action item" form is open ('' = the "Other" section). */
  const [addingPhase, setAddingPhase] = useState<string | null>(null);
  /** Right-click on the main timeline row: `day` is the date under the cursor. */
  const [releaseMenu, setReleaseMenu] = useState<{ x: number; y: number; day: string } | null>(null);
  /** Edit menu for one phase (opened from its "⋯" button or a right-click on its label). */
  const [phaseMenu, setPhaseMenu] = useState<{ x: number; y: number; phaseId: number } | null>(null);
  const [addingNewPhase, setAddingNewPhase] = useState(false);
  const phases = release.phases;
  const phaseOptions = phases.map(p => ({ value: String(p.id), label: p.name }));
  const menuPhase = phaseMenu ? phases.find(p => p.id === phaseMenu.phaseId) : undefined;
  const menuPhaseIndex = menuPhase ? phases.indexOf(menuPhase) : -1;
  const actionItems = release.actionItems ?? [];
  const openActions = actionItems.filter(a => !a.done).length;
  const phaseKeys: string[] = phases.map(p => String(p.id));
  const otherItems = actionItems.filter(a => !a.phase || !phaseKeys.includes(a.phase));

  /**
   * Each phase (and "Other") edits only its own slice; merge it back into the project's full list,
   * kept in phase order so moving an item between phases appends it to the target phase.
   */
  const savePanel = (slice: ActionItem[]) => (next: ActionItem[]) => {
    const sliceIds = new Set(slice.map(i => i.id));
    const all = [...actionItems.filter(i => !sliceIds.has(i.id)), ...next];
    const group = (i: ActionItem) => (i.phase && phaseKeys.includes(i.phase) ? i.phase : '');
    const ordered = [...phaseKeys, ''].flatMap(g => all.filter(i => group(i) === g));
    onActionItemsChange?.(release, ordered);
  };

  const renderItemMarker = (item: ActionItem) =>
    item.due ? <ActionItemMarker due={item.due} items={[item]} timelineStartDate={timelineStartDate} dayWidth={dayWidth} /> : null;

  const statusColor = statusColors[release.status] || 'bg-gray-100 text-gray-800 border-gray-200';
  const { hasPostReleaseWork } = checkDateConflicts(release);

  const releaseDateObj = release.releaseDate ? parseISO(release.releaseDate) : null;
  const isReleaseDateValid = releaseDateObj && isValid(releaseDateObj);
  const { drag: milestoneDrag, bind: milestoneBind } = useDayDrag(dayWidth, (_mode, delta) => {
    if (releaseDateObj && isValid(releaseDateObj)) onReleaseDateChange?.(release, toISODate(addDays(releaseDateObj, delta)));
  });

  let releaseOffsetDays = 0;
  if (isReleaseDateValid) {
    releaseOffsetDays = differenceInCalendarDays(releaseDateObj, timelineStartDate) + (milestoneDrag?.delta ?? 0);
  }
  const shownReleaseDate = isReleaseDateValid ? addDays(releaseDateObj, milestoneDrag?.delta ?? 0) : null;

  // Determine if it's Overdue (Status not Released but current date > release date)
  const isOverdue = release.status !== 'Released' && isReleaseDateValid && releaseDateObj < new Date();

  // Calculate pre-release bar
  const firstWorkDateObj = release.firstWorkDate ? parseISO(release.firstWorkDate) : null;
  const isFirstWorkValid = firstWorkDateObj && isValid(firstWorkDateObj);

  let preReleaseOffsetDays = 0;
  let preReleaseDurationDays = 0;

  if (isFirstWorkValid) {
    preReleaseOffsetDays = differenceInCalendarDays(firstWorkDateObj, timelineStartDate);
    if (isReleaseDateValid) {
      preReleaseDurationDays = Math.max(0, differenceInCalendarDays(releaseDateObj, firstWorkDateObj));
    } else if (release.lastWorkDate) {
      const lastWorkDateObj = parseISO(release.lastWorkDate);
      if (isValid(lastWorkDateObj)) {
        preReleaseDurationDays = Math.max(0, differenceInCalendarDays(lastWorkDateObj, firstWorkDateObj));
      }
    }
  }

  return (
    <div
      draggable={reorder?.armed}
      onDragStart={e => {
        if (!reorder?.armed) return;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(release.id));
        reorder.onDragStart();
      }}
      onDragOver={
        reorder
          ? e => {
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              reorder.onDragOver(e.clientY < r.top + r.height / 2 ? 'before' : 'after');
            }
          : undefined
      }
      onDrop={
        reorder
          ? e => {
              e.preventDefault();
              reorder.onDrop();
            }
          : undefined
      }
      onDragEnd={reorder?.onDragEnd}
      className={clsx(
        'flex flex-col border-b border-gray-200 hover:bg-gray-50/50 transition-colors',
        reorder?.dragging && 'opacity-40',
        reorder?.indicator === 'before' && 'shadow-[inset_0_3px_0_#2563eb]',
        reorder?.indicator === 'after' && 'shadow-[inset_0_-3px_0_#2563eb]'
      )}
    >
      {/* Main Row */}
      <div className="flex h-14 group">
        {/* Left Panel */}
        <div className="flex-none w-[var(--left-col)] flex items-center border-r border-gray-200 bg-white sticky left-0 z-20 shadow-[1px_0_2px_rgba(0,0,0,0.05)] pl-2 pr-4">
          {reorder && (
            <span
              title="Drag to reorder"
              onMouseDown={reorder.onArm}
              onMouseUp={reorder.onDisarm}
              className="absolute left-0 inset-y-0 flex items-center px-0.5 text-gray-300 hover:text-gray-600 cursor-grab active:cursor-grabbing opacity-0 group-hover:opacity-100"
            >
              <GripVertical className="w-3.5 h-3.5" />
            </span>
          )}
          <button
            onClick={() => setIsExpanded(!isExpanded)}
            className="p-1.5 mr-1 text-gray-400 hover:text-gray-900 rounded-md hover:bg-gray-100 transition-colors"
          >
            {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>
          
          <div 
            className={clsx("flex-1 min-w-0 flex flex-col justify-center", onProjectClick ? "cursor-pointer hover:opacity-80" : "")}
            onClick={() => onProjectClick?.(release)}
          >
            <div className="flex items-center gap-2 mb-0.5">
              <span className="text-xs font-semibold text-gray-500 whitespace-nowrap">{release.id || 'N/A'}</span>
              {editingName && onNameChange ? (
                <NameInput
                  initial={release.name}
                  onDone={name => {
                    setEditingName(false);
                    if (name && name !== release.name) onNameChange(release, name);
                  }}
                />
              ) : (
                <>
                  <span className="text-sm font-semibold text-gray-900 truncate" title={release.name}>{release.name}</span>
                  {onNameChange && (
                    <button
                      type="button"
                      title="Rename project"
                      onClick={e => {
                        e.stopPropagation();
                        setEditingName(true);
                      }}
                      className="flex-none p-0.5 -ml-1 text-gray-300 opacity-0 group-hover:opacity-100 hover:text-gray-700 rounded"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                  )}
                </>
              )}
            </div>
            <div className="flex items-center gap-2 text-[11px]">
              <StatusPicker
                value={release.status}
                options={statusOptions}
                className={statusColor}
                onChange={onStatusChange ? (status) => onStatusChange(release, status) : undefined}
              />
              {isOverdue && release.status !== 'Overdue' && (
                <span className="px-2 py-0.5 rounded-full border font-medium bg-red-100 text-red-800 border-red-200">
                  Overdue
                </span>
              )}
              <span className="text-gray-500 truncate">{release.type}</span>
              <span className="text-gray-400">•</span>
              <span className="text-gray-500 font-medium">{formatMD(release.totalMd)} MD</span>
              {actionItems.length > 0 && (
                <button
                  type="button"
                  title={`${openActions} open action item(s) — click to view`}
                  onClick={e => {
                    e.stopPropagation();
                    setIsExpanded(true);
                  }}
                  className={clsx(
                    'flex items-center gap-0.5 px-1.5 py-0.5 rounded-full border font-medium',
                    openActions ? 'bg-blue-50 text-blue-800 border-blue-200' : 'bg-gray-50 text-gray-400 border-gray-200'
                  )}
                >
                  <ListTodo className="w-3 h-3" />
                  {openActions ? openActions : '✓'}
                </button>
              )}
            </div>
          </div>
          {onDelete && (
            <button
              onClick={() => onDelete(release)}
              title="Delete project"
              className="p-1.5 ml-1 text-gray-300 opacity-0 group-hover:opacity-100 hover:text-red-600 hover:bg-red-50 rounded-md transition"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Timeline Panel */}
        <div
          className="flex-1 relative min-w-0"
          onContextMenu={
            onReleaseDateChange
              ? e => {
                  e.preventDefault();
                  const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
                  const day = toISODate(addDays(timelineStartDate, Math.floor(x / dayWidth)));
                  setReleaseMenu({ x: e.clientX, y: e.clientY, day });
                }
              : undefined
          }
        >
          {/* Action item due-date markers (grouped per day) */}
          {groupByDue(actionItems).map(({ due, items: dayItems }) => (
            <ActionItemMarker
              key={due}
              due={due}
              items={dayItems}
              timelineStartDate={timelineStartDate}
              dayWidth={dayWidth}
              onClick={() => setIsExpanded(true)}
            />
          ))}

          {/* Pre-release summary bar */}
          {isFirstWorkValid && preReleaseDurationDays > 0 && (
            <div 
              className="absolute top-1/2 -translate-y-1/2 h-6 bg-gray-200/80 border-y border-l border-gray-300 rounded-l-md z-0 pointer-events-none"
              style={{ left: preReleaseOffsetDays * dayWidth, width: preReleaseDurationDays * dayWidth }}
            />
          )}

          {/* Go-live = release date: finish flag (drag or right-click to move) */}
          {isReleaseDateValid && (
            <Tooltip.Provider delayDuration={200}>
              <Tooltip.Root open={milestoneDrag ? false : undefined}>
                <Tooltip.Trigger asChild>
                  <div
                    {...(onReleaseDateChange ? milestoneBind : {})}
                    className={clsx(
                      "absolute top-1/2 -translate-y-[70%] z-10 select-none touch-none transition-transform hover:scale-110",
                      onReleaseDateChange ? (milestoneDrag ? "cursor-grabbing scale-110" : "cursor-grab") : "cursor-help"
                    )}
                    // The pole stands on the middle of the day
                    style={{ left: releaseOffsetDays * dayWidth + dayWidth / 2 - 4 }}
                  >
                    <FinishFlag className="w-5 h-6" />
                    <div className="absolute top-full left-1 -translate-x-1/2 mt-px flex flex-col items-center text-[9px] font-bold leading-tight whitespace-nowrap pointer-events-none">
                      <span className={isOverdue || hasPostReleaseWork ? 'text-red-600' : 'text-gray-900'}>Go-live</span>
                      <span className={isOverdue || hasPostReleaseWork ? 'text-red-500' : 'text-gray-500'}>
                        {format(shownReleaseDate!, 'dd MMM yy')}
                      </span>
                    </div>
                  </div>
                </Tooltip.Trigger>
                <Tooltip.Portal>
                  <Tooltip.Content className="bg-gray-900 text-white text-xs px-3 py-2 rounded-md shadow-xl z-50">
                    <div className="font-semibold mb-1">{release.name} — Go-live</div>
                    <div className="flex justify-between gap-4">
                      <span className="text-gray-400">Date:</span>
                      <span>{format(releaseDateObj, 'dd MMM yyyy')}</span>
                    </div>
                    <div className="flex justify-between gap-4">
                      <span className="text-gray-400">Status:</span>
                      <span className={isOverdue ? 'text-red-400 font-medium' : ''}>{isOverdue ? 'Overdue' : release.status}</span>
                    </div>
                    {onReleaseDateChange && <div className="text-gray-400 mt-1">Drag or right-click to change the Go-live date</div>}
                    {hasPostReleaseWork && (
                      <div className="mt-1 pt-1 border-t border-gray-700 text-amber-400 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" />
                        Has work after Go-live
                      </div>
                    )}
                    <Tooltip.Arrow className="fill-gray-900" />
                  </Tooltip.Content>
                </Tooltip.Portal>
              </Tooltip.Root>
            </Tooltip.Provider>
          )}

          {/* Post-release warning zone */}
          {hasPostReleaseWork && isReleaseDateValid && release.lastWorkDate && isValid(parseISO(release.lastWorkDate)) && (
            <div 
              className="absolute top-1/2 -translate-y-1/2 h-6 bg-[repeating-linear-gradient(45deg,transparent,transparent_10px,rgba(239,68,68,0.1)_10px,rgba(239,68,68,0.1)_20px)] border-y border-red-200 z-0 pointer-events-none rounded-r-md"
              style={{ 
                left: releaseOffsetDays * dayWidth + (dayWidth / 2), 
                width: Math.max(0, differenceInCalendarDays(parseISO(release.lastWorkDate), releaseDateObj) + 0.5) * dayWidth 
              }}
            >
              <div className="absolute -top-4 left-2 text-[10px] font-medium text-red-500 whitespace-nowrap flex items-center gap-1">
                <AlertTriangle className="w-3 h-3" /> Work after Go-live
              </div>
            </div>
          )}
        </div>
      </div>

      {releaseMenu && onReleaseDateChange && (
        <ContextMenu
          x={releaseMenu.x}
          y={releaseMenu.y}
          onClose={() => setReleaseMenu(null)}
          items={[
            ...(releaseMenu.day !== release.releaseDate
              ? [{
                  label: `Set Go-live to ${format(parseISO(releaseMenu.day), 'd MMM yyyy')}`,
                  icon: <FinishFlag className="w-4 h-4" />,
                  onSelect: () => onReleaseDateChange(release, releaseMenu.day),
                }]
              : []),
            ...(release.releaseDate
              ? [{
                  label: 'Clear Go-live date',
                  icon: <Eraser className="w-4 h-4" />,
                  danger: true,
                  onSelect: () => onReleaseDateChange(release, ''),
                }]
              : []),
          ] satisfies ContextMenuItem[]}
        >
          <ReleaseDateForm
            initial={release.releaseDate || ''}
            onSave={date => {
              setReleaseMenu(null);
              if (date !== release.releaseDate) onReleaseDateChange(release, date);
            }}
          />
        </ContextMenu>
      )}

      {phaseMenu && menuPhase && onPhaseChange && (
        <ContextMenu
          x={phaseMenu.x}
          y={phaseMenu.y}
          onClose={() => setPhaseMenu(null)}
          items={[
            ...(onPhaseMove && menuPhaseIndex > 0
              ? [{ label: 'Move up', icon: <ArrowUp className="w-4 h-4" />, onSelect: () => onPhaseMove(release, menuPhase.id, -1) }]
              : []),
            ...(onPhaseMove && menuPhaseIndex < phases.length - 1
              ? [{ label: 'Move down', icon: <ArrowDown className="w-4 h-4" />, onSelect: () => onPhaseMove(release, menuPhase.id, 1) }]
              : []),
            ...(menuPhase.start || menuPhase.end
              ? [{ label: 'Clear dates', icon: <Eraser className="w-4 h-4" />, onSelect: () => onPhaseChange(release, menuPhase.id, { start: '', end: '' }) }]
              : []),
            ...(onPhaseDelete
              ? [{ label: 'Delete phase', icon: <Trash2 className="w-4 h-4" />, danger: true, onSelect: () => onPhaseDelete(release, menuPhase.id) }]
              : []),
          ] satisfies ContextMenuItem[]}
        >
          <PhaseEditForm
            phase={menuPhase}
            ownerListId="phase-owner-suggestions"
            onSave={patch => {
              setPhaseMenu(null);
              onPhaseChange(release, menuPhase.id, patch);
            }}
          />
          <datalist id="phase-owner-suggestions">
            {ownerSuggestions?.map(o => <option key={o} value={o} />)}
          </datalist>
        </ContextMenu>
      )}

      {/* Expanded Sub-rows */}
      {isExpanded && (
        <div className="bg-gray-50/80 border-t border-gray-100 pb-2 pt-1 shadow-inner">
          {phases.map(phase => {
            const key = String(phase.id);
            const hasDates = !!(phase.start || phase.end);
            const canCreate = !!onPhaseChange && !hasDates;
            const phaseItems = actionItems.filter(a => a.phase === key);
            const phaseOpen = phaseItems.filter(a => !a.done).length;
            const color = phaseColor(phase.color);
            const openMenu = (x: number, y: number) => setPhaseMenu({ x, y, phaseId: phase.id });
            return (
              <div key={phase.id}>
                <div className="flex h-12 group/phase">
                  <div
                    className="flex-none w-[var(--left-col)] flex items-center gap-2 border-r border-gray-200 sticky left-0 z-20 pl-10 pr-3 bg-gray-50"
                    onContextMenu={
                      onPhaseChange
                        ? e => {
                            e.preventDefault();
                            openMenu(e.clientX, e.clientY);
                          }
                        : undefined
                    }
                  >
                    <div className="flex-1 min-w-0 flex flex-col justify-center">
                      <span className="text-xs text-gray-600 font-medium leading-tight flex items-center gap-1.5">
                        {isGoLivePhase(phase) ? (
                          <FinishFlag className="flex-none w-3 h-3.5 -my-0.5" />
                        ) : (
                          <span className={clsx('flex-none w-2 h-2 rounded-sm', color.bg)} />
                        )}
                        <span className="truncate">{phase.name}</span>
                        {phaseItems.length > 0 && (
                          <span
                            className={clsx(
                              'px-1.5 rounded-full text-[10px] font-semibold',
                              phaseOpen ? 'bg-blue-100 text-blue-700' : 'bg-gray-200 text-gray-500'
                            )}
                            title={`${phaseOpen} open of ${phaseItems.length} action items`}
                          >
                            {phaseOpen ? phaseOpen : '✓'}
                          </span>
                        )}
                      </span>
                      {phase.owner && <span className="text-[10px] text-gray-400 mt-0.5 leading-tight truncate pl-3.5">{phase.owner}</span>}
                    </div>
                    {onActionItemsChange && phase.id > 0 && (
                      <button
                        type="button"
                        onClick={() => setAddingPhase(key)}
                        title={`Add action item to ${phase.name}`}
                        className="flex-none flex items-center gap-0.5 px-1.5 py-1 rounded-md text-[11px] font-medium text-blue-600 opacity-0 group-hover/phase:opacity-100 hover:bg-blue-50 transition-opacity"
                      >
                        <Plus className="w-3.5 h-3.5" /> Action
                      </button>
                    )}
                    {onPhaseChange && phase.id > 0 && (
                      <button
                        type="button"
                        title="Edit phase"
                        onClick={e => {
                          const r = e.currentTarget.getBoundingClientRect();
                          openMenu(r.left, r.bottom + 4);
                        }}
                        className="flex-none p-1 rounded-md text-gray-400 opacity-0 group-hover/phase:opacity-100 hover:text-gray-800 hover:bg-gray-200/70"
                      >
                        <MoreHorizontal className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div
                    className={clsx("flex-1 relative", canCreate && phase.id > 0 && "cursor-copy hover:bg-gray-100/70")}
                    title={canCreate ? (isGoLivePhase(phase) ? 'Click a day to plant the Go-live flag' : `Click to add ${phase.name} dates`) : undefined}
                    onClick={canCreate && phase.id > 0 ? (e) => {
                      // Drop a 5-day bar starting on the clicked day
                      const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
                      const day = addDays(timelineStartDate, Math.floor(x / dayWidth));
                      // Go-live is a single-day flag; other phases start as a 5-day bar
                      const end = isGoLivePhase(phase) ? day : addDays(day, 4);
                      onPhaseChange!(release, phase.id, { start: toISODate(day), end: toISODate(end) });
                    } : undefined}
                  >
                    <GanttPhaseBar
                      name={phase.name}
                      startDate={phase.start}
                      endDate={phase.end}
                      owner={phase.owner}
                      md={phase.md}
                      timelineStartDate={timelineStartDate}
                      dayWidth={dayWidth}
                      colorClass={color.bg}
                      finish={isGoLivePhase(phase)}
                      onChange={onPhaseChange && phase.id > 0 ? (start, end) => onPhaseChange(release, phase.id, { start, end }) : undefined}
                      onClear={onPhaseChange && phase.id > 0 ? () => onPhaseChange(release, phase.id, { start: '', end: '' }) : undefined}
                    />
                  </div>
                </div>
                {(phaseItems.length > 0 || addingPhase === key) && (
                  <ActionItemsPanel
                    title={null}
                    indentClass="pl-14"
                    items={phaseItems}
                    phaseOptions={phaseOptions}
                    defaultPhase={key}
                    showAddButton={false}
                    adding={addingPhase === key}
                    onAddingChange={v => setAddingPhase(v ? key : null)}
                    ownerSuggestions={ownerSuggestions}
                    onChange={onActionItemsChange ? savePanel(phaseItems) : undefined}
                    renderTimeline={renderItemMarker}
                  />
                )}
              </div>
            );
          })}
          {onPhaseAdd && (
            <div className="flex h-9">
              <div className="flex-none w-[var(--left-col)] flex items-center border-r border-gray-200 sticky left-0 z-20 pl-10 pr-3 bg-gray-50">
                {addingNewPhase ? (
                  <PhaseNameInput
                    onDone={name => {
                      setAddingNewPhase(false);
                      if (name) onPhaseAdd(release, name);
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingNewPhase(true)}
                    className="flex items-center gap-1 px-1.5 py-1 -ml-1.5 rounded-md text-[11px] font-medium text-gray-500 hover:text-blue-700 hover:bg-blue-50"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add phase
                  </button>
                )}
              </div>
              <div className="flex-1" />
            </div>
          )}
          <ActionItemsPanel
            title={actionItems.length > otherItems.length ? 'Other action items' : 'Action items'}
            items={otherItems}
            phaseOptions={phaseOptions}
            adding={addingPhase === ''}
            onAddingChange={v => setAddingPhase(v ? '' : null)}
            ownerSuggestions={ownerSuggestions}
            onChange={onActionItemsChange ? savePanel(otherItems) : undefined}
            renderTimeline={renderItemMarker}
          />
        </div>
      )}
    </div>
  );
}

function ReleaseDateForm({ initial, onSave }: { initial: string; onSave: (date: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <form
      className="px-3 pt-1.5 pb-2 mb-1 border-b border-gray-100"
      onSubmit={e => {
        e.preventDefault();
        if (value) onSave(value);
      }}
    >
      <span className="block text-[11px] font-medium text-gray-500 mb-1">Go-live date</span>
      <div className="flex gap-1.5">
        <input
          type="date"
          autoFocus
          value={value}
          onChange={e => setValue(e.target.value)}
          className="flex-1 min-w-0 px-2 py-1 border border-gray-200 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400"
        />
        <button
          type="submit"
          disabled={!value || value === initial}
          className="px-2.5 py-1 rounded-md text-xs font-medium text-white bg-[#01082F] hover:bg-[#1a2150] disabled:opacity-40"
        >
          Save
        </button>
      </div>
    </form>
  );
}

/** Inline project-name editor: Enter or click away saves, Esc cancels. */
function NameInput({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <input
      autoFocus
      value={value}
      onFocus={e => e.currentTarget.select()}
      onClick={e => e.stopPropagation()}
      onChange={e => setValue(e.target.value)}
      onBlur={() => onDone(value.trim() || null)}
      onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') onDone(null);
      }}
      className="flex-1 min-w-0 px-1.5 py-0.5 -my-0.5 border border-blue-400 rounded text-sm font-semibold text-gray-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
    />
  );
}

/** Name field for a new phase: Enter or click away adds it, Esc cancels. */
function PhaseNameInput({ onDone }: { onDone: (name: string | null) => void }) {
  const [value, setValue] = useState('');
  return (
    <input
      autoFocus
      placeholder="Phase name, e.g. Hypercare"
      value={value}
      onChange={e => setValue(e.target.value)}
      onBlur={() => onDone(value.trim() || null)}
      onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') onDone(null);
      }}
      className="w-full px-2 py-1 border border-blue-400 rounded text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
    />
  );
}
