import { useEffect, useState } from 'react';
import { X, Loader2, Plus, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import type { ReleaseData } from '../types';
import { DEFAULT_PHASES, PHASE_COLORS, TYPE_OPTIONS, isGoLivePhase, nextPhaseColor, phaseColor, phaseMd } from '../utils';
import type { NewPhase, StatusOption } from '../api';

type NewRelease = Omit<ReleaseData, 'id' | 'phases'>;

interface Props {
  ownerSuggestions: string[];
  statusOptions: StatusOption[];
  onSubmit: (row: NewRelease, phases: NewPhase[]) => Promise<void>;
  onClose: () => void;
}

const blank: NewRelease = {
  name: '',
  type: 'Feature',
  status: 'Not Started',
  releaseDate: '',
  totalMd: 0,
  firstWorkDate: '',
  lastWorkDate: '',
  gallery: '',
};

/** Form rows carry a local key so phases can be added/removed before anything is saved. */
type PhaseDraft = NewPhase & { key: number };

let draftKey = 0;
const draft = (p: Pick<NewPhase, 'name' | 'color' | 'autoMd'>): PhaseDraft => ({
  key: ++draftKey,
  parentId: null,
  owner: '',
  start: '',
  end: '',
  md: 0,
  position: 0,
  ...p,
});

const inputCls =
  'w-full px-2.5 py-1.5 border border-gray-200 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400';

const GRID = 'grid grid-cols-[150px_1fr_1fr_1fr_80px_28px] gap-2';

export function ProjectFormModal({ ownerSuggestions, statusOptions, onSubmit, onClose }: Props) {
  const [form, setForm] = useState<NewRelease>(() => ({ ...blank, status: statusOptions[0]?.status ?? blank.status }));
  const [phases, setPhases] = useState<PhaseDraft[]>(() => DEFAULT_PHASES.map(draft));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !saving && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose, saving]);

  const set = (key: keyof NewRelease, value: string) => setForm(f => ({ ...f, [key]: value }));
  const setPhase = (key: number, patch: Partial<NewPhase>) =>
    setPhases(ps => ps.map(p => (p.key === key ? { ...p, ...patch } : p)));

  const totalMd = phases.reduce((sum, p) => sum + phaseMd(p), 0);

  const validate = (): string | null => {
    if (!form.name.trim()) return 'Project name is required.';
    for (const p of phases) {
      if (!p.name.trim()) return 'Every phase needs a name.';
      if (p.start && p.end && p.start > p.end) return `${p.name}: start date is after end date.`;
    }
    return null;
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = validate();
    if (problem) return setError(problem);
    setSaving(true);
    setError(null);
    const rows: NewPhase[] = phases.map(({ key: _key, ...p }, position) => ({
      ...p,
      name: p.name.trim(),
      owner: p.owner.trim(),
      md: phaseMd(p),
      position,
    }));
    try {
      await onSubmit({ ...form, name: form.name.trim() }, rows);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={() => !saving && onClose()}>
      <form
        onSubmit={submit}
        onMouseDown={e => e.stopPropagation()}
        className="bg-white rounded-xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">Add project</h2>
          <button type="button" onClick={onClose} className="p-1 text-gray-400 hover:text-gray-900 rounded">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-auto px-6 py-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <label className="sm:col-span-4 text-sm">
              <span className="block text-gray-600 mb-1">Project name *</span>
              <input autoFocus className={inputCls} value={form.name} onChange={e => set('name', e.target.value)} />
            </label>
            <label className="text-sm">
              <span className="block text-gray-600 mb-1">Type</span>
              <select className={inputCls} value={form.type} onChange={e => set('type', e.target.value)}>
                {TYPE_OPTIONS.map(t => <option key={t}>{t}</option>)}
              </select>
            </label>
            <label className="text-sm">
              <span className="block text-gray-600 mb-1">Status</span>
              <select className={inputCls} value={form.status} onChange={e => set('status', e.target.value)}>
                {statusOptions.map(s => <option key={s.status} value={s.status} title={s.description}>{s.status}</option>)}
              </select>
            </label>
            <div className="text-sm">
              <span className="block text-gray-600 mb-1">Total MD</span>
              <div className="px-2.5 py-1.5 text-gray-900 font-medium tabular-nums">{totalMd.toFixed(2)}</div>
            </div>
          </div>

          <div>
            <div className={clsx(GRID, 'text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5')}>
              <span>Phase</span><span>Owner</span><span>Start</span><span>End</span><span>MD</span><span />
            </div>
            <div className="space-y-2">
              {phases.map(p => (
                <div key={p.key} className={clsx(GRID, 'items-center')}>
                  <div className="flex items-center gap-1.5">
                    <select
                      title="Colour"
                      value={p.color}
                      onChange={e => setPhase(p.key, { color: e.target.value })}
                      className={clsx('flex-none w-4 h-4 rounded-sm appearance-none cursor-pointer text-transparent', phaseColor(p.color).bg)}
                    >
                      {Object.entries(PHASE_COLORS).map(([k, c]) => <option key={k} value={k} className="text-gray-900">{c.label}</option>)}
                    </select>
                    <input className={inputCls} value={p.name} onChange={e => setPhase(p.key, { name: e.target.value })} />
                  </div>
                  <input
                    className={inputCls}
                    list="owner-suggestions"
                    value={p.owner}
                    onChange={e => setPhase(p.key, { owner: e.target.value })}
                  />
                  {isGoLivePhase(p) ? (
                    // Go-live is one day (the release date): start = end
                    <input
                      type="date"
                      title="Go-live / release date"
                      className={clsx(inputCls, 'col-span-2')}
                      value={p.end || p.start}
                      onChange={e => setPhase(p.key, { start: e.target.value, end: e.target.value })}
                    />
                  ) : (
                    <>
                      <input type="date" className={inputCls} value={p.start} onChange={e => setPhase(p.key, { start: e.target.value })} />
                      <input
                        type="date"
                        className={inputCls}
                        min={p.start || undefined}
                        value={p.end}
                        onChange={e => setPhase(p.key, { end: e.target.value })}
                      />
                    </>
                  )}
                  <input
                    type="number"
                    min={0}
                    step={0.25}
                    disabled={p.autoMd}
                    title={p.autoMd ? 'Working days between start and end' : undefined}
                    className={clsx(inputCls, p.autoMd && 'bg-gray-50 text-gray-500')}
                    value={p.autoMd ? phaseMd(p) || '' : p.md || ''}
                    onChange={e => setPhase(p.key, { md: Number(e.target.value) || 0 })}
                  />
                  <button
                    type="button"
                    title="Remove phase"
                    onClick={() => setPhases(ps => ps.filter(x => x.key !== p.key))}
                    className="p-1 text-gray-300 hover:text-red-600 rounded"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setPhases(ps => [...ps, draft({ name: '', color: nextPhaseColor(ps), autoMd: false })])}
              className="mt-2 flex items-center gap-1 px-2 py-1 -ml-2 rounded-md text-sm text-blue-700 hover:bg-blue-50"
            >
              <Plus className="w-4 h-4" /> Add phase
            </button>
            <datalist id="owner-suggestions">
              {ownerSuggestions.map(o => <option key={o} value={o} />)}
            </datalist>
            <p className="text-xs text-gray-400 mt-2">
              Dates can be left empty and set later on the timeline. Development MD follows its dates (working days); change
              that per phase from the phase’s ⋯ menu.
            </p>
          </div>

          {error && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">{error}</div>}
        </div>

        <div className="flex justify-end gap-2 px-6 py-4 border-t border-gray-200">
          <button type="button" onClick={onClose} disabled={saving} className="px-4 py-2 text-sm text-gray-700 rounded-lg hover:bg-gray-100">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#01082F] hover:bg-[#1a2150] rounded-lg disabled:opacity-60"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {saving ? 'Saving…' : 'Add project'}
          </button>
        </div>
      </form>
    </div>
  );
}
