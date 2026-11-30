import { useEffect, useMemo, useState } from 'react';
import { X, Loader2, Download } from 'lucide-react';
import clsx from 'clsx';
import type { ReleaseData } from '../types';
import { isGoLivePhase, phaseTreeWorkDays, toISODate } from '../utils';
import { entryColor, entryDateLabel, exportTimelinePptx, type TimelineEntry } from '../exportTimeline';
import { FinishFlag } from './FinishFlag';

interface Candidate extends TimelineEntry {
  key: string;
  kind: 'phase' | 'item';
  /** Phase the item belongs to (for indenting in the picker). */
  parent?: string;
}

const input =
  'w-full px-3 py-2 border border-gray-300 rounded-lg text-[15px] bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500';

/** Pick which phases / action items go on the timeline slide, then download it as .pptx. */
export function ExportDialog({ project, onClose }: { project: ReleaseData; onClose: () => void }) {
  const candidates = useMemo(() => {
    const items = project.actionItems ?? [];
    const out: Candidate[] = [];
    for (const p of project.phases) {
      const goLive = isGoLivePhase(p);
      const days = phaseTreeWorkDays(project.phases, p, project.actionItems);
      out.push({
        key: `p:${p.id}`,
        kind: 'phase',
        name: p.name,
        start: p.start,
        end: p.end,
        note: goLive || !days ? '' : `(${days} MD)`,
        goLive,
      });
      for (const a of items.filter(i => i.phase === String(p.id))) {
        out.push({ key: `i:${a.id}`, kind: 'item', parent: p.name, name: a.text, start: a.start ?? '', end: a.due, note: a.owner });
      }
    }
    const phaseIds = new Set(project.phases.map(p => String(p.id)));
    for (const a of items.filter(i => !i.phase || !phaseIds.has(i.phase))) {
      out.push({ key: `i:${a.id}`, kind: 'item', parent: '', name: a.text, start: a.start ?? '', end: a.due, note: a.owner });
    }
    return out;
  }, [project]);

  // Phases with dates start ticked; action items are opt-in
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set(candidates.filter(c => c.kind === 'phase' && (c.start || c.end)).map(c => c.key))
  );
  const [title, setTitle] = useState(project.name);
  const [subtitle, setSubtitle] = useState('Project timeline');
  const [asOf, setAsOf] = useState(toISODate(new Date()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose, busy]);

  // Slide order: by date (undated ones first, in their list order)
  const entries = useMemo(
    () =>
      candidates
        .filter(c => picked.has(c.key))
        .map((c, i) => ({ c, i, k: c.start || c.end || '' }))
        .sort((a, b) => a.k.localeCompare(b.k) || a.i - b.i)
        .map(x => x.c),
    [candidates, picked]
  );

  const toggle = (key: string) =>
    setPicked(s => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      await exportTimelinePptx(
        { title: title.trim() || project.name, subtitle, asOf, entries },
        `${(title.trim() || project.name).replace(/[\\/:*?"<>|]+/g, ' ')} - timeline.pptx`
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" onMouseDown={() => !busy && onClose()}>
      <div onMouseDown={e => e.stopPropagation()} className="bg-white rounded-xl shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">Export timeline (.pptx)</h2>
          <button type="button" onClick={onClose} className="p-1 text-gray-400 hover:text-gray-900 rounded">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-auto px-6 py-5 space-y-5">
          <div className="grid grid-cols-3 gap-3">
            <label className="col-span-3 block">
              <span className="block text-sm font-medium text-gray-700 mb-1">Title</span>
              <input className={input} value={title} onChange={e => setTitle(e.target.value)} />
            </label>
            <label className="col-span-2 block">
              <span className="block text-sm font-medium text-gray-700 mb-1">Subtitle</span>
              <input className={input} value={subtitle} onChange={e => setSubtitle(e.target.value)} />
            </label>
            <label className="block">
              <span className="block text-sm font-medium text-gray-700 mb-1">Update as of</span>
              <input type="date" className={input} value={asOf} onChange={e => setAsOf(e.target.value)} />
            </label>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium text-gray-700">Show on the slide</span>
              <span className="flex gap-2 text-sm">
                <button type="button" className="text-blue-700 hover:underline" onClick={() => setPicked(new Set(candidates.map(c => c.key)))}>
                  All
                </button>
                <button type="button" className="text-blue-700 hover:underline" onClick={() => setPicked(new Set())}>
                  None
                </button>
              </span>
            </div>
            <ul className="border border-gray-200 rounded-lg divide-y divide-gray-100">
              {candidates.map((c, i) => {
                const header = c.kind === 'item' && c.parent === '' && candidates[i - 1]?.parent !== '';
                return (
                  <li key={c.key}>
                    {header && <div className="px-3 py-1.5 text-xs font-semibold text-gray-500 bg-gray-50">Action items (no phase)</div>}
                    <label className={clsx('flex items-center gap-3 py-2 pr-3 cursor-pointer hover:bg-gray-50', c.kind === 'item' ? 'pl-10' : 'pl-3')}>
                      <input type="checkbox" className="w-4 h-4" checked={picked.has(c.key)} onChange={() => toggle(c.key)} />
                      <span className="w-3 h-3 rounded-full flex-none" style={{ background: `#${entryColor(c)}` }} />
                      {c.goLive && <FinishFlag className="w-3.5 h-4 flex-none" />}
                      <span className={clsx('flex-1 min-w-0', c.kind === 'phase' ? 'font-medium text-gray-900' : 'text-gray-700')}>
                        {c.name}
                        {c.note && <span className="text-gray-400"> · {c.note}</span>}
                      </span>
                      <span className="flex-none text-sm text-gray-500 tabular-nums">{entryDateLabel(c) || 'No date'}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 text-xs text-gray-500">
              Circles: <b className="text-[#5B2BDB]">purple</b> = date has passed, <b className="text-amber-600">yellow</b> = in progress today,{' '}
              <b className="text-gray-500">gray</b> = not started yet. Items are placed in date order.
            </p>
          </div>

          {/* Mini preview of the order */}
          {entries.length > 0 && (
            <div className="rounded-lg bg-gray-50 border border-gray-200 px-4 py-3">
              <div className="text-xs font-medium text-gray-500 mb-2">Slide order ({entries.length})</div>
              <div className="flex flex-wrap items-center gap-x-1 gap-y-2 text-xs">
                {entries.map((e, i) => (
                  <span key={i} className="flex items-center gap-1">
                    {i > 0 && <span className="text-gray-300">→</span>}
                    <span className="w-2.5 h-2.5 rounded-full" style={{ background: `#${entryColor(e)}` }} />
                    <span className="text-gray-800">{e.name}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {error && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">{error}</div>}
        </div>

        <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-gray-200">
          <button type="button" onClick={onClose} disabled={busy} className="px-4 py-2 text-sm text-gray-700 rounded-lg hover:bg-gray-100">
            Cancel
          </button>
          <button
            type="button"
            onClick={download}
            disabled={busy || !entries.length}
            className="flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-[#01082F] hover:bg-[#1a2150] rounded-lg disabled:opacity-40"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Download .pptx
          </button>
        </div>
      </div>
    </div>
  );
}
