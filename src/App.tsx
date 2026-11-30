import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Loader2, CheckCircle2, AlertCircle, X } from 'lucide-react';
import type { ActionItem, ActionItemStatus, ProjectPhase, ReleaseData } from './types';
import { ReleaseDetailModal } from './components/ReleaseDetailModal';
import { TimelineView } from './components/TimelineView';
import { MobilePlanList } from './components/MobilePlanList';
import { useIsMobile } from './hooks/useIsMobile';
import { countActiveFilters } from './filters';
import { FilterBar } from './components/FilterBar';
import { ProjectFormModal } from './components/ProjectFormModal';
import { PlanView } from './components/PlanView';
import {
  fetchReleases, fetchStatusOptions, createRelease, updateRelease, deleteRelease, type StatusOption,
  createPhase, updatePhase, deletePhase, type NewPhase,
  fetchActionItems, createActionItem, updateActionItem, deleteActionItem, type ActionItemRow,
} from './api';
import { applyFilters, getFilterOptions, DEFAULT_FILTERS, type FilterState } from './filters';
import { countWorkingDays, withDerivedTotals, nextPhaseColor, sortGanttReleases, STATUS_OPTIONS } from './utils';

type Toast = { kind: 'saving' | 'ok' | 'error'; message: string } | null;
type ViewMode = 'plan' | 'timeline';

/** The Gantt chart (plan) is the main page ('/' and the old '/plan' link); /timeline opens the Go-live timeline. */
const viewFromPath = (): ViewMode => (window.location.pathname.replace(/\/+$/, '') === '/timeline' ? 'timeline' : 'plan');

