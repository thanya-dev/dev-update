import { useEffect, useState, type ReactNode } from 'react';
import { X, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import type { ActionItem, ProjectPhase, ReleaseData } from '../types';
import type { NewPhase, StatusOption } from '../api';
import { PHASE_COLORS, TYPE_OPTIONS, countWorkingDays, isGoLivePhase } from '../utils';

export type EditTarget =
  | { kind: 'project'; project: ReleaseData }
  | { kind: 'phase'; project: ReleaseData; phase: ProjectPhase }
  | { kind: 'item'; project: ReleaseData; item: ActionItem };

interface Props {
  target: EditTarget;
  statusOptions: StatusOption[];
  onSaveProject: (project: ReleaseData, patch: Pick<ReleaseData, 'name' | 'type' | 'status'>) => void;
  onSavePhase: (project: ReleaseData, phaseId: number, patch: Partial<NewPhase>) => void;
  onDeletePhase?: (project: ReleaseData, phaseId: number) => void;
  onDeleteProject?: (project: ReleaseData) => void;
  onSaveItem: (project: ReleaseData, item: ActionItem) => void;
  onDeleteItem: (project: ReleaseData, itemId: string) => void;
  onClose: () => void;
}

const input =
  'w-full px-3 py-2 border border-gray-300 rounded-lg text-[15px] bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500';

function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={clsx('block', className)}>
      <span className="block text-sm font-medium text-gray-700 mb-1">{label}</span>
      {children}
    </label>
  );
}

/** One dialog for editing a saved project, phase or action item from the Plan page. */
export function EditDialog({ target, statusOptions, onSaveProject, onSavePhase, onDeletePhase, onDeleteProject, onSaveItem, onDeleteItem, onClose }: Props) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);

  const title = target.kind === 'project' ? 'Edit project' : target.kind === 'phase' ? 'Edit phase' : 'Edit action item';

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" onMouseDown={onClose}>
      <div onMouseDown={e => e.stopPropagation()} className="bg-white rounded-xl shadow-2xl w-full max-w-lg max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
            {target.kind !== 'project' && <p className="text-sm text-gray-500 truncate">{target.project.name}</p>}
          </div>
          <button type="button" onClick={onClose} className="p-1 text-gray-400 hover:text-gray-900 rounded">
            <X className="w-5 h-5" />
          </button>
        </div>
        {target.kind === 'project' && (
          <ProjectForm
            project={target.project}
            statusOptions={statusOptions}
            onSave={patch => onSaveProject(target.project, patch)}
            onDelete={
              onDeleteProject
                ? () => {
                    onClose();
                    onDeleteProject(target.project);
                  }
                : undefined
            }
            onClose={onClose}
          />
        )}
        {target.kind === 'phase' && (
          <PhaseForm
            phase={target.phase}
            hasSubPhases={target.project.phases.some(p => p.parentId === target.phase.id)}
            onSave={patch => onSavePhase(target.project, target.phase.id, patch)}
            onDelete={onDeletePhase ? () => onDeletePhase(target.project, target.phase.id) : undefined}
            onClose={onClose}
          />
        )}
        {target.kind === 'item' && (
          <ItemForm
            item={target.item}
            phases={target.project.phases}
            onSave={item => onSaveItem(target.project, item)}
            onDelete={() => onDeleteItem(target.project, target.item.id)}
            onClose={onClose}
          />
        )}
      </div>
    </div>
  );
}

function Footer({ onClose, onDelete, deleteLabel, disabled }: { onClose: () => void; onDelete?: () => void; deleteLabel?: string; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-2 px-6 py-4 border-t border-gray-200">
      {onDelete && (
        <button type="button" onClick={onDelete} className="flex items-center gap-1.5 px-3 py-2 text-sm text-red-600 rounded-lg hover:bg-red-50">
          <Trash2 className="w-4 h-4" /> {deleteLabel ?? 'Delete'}
        </button>
      )}
      <div className="ml-auto flex gap-2">
        <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-700 rounded-lg hover:bg-gray-100">
          Cancel
        </button>
        <button
          type="submit"
          disabled={disabled}
          className="px-5 py-2 text-sm font-medium text-white bg-[#01082F] hover:bg-[#1a2150] rounded-lg disabled:opacity-40"
        >
          Save
        </button>
      </div>
    </div>
  );
}

