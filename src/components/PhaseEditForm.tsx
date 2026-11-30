import { useState } from 'react';
import clsx from 'clsx';
import type { ProjectPhase } from '../types';
import type { NewPhase } from '../api';
import { PHASE_COLORS, countWorkingDays } from '../utils';

interface Props {
  phase: ProjectPhase;
  ownerListId?: string;
  onSave: (patch: Partial<NewPhase>) => void;
}

const inputCls =
  'w-full px-2 py-1 border border-gray-200 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400';

/** Edits one phase's name, owner, MD (or auto MD) and colour. Sends only the fields that changed. */
export function PhaseEditForm({ phase, ownerListId, onSave }: Props) {
  const [name, setName] = useState(phase.name);
  const [owner, setOwner] = useState(phase.owner);
  const [md, setMd] = useState(String(phase.md || ''));
  const [autoMd, setAutoMd] = useState(phase.autoMd);
  const [color, setColor] = useState(phase.color);
  const autoValue = countWorkingDays(phase.start, phase.end);

  const patch: Partial<NewPhase> = {};
  if (name.trim() && name.trim() !== phase.name) patch.name = name.trim();
  if (owner.trim() !== phase.owner) patch.owner = owner.trim();
  if (autoMd !== phase.autoMd) patch.autoMd = autoMd;
  if (!autoMd && (Number(md) || 0) !== phase.md) patch.md = Number(md) || 0;
  if (color !== phase.color) patch.color = color;
  const dirty = Object.keys(patch).length > 0;

  return (
    <form
      className="w-64 px-3 pt-1.5 pb-2.5 mb-1 border-b border-gray-100 space-y-2"
      onSubmit={e => {
        e.preventDefault();
        if (dirty) onSave(patch);
      }}
    >
      <label className="block">
        <span className="block text-[11px] font-medium text-gray-500 mb-0.5">Phase name</span>
        <input autoFocus className={inputCls} value={name} onChange={e => setName(e.target.value)} />
      </label>
      <label className="block">
        <span className="block text-[11px] font-medium text-gray-500 mb-0.5">Owner</span>
        <input className={inputCls} list={ownerListId} value={owner} onChange={e => setOwner(e.target.value)} />
      </label>
      <div>
        <span className="flex items-center justify-between text-[11px] font-medium text-gray-500 mb-0.5">
          MD
          <label className="flex items-center gap-1 font-normal cursor-pointer" title="MD = working days between the phase dates">
            <input type="checkbox" checked={autoMd} onChange={e => setAutoMd(e.target.checked)} />
            Auto (working days)
          </label>
        </span>
        <input
          type="number"
          min={0}
          step={0.25}
          disabled={autoMd}
          className={clsx(inputCls, autoMd && 'bg-gray-50 text-gray-400')}
          value={autoMd ? autoValue : md}
          onChange={e => setMd(e.target.value)}
        />
      </div>
      <div>
        <span className="block text-[11px] font-medium text-gray-500 mb-1">Colour</span>
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(PHASE_COLORS).map(([key, c]) => (
            <button
              key={key}
              type="button"
              title={c.label}
              onClick={() => setColor(key)}
              className={clsx('w-5 h-5 rounded-full', c.bg, color === key ? 'ring-2 ring-offset-1 ring-gray-900' : 'opacity-70 hover:opacity-100')}
            />
          ))}
        </div>
      </div>
      <button
        type="submit"
        disabled={!dirty}
        className="w-full py-1.5 rounded-md text-xs font-medium text-white bg-[#01082F] hover:bg-[#1a2150] disabled:opacity-40"
      >
        Save
      </button>
    </form>
  );
}