function App() {
  const [data, setData] = useState<ReleaseData[]>([]);
  const [loading, setLoading] = useState(true);
  /** Rows of the action_items table. Items not yet saved have a negative temporary id. */
  const [actionRows, setActionRows] = useState<ActionItemRow[]>([]);

  const [viewMode, setViewModeState] = useState<ViewMode>(viewFromPath);
  const isMobile = useIsMobile();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const setViewMode = (mode: ViewMode) => {
    setViewModeState(mode);
    const path = mode === 'timeline' ? '/timeline' : '/';
    if (window.location.pathname !== path) window.history.pushState(null, '', path);
  };
  useEffect(() => {
    const onPop = () => setViewModeState(viewFromPath());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  // Falls back to the built-in list until (or if) the projectStatus tab loads.
  const [statusOptions, setStatusOptions] = useState<StatusOption[]>(
    STATUS_OPTIONS.map(status => ({ status, description: '' }))
  );

  const [selectedRelease, setSelectedRelease] = useState<ReleaseData | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);

  const [toast, setToast] = useState<Toast>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const showToast = useCallback((t: Toast) => {
    window.clearTimeout(toastTimer.current);
    setToast(t);
    if (t?.kind === 'ok') toastTimer.current = window.setTimeout(() => setToast(null), 2500);
  }, []);

  const reload = useCallback(
    () =>
      fetchReleases()
        .then(setData)
        .catch(err => {
          console.error(err);
          showToast({ kind: 'error', message: `Couldn't load data: ${err.message}` });
        }),
    [showToast]
  );

  const reloadActionItems = useCallback(
    () =>
      fetchActionItems()
        .then(setActionRows)
        .catch(err => {
          console.error(err);
          showToast({ kind: 'error', message: `Couldn't load action items. ${err.message}` });
        }),
    [showToast]
  );

  useEffect(() => {
    reload().finally(() => setLoading(false));
    reloadActionItems();
    fetchStatusOptions()
      .then(list => list.length && setStatusOptions(list))
      .catch(err => console.error('Could not load project statuses', err));
  }, [reload, reloadActionItems]);

  /** Projects with totals and the release date (Go-live) filled in from their phases. */
  const dataWithItems = useMemo(() => {
    const byProject = new Map<number, ActionItemRow[]>();
    for (const a of actionRows) byProject.set(a.projectId, [...(byProject.get(a.projectId) ?? []), a]);
    // Totals and dates are derived after attaching action items: an undated phase spans its items
    return data.map(r => {
      const rows = (byProject.get(r.id) ?? []).sort((a, b) => a.order - b.order || a.id - b.id);
      return withDerivedTotals({
        ...r,
        actionItems: rows.map(({ id, text, owner, start, due, done, status, phase }) => ({ id: String(id), text, owner, start, due, done, status, phase })),
      });
    });
  }, [data, actionRows]);
  // Built after action items are attached, so their PICs are in the PIC filter too
  const options = useMemo(() => getFilterOptions(dataWithItems, statusOptions.map(s => s.status)), [dataWithItems, statusOptions]);
  const filteredData = useMemo(() => applyFilters(dataWithItems, filters), [dataWithItems, filters]);

  /** Optimistically applies `localPatch`, sends `remotePatch` to Supabase, rolls back on failure. */
  const saveRow = async (release: ReleaseData, remotePatch: Partial<ReleaseData>, localPatch = remotePatch) => {
    const before = data.find(r => r.id === release.id);
    setData(rows => rows.map(r => (r.id === release.id ? { ...r, ...localPatch } : r)));
    showToast({ kind: 'saving', message: `Saving “${release.name}”…` });
    try {
      await updateRelease(release.id, remotePatch);
      showToast({ kind: 'ok', message: 'Saved' });
    } catch (err) {
      if (before) setData(rows => rows.map(r => (r.id === release.id ? before : r)));
      showToast({ kind: 'error', message: `Save failed, change reverted. ${(err as Error).message}` });
    }
  };

  /** Optimistically replaces the project's phase list, runs `remote`, restores on failure. */
  const savePhases = async (release: ReleaseData, next: ProjectPhase[], remote: () => Promise<void>, okMessage = 'Saved') => {
    const before = data.find(r => r.id === release.id)?.phases;
    setData(rows => rows.map(r => (r.id === release.id ? { ...r, phases: next } : r)));
    showToast({ kind: 'saving', message: `Saving “${release.name}”…` });
    try {
      await remote();
      showToast({ kind: 'ok', message: okMessage });
    } catch (err) {
      if (before) setData(rows => rows.map(r => (r.id === release.id ? { ...r, phases: before } : r)));
      showToast({ kind: 'error', message: `Save failed, change reverted. ${(err as Error).message}` });
    }
  };

  const currentPhases = (release: ReleaseData) => data.find(r => r.id === release.id)?.phases ?? [];

  /** Dates (from dragging), name, owner, MD, colour… of one phase. */
  const handlePhaseChange = (release: ReleaseData, phaseId: number, patch: Partial<NewPhase>) => {
    const phases = currentPhases(release);
    const old = phases.find(p => p.id === phaseId);
    if (!old) return;
    const merged = { ...old, ...patch };
    const remote = { ...patch };
    // Auto-MD phases store the working days so the table matches what the app shows.
    if (merged.autoMd && ('start' in patch || 'end' in patch || 'autoMd' in patch)) {
      remote.md = merged.md = countWorkingDays(merged.start, merged.end);
    }
    savePhases(release, phases.map(p => (p.id === phaseId ? merged : p)), () => updatePhase(phaseId, remote));
  };

  const handlePhaseAdd = (release: ReleaseData, name: string, extra: Partial<NewPhase> = {}) => {
    const phases = currentPhases(release);
    const fields: NewPhase = {
      name,
      color: nextPhaseColor(phases),
      owner: '',
      start: '',
      end: '',
      md: 0,
      autoMd: false,
      position: Math.max(-1, ...phases.map(p => p.position)) + 1,
      ...extra,
      parentId: extra.parentId ?? null,
    };
    const tempId = -Date.now();
    savePhases(
      release,
      [...phases, { ...fields, id: tempId, projectId: release.id }],
      async () => {
        const created = await createPhase(release.id, fields);
        setData(rows =>
          rows.map(r => (r.id === release.id ? { ...r, phases: r.phases.map(p => (p.id === tempId ? created : p)) } : r))
        );
      },
      `Added phase “${name}”`
    );
  };

  const handlePhaseDelete = (release: ReleaseData, phaseId: number) => {
    const phases = currentPhases(release);
    const phase = phases.find(p => p.id === phaseId);
    if (!phase) return;
    // Sub-phases go with their parent (on delete cascade); their action items lose the phase
    const gone = new Set([phaseId, ...phases.filter(p => p.parentId === phaseId).map(p => p.id)].map(String));
    const items = actionRows.filter(a => gone.has(a.phase)).length;
    const subs = gone.size - 1;
    const note =
      (subs ? `\nIts ${subs} sub-phase(s) will be deleted too.` : '') +
      (items ? `\n${items} action item(s) will move to "Other action items".` : '');
    if (!window.confirm(`Delete phase “${phase.name}” from “${release.name}”?${note}`)) return;
    savePhases(
      release,
      phases.filter(p => !gone.has(String(p.id))),
      async () => {
        await deletePhase(phaseId);
        setActionRows(rows => rows.map(a => (gone.has(a.phase) ? { ...a, phase: '' } : a)));
      },
      `Deleted phase “${phase.name}”`
    );
  };

  /**
   * Drag & drop of phases inside a project: before / after another phase (taking that phase's level),
   * or 'inside' a top-level phase (becomes its sub-phase). Positions are renumbered 0..n.
   */
  const handlePhaseMoveTo = (release: ReleaseData, phaseId: number, targetId: number, place: 'before' | 'after' | 'inside') => {
    const phases = [...currentPhases(release)].sort((a, b) => a.position - b.position || a.id - b.id);
    const moving = phases.find(p => p.id === phaseId);
    const target = phases.find(p => p.id === targetId);
    if (!moving || !target || moving.id === target.id) return;
    const parentId = place === 'inside' ? target.id : target.parentId;
    // One level only: a phase with sub-phases can't become a sub-phase
    if (parentId != null && phases.some(p => p.parentId === moving.id)) return;
    const rest = phases.filter(p => p.id !== phaseId);
    let at = rest.findIndex(p => p.id === targetId);
    if (place !== 'before') {
      at++;
      // After a parent (or into it): land after its sub-phases
      if (place === 'inside' || parentId == null) while (at < rest.length && rest[at].parentId === target.id) at++;
    }
    rest.splice(at, 0, { ...moving, parentId });
    const next = rest.map((p, position) => ({ ...p, position }));
    const changed = next.filter(p => {
      const old = phases.find(o => o.id === p.id)!;
      return old.position !== p.position || old.parentId !== p.parentId;
    });
    if (!changed.length) return;
    savePhases(
      release,
      next,
      async () => {
        for (const p of changed) {
          if (p.id > 0) await updatePhase(p.id, p.id === phaseId ? { position: p.position, parentId: p.parentId } : { position: p.position });
        }
      },
      `Moved “${moving.name}”`
    );
  };

  const handleStatusChange = (release: ReleaseData, status: string) => saveRow(release, { status });

  /** Drag & drop: renumber sortOrder 1..n over ALL projects (not just the filtered ones) and save the changed rows. */
  const handleReorder = async (dragId: number, targetId: number, place: 'before' | 'after') => {
    const sorted = sortGanttReleases(data);
    const moving = sorted.find(r => r.id === dragId);
    if (!moving) return;
    const rest = sorted.filter(r => r.id !== dragId);
    const at = rest.findIndex(r => r.id === targetId);
    if (at < 0) return;
    rest.splice(place === 'before' ? at : at + 1, 0, moving);

    const newOrder = new Map(rest.map((r, i) => [r.id, i + 1]));
    const changed = rest.filter(r => Number(r.sortOrder) !== newOrder.get(r.id) || r.sortOrder === '');

    setData(rows => rows.map(r => ({ ...r, sortOrder: newOrder.get(r.id) ?? r.sortOrder })));

    showToast({ kind: 'saving', message: `Saving order (${changed.length} rows)…` });
    try {
      // A few requests at a time.
      for (let i = 0; i < changed.length; i += 4) {
        await Promise.all(changed.slice(i, i + 4).map(r => updateRelease(r.id, { sortOrder: newOrder.get(r.id) })));
      }
      showToast({ kind: 'ok', message: 'Project order saved' });
    } catch (err) {
      showToast({ kind: 'error', message: `Couldn't save order, reloading. ${(err as Error).message}` });
      await reload();
    }
  };

  /**
   * The panel hands back the project's whole new list; diff it against what we have and send
   * only the adds / edits / deletes to Supabase. Optimistic, reloads on failure.
   */
  const handleActionItemsChange = async (release: ReleaseData, next: ActionItem[]) => {
    const prev = actionRows.filter(a => a.projectId === release.id);
    const prevById = new Map(prev.map(a => [String(a.id), a]));
    const nextIds = new Set(next.map(i => i.id));

    const deleted = prev.filter(a => !nextIds.has(String(a.id)));
    const added: { tempId: number; fields: Omit<ActionItemRow, 'id'> }[] = [];
    const updated: { id: number; patch: Partial<ActionItemRow> }[] = [];
    let tempId = Math.min(0, ...actionRows.map(a => a.id));

    const optimistic: ActionItemRow[] = next.map((item, order) => {
      // Ticking the box (done) and the status picker always agree
      const status: ActionItemStatus = item.done ? 'done' : item.status && item.status !== 'done' ? item.status : 'todo';
      const fields = { projectId: release.id, text: item.text, owner: item.owner, start: item.start ?? '', due: item.due, done: item.done, status, order, phase: item.phase ?? '' };
      const old = prevById.get(item.id);
      if (!old) {
        added.push({ tempId: --tempId, fields });
        return { id: tempId, ...fields };
      }
      const patch: Partial<ActionItemRow> = {};
      (['text', 'owner', 'start', 'due', 'done', 'status', 'order', 'phase'] as const).forEach(k => {
        if (old[k] !== fields[k]) Object.assign(patch, { [k]: fields[k] });
      });
      if (Object.keys(patch).length) updated.push({ id: old.id, patch });
      return { ...old, ...fields };
    });

    setActionRows(rows => [...rows.filter(a => a.projectId !== release.id), ...optimistic]);
    showToast({ kind: 'saving', message: 'Saving action items…' });
    try {
      for (const u of updated) if (u.id > 0) await updateActionItem(u.id, u.patch);
      for (const a of added) {
        const created = await createActionItem(a.fields);
        setActionRows(rows => rows.map(r => (r.id === a.tempId ? created : r)));
      }
      // Bottom-up so earlier deletes don't shift the row ids of later ones.
      for (const d of [...deleted].sort((a, b) => b.id - a.id)) if (d.id > 0) await deleteActionItem(d.id);
      if (deleted.length) await reloadActionItems();
      showToast({ kind: 'ok', message: 'Saved' });
    } catch (err) {
      showToast({ kind: 'error', message: `Action item save failed. ${(err as Error).message}` });
      await reloadActionItems();
    }
  };

  /**
   * Moves one action item into any project / phase ('' = no phase), before or after another item
   * (or to the end of that phase). Only project, phase and order change; the item keeps its id.
   */
  const handleMoveActionItem = async (
    itemId: string,
    toProjectId: number,
    toPhase: string,
    targetItemId?: string,
    place: 'before' | 'after' = 'before'
  ) => {
    const id = Number(itemId);
    const moving = actionRows.find(a => a.id === id);
    if (!moving || !(id > 0) || targetItemId === itemId) return;
    const target = actionRows
      .filter(a => a.projectId === toProjectId && a.id !== id)
      .sort((a, b) => a.order - b.order || a.id - b.id);
    let at = target.length;
    if (targetItemId) {
      const i = target.findIndex(a => String(a.id) === targetItemId);
      if (i >= 0) at = place === 'after' ? i + 1 : i;
    } else {
      const last = target.map(a => a.phase === toPhase).lastIndexOf(true);
      if (last >= 0) at = last + 1;
    }
    const next = [...target.slice(0, at), { ...moving, projectId: toProjectId, phase: toPhase }, ...target.slice(at)].map(
      (a, order) => ({ ...a, order })
    );
    const changed = next.filter(a => {
      const old = actionRows.find(o => o.id === a.id)!;
      return a.order !== old.order || a.projectId !== old.projectId || a.phase !== old.phase;
    });
    if (!changed.length) return;

    const before = actionRows;
    setActionRows(rows => [...rows.filter(a => a.projectId !== toProjectId && a.id !== id), ...next]);
    showToast({ kind: 'saving', message: `Moving “${moving.text}”…` });
    try {
      for (const a of changed) {
        if (a.id <= 0) continue;
        await updateActionItem(a.id, a.id === id ? { projectId: toProjectId, phase: toPhase, order: a.order } : { order: a.order });
      }
      showToast({ kind: 'ok', message: 'Action item moved' });
    } catch (err) {
      setActionRows(before);
      showToast({ kind: 'error', message: `Move failed, change reverted. ${(err as Error).message}` });
    }
  };

  const handleDelete = async (release: ReleaseData) => {
    if (!window.confirm(`Delete “${release.name}” ?\nThis removes the project and its action items and can't be undone here.`)) return;
    showToast({ kind: 'saving', message: `Deleting “${release.name}”…` });
    try {
      // Ids are stable in Supabase; the project's action items go with it (on delete cascade).
      await deleteRelease(release.id);
      await Promise.all([reload(), reloadActionItems()]);
      showToast({ kind: 'ok', message: 'Project deleted' });
    } catch (err) {
      showToast({ kind: 'error', message: `Delete failed. ${(err as Error).message}` });
    }
  };

  const handleCreate = async (row: Omit<ReleaseData, 'id' | 'phases'>, phases: NewPhase[]) => {
    const created = await createRelease(row, phases);
    setData(rows => [...rows, created]);
    showToast({ kind: 'ok', message: `Added “${row.name}”` });
  };

  return (
    // The plan scrolls inside its own panel, so it needs a fixed-height page
    <div className="h-screen bg-gray-50 font-sans flex flex-col">
      {/* Header */}
      <header className="bg-[#01082F] sticky top-0 z-30 shadow-md">
        <div className="w-full px-3 md:px-16 lg:px-24 py-2 md:py-2.5 flex items-center justify-between gap-3 md:gap-4">
          <div className="min-w-0">
            <h1 className="text-base md:text-xl font-bold text-white flex items-center gap-2 md:gap-3">
              <img src="/logo.png" alt="Logo" className="h-7 md:h-8 w-auto object-contain flex-none" />
              <span className="truncate">{isMobile ? 'Release Dashboard' : 'Executive Release Dashboard'}</span>
            </h1>
            <p className="hidden md:block text-xs text-gray-300 mt-0.5">Monthly release cadence and delivery effort.</p>
          </div>

          <div className="flex-none flex bg-gray-200/50 p-1 rounded-lg">
            <button
              className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors ${viewMode === 'plan' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-300 hover:text-white'}`}
              onClick={() => setViewMode('plan')}
            >
              Gantt Chart
            </button>
            <button
              className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors ${viewMode === 'timeline' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-300 hover:text-white'}`}
              onClick={() => setViewMode('timeline')}
            >
              Timeline
            </button>
          </div>
        </div>
      </header>

      {/* Phones: filters fold away behind one button */}
      {viewMode === 'plan' && isMobile && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 bg-white border-b border-gray-200 text-sm">
          <button
            type="button"
            onClick={() => setFiltersOpen(o => !o)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 font-medium text-gray-700"
          >
            Filters{countActiveFilters(filters) ? ` (${countActiveFilters(filters)})` : ''}
          </button>
          <span className="text-gray-500">
            {filteredData.length} of {data.length} projects
          </span>
        </div>
      )}
      {viewMode === 'plan' && (!isMobile || filtersOpen) && (
        <FilterBar
          filters={filters}
          onChange={setFilters}
          options={options}
          shownCount={filteredData.length}
          totalCount={data.length}
          onAddProject={() => setShowAddForm(true)}
        />
      )}

      {/* Main Content */}
      <main className="flex-1 overflow-hidden flex flex-col">
        {loading ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600"></div>
          </div>
        ) : viewMode === 'timeline' ? (
          // Every feature with a Go-live date, whatever the Gantt filters are
          <TimelineView projects={dataWithItems} onOpen={setSelectedRelease} />
        ) : (
          isMobile ? (
            <MobilePlanList
              data={filteredData}
              statusOptions={statusOptions}
              onProjectClick={setSelectedRelease}
              onStatusChange={handleStatusChange}
              onActionItemsChange={handleActionItemsChange}
              onPhaseChange={handlePhaseChange}
              onProjectEdit={(release, patch) => saveRow(release, patch)}
              onPhaseDelete={handlePhaseDelete}
              onProjectDelete={handleDelete}
              picFilter={filters.owners}
            />
          ) : (
          <PlanView
            data={filteredData}
            statusOptions={statusOptions}
            onProjectClick={setSelectedRelease}
            onPhaseChange={handlePhaseChange}
            onStatusChange={handleStatusChange}
            onActionItemsChange={handleActionItemsChange}
            onReorder={handleReorder}
            onProjectEdit={(release, patch) => saveRow(release, patch)}
            onPhaseDelete={handlePhaseDelete}
            onPhaseMoveTo={handlePhaseMoveTo}
            picFilter={filters.owners}
            onMoveActionItem={handleMoveActionItem}
            onPhaseAdd={(release, name, parent) =>
              handlePhaseAdd(release, name, parent ? { parentId: parent.id, color: parent.color } : {})
            }
            onProjectDelete={handleDelete}
          />
          )
        )}
      </main>

      {/* Modals */}
      {selectedRelease && (
        <ReleaseDetailModal
          release={selectedRelease}
          onClose={() => setSelectedRelease(null)}
          onGalleryChange={(release, gallery) => saveRow(release, { gallery })}
        />
      )}
      {showAddForm && (
        <ProjectFormModal ownerSuggestions={options.owners} statusOptions={statusOptions} onSubmit={handleCreate} onClose={() => setShowAddForm(false)} />
      )}

      {/* Save status */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-[60] flex items-start gap-2 max-w-sm px-4 py-2.5 rounded-lg shadow-lg text-sm ${
            toast.kind === 'error' ? 'bg-red-600 text-white' : 'bg-gray-900 text-white'
          }`}
        >
          {toast.kind === 'saving' && <Loader2 className="w-4 h-4 mt-0.5 animate-spin flex-none" />}
          {toast.kind === 'ok' && <CheckCircle2 className="w-4 h-4 mt-0.5 text-emerald-400 flex-none" />}
          {toast.kind === 'error' && <AlertCircle className="w-4 h-4 mt-0.5 flex-none" />}
          <span>{toast.message}</span>
          {toast.kind === 'error' && (
            <button onClick={() => setToast(null)} className="ml-1 opacity-80 hover:opacity-100">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default App;