function ProjectForm({
  project,
  statusOptions,
  onSave,
  onDelete,
  onClose,
}: {
  project: ReleaseData;
  statusOptions: StatusOption[];
  onSave: (patch: Pick<ReleaseData, 'name' | 'type' | 'status'>) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(project.name);
  const [type, setType] = useState(project.type);
  const [status, setStatus] = useState(project.status);
  const types = TYPE_OPTIONS.includes(project.type) || !project.type ? TYPE_OPTIONS : [...TYPE_OPTIONS, project.type];
  return (
    <form
      className="contents"
      onSubmit={e => {
        e.preventDefault();
        if (!name.trim()) return;
        onSave({ name: name.trim(), type, status });
        onClose();
      }}
    >
      <div className="overflow-auto px-6 py-5 space-y-4">
        <Field label="Project name *">
          <input autoFocus className={input} value={name} onChange={e => setName(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Type">
            <select className={input} value={type} onChange={e => setType(e.target.value)}>
              {types.map(t => <option key={t}>{t}</option>)}
            </select>
          </Field>
          <Field label="Status">
            <select className={input} value={status} onChange={e => setStatus(e.target.value)}>
              {statusOptions.map(s => <option key={s.status} value={s.status} title={s.description}>{s.status}</option>)}
              {!statusOptions.some(s => s.status === status) && <option value={status}>{status}</option>}
            </select>
          </Field>
        </div>
      </div>
      <Footer onClose={onClose} onDelete={onDelete} deleteLabel="Delete project" disabled={!name.trim()} />
    </form>
  );
}

function PhaseForm({
  phase,
  hasSubPhases = false,
  onSave,
  onDelete,
  onClose,
}: {
  phase: ProjectPhase;
  hasSubPhases?: boolean;
  onSave: (patch: Partial<NewPhase>) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const goLive = isGoLivePhase(phase);
  const [name, setName] = useState(phase.name);
  const [owner, setOwner] = useState(phase.owner);
  // Dates filled in from action items aren't stored: the fields start empty and only typed dates are saved
  const fromItems = !!phase.derivedDates && !hasSubPhases;
  const baseStart = fromItems ? '' : phase.start;
  const baseEnd = fromItems ? '' : phase.end;
  const [start, setStart] = useState(goLive ? baseEnd || baseStart : baseStart);
  const [end, setEnd] = useState(goLive ? baseEnd || baseStart : baseEnd);
  const [md, setMd] = useState(String(phase.md || ''));
  const [autoMd, setAutoMd] = useState(phase.autoMd);
  const [color, setColor] = useState(phase.color);
  const [error, setError] = useState<string | null>(null);
  const workDays = countWorkingDays(start, end);

  return (
    <form
      className="contents"
      onSubmit={e => {
        e.preventDefault();
        if (!name.trim()) return setError('Phase name is required.');
        if (start && end && start > end) return setError('The start date is after the end date.');
        const patch: Partial<NewPhase> = {};
        if (name.trim() !== phase.name) patch.name = name.trim();
        if (owner.trim() !== phase.owner) patch.owner = owner.trim();
        // A date without its pair becomes a one-day phase
        const s = start || end;
        const en = end || start;
        if (!hasSubPhases && (s !== baseStart || en !== baseEnd)) {
          patch.start = s;
          patch.end = en;
        }
        if (autoMd !== phase.autoMd) patch.autoMd = autoMd;
        if (!autoMd && (Number(md) || 0) !== phase.md) patch.md = Number(md) || 0;
        if (color !== phase.color) patch.color = color;
        if (Object.keys(patch).length) onSave(patch);
        onClose();
      }}
    >
      <div className="overflow-auto px-6 py-5 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Phase name *">
            <input autoFocus className={input} value={name} onChange={e => setName(e.target.value)} />
          </Field>
          <Field label="Who (PIC)">
            <input className={input} value={owner} onChange={e => setOwner(e.target.value)} />
          </Field>
        </div>
        {fromItems && (
          <p className="text-sm text-gray-600 bg-blue-50 border border-blue-100 rounded-lg px-3 py-2">
            No dates set, so the plan shows the span of its action items ({fmtRange(phase.start, phase.end)}). Enter dates below to set them yourself.
          </p>
        )}
        {hasSubPhases ? (
          <p className="text-sm text-gray-600 bg-violet-50 border border-violet-100 rounded-lg px-3 py-2">
            Dates and work days come from the sub-phases ({fmtRange(phase.start, phase.end)}). Edit the sub-phases to change them.
          </p>
        ) : goLive ? (
          <Field label="Go-live date">
            <input
              type="date"
              className={input}
              value={start}
              onChange={e => {
                setStart(e.target.value);
                setEnd(e.target.value);
              }}
            />
          </Field>
        ) : (
          <div className="grid grid-cols-3 gap-3 items-end">
            <Field label="Start">
              <input type="date" className={input} value={start} onChange={e => setStart(e.target.value)} />
            </Field>
            <Field label="End">
              <input type="date" className={input} min={start || undefined} value={end} onChange={e => setEnd(e.target.value)} />
            </Field>
            <div className="pb-2 text-[15px]">
              <span className="block text-sm text-gray-500">Work days</span>
              <b className="tabular-nums">{workDays || '–'}</b>
            </div>
          </div>
        )}
        {!goLive && !hasSubPhases && (
          <div>
            <span className="flex items-center justify-between text-sm font-medium text-gray-700 mb-1">
              MD
              <label className="flex items-center gap-1.5 font-normal cursor-pointer">
                <input type="checkbox" checked={autoMd} onChange={e => setAutoMd(e.target.checked)} />
                Auto (= work days)
              </label>
            </span>
            <input
              type="number"
              min={0}
              step={0.25}
              disabled={autoMd}
              className={clsx(input, autoMd && 'bg-gray-50 text-gray-500')}
              value={autoMd ? workDays : md}
              onChange={e => setMd(e.target.value)}
            />
          </div>
        )}
        <div>
          <span className="block text-sm font-medium text-gray-700 mb-1.5">Colour</span>
          <div className="flex flex-wrap gap-2">
            {Object.entries(PHASE_COLORS).map(([key, c]) => (
              <button
                key={key}
                type="button"
                title={c.label}
                onClick={() => setColor(key)}
                className={clsx('w-7 h-7 rounded-full', c.bg, color === key ? 'ring-2 ring-offset-2 ring-gray-900' : 'opacity-70 hover:opacity-100')}
              />
            ))}
          </div>
        </div>
        {error && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">{error}</div>}
      </div>
      <Footer
        onClose={onClose}
        onDelete={
          onDelete
            ? () => {
                onClose();
                onDelete();
              }
            : undefined
        }
        deleteLabel="Delete phase"
      />
    </form>
  );
}

function ItemForm({
  item,
  phases,
  onSave,
  onDelete,
  onClose,
}: {
  item: ActionItem;
  phases: ProjectPhase[];
  onSave: (item: ActionItem) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(item.text);
  const [owner, setOwner] = useState(item.owner);
  const [start, setStart] = useState(item.start ?? '');
  const [due, setDue] = useState(item.due);
  const [phase, setPhase] = useState(item.phase ?? '');
  const [done, setDone] = useState(item.done);
  return (
    <form
      className="contents"
      onSubmit={e => {
        e.preventDefault();
        if (!text.trim() || (start && due && start > due)) return;
        onSave({ ...item, text: text.trim(), owner: owner.trim(), start, due: due || start, phase, done });
        onClose();
      }}
    >
      <div className="overflow-auto px-6 py-5 space-y-4">
        <Field label="What needs to be done *">
          <input autoFocus className={input} value={text} onChange={e => setText(e.target.value)} />
        </Field>
        <Field label="Who (PIC)">
          <input className={input} value={owner} onChange={e => setOwner(e.target.value)} />
        </Field>
        <div className="grid grid-cols-3 gap-3 items-end">
          <Field label="Start date">
            <input type="date" className={input} value={start} onChange={e => setStart(e.target.value)} />
          </Field>
          <Field label="End date">
            <input type="date" className={input} min={start || undefined} value={due} onChange={e => setDue(e.target.value)} />
          </Field>
          <div className="pb-2 text-[15px]">
            <span className="block text-sm text-gray-500">Work days</span>
            <b className="tabular-nums">{countWorkingDays(start || due, due || start) || '–'}</b>
          </div>
        </div>
        {start && due && start > due && (
          <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">The start date is after the end date.</div>
        )}
        <div className="grid grid-cols-2 gap-3 items-end">
          <Field label="Phase">
            <select className={input} value={phase} onChange={e => setPhase(e.target.value)}>
              <option value="">No phase</option>
              {phases.map(p => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
            </select>
          </Field>
          <label className="flex items-center gap-2 pb-2.5 cursor-pointer select-none">
            <input type="checkbox" className="w-5 h-5" checked={done} onChange={e => setDone(e.target.checked)} />
            <span className="text-[15px] text-gray-800">Done</span>
          </label>
        </div>
      </div>
      <Footer
        onClose={onClose}
        onDelete={() => {
          if (!window.confirm(`Delete “${item.text}”?`)) return;
          onClose();
          onDelete();
        }}
        disabled={!text.trim()}
      />
    </form>
  );
}

const fmtRange = (a: string, b: string) => (a && b ? `${a} – ${b}` : 'no dates yet');
