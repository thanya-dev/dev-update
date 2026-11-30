import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Images, LocateFixed, Check } from 'lucide-react';
import { differenceInCalendarDays, format, isValid, parseISO, startOfDay } from 'date-fns';
import clsx from 'clsx';
import type { ReleaseData } from '../types';
import { isGoLivePhase, statusColors, toImageUrl } from '../utils';
import { FinishFlag } from './FinishFlag';
import { useIsMobile } from '../hooks/useIsMobile';

interface Props {
  projects: ReleaseData[];
  /** Opens the project's details (Gallery tab first when it has images). */
  onOpen: (project: ReleaseData) => void;
}

// Brand colours
const NAVY = '#01082F';
const PURPLE = '#5B2BDB';
const LAVENDER = '#DCD6FC';

const STEP = 270; // px between features on the axis
const PAD = 190; // space before the first / after the last feature
const CARD_W = 236;

const galleryOf = (p: ReleaseData) =>
  (p.gallery ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
    .map(toImageUrl);

/** One card per Go-live: a project's main Go-live, plus each sub-phase Go-live (labelled with its parent phase). */
type Entry = { key: string; project: ReleaseData; date: Date; images: string[]; part?: string };

/**
 * Horizontal Go-live timeline: every feature is a speech-bubble card (screenshot, date, name,
 * status) pointing at its date on the axis, alternating above / below. Wheel, drag or arrows to
 * move; it opens on today.
 */
export function TimelineView({ projects, onOpen }: Props) {
  const today = startOfDay(new Date());
  const isMobile = useIsMobile();

  const entries = useMemo<Entry[]>(
    () =>
      projects
        .flatMap(project => {
          const images = galleryOf(project);
          const seen = new Set<string>();
          return project.phases
            .filter(isGoLivePhase)
            .map(ph => {
              const date = parseISO(ph.end || ph.start || '');
              const parent = ph.parentId != null ? project.phases.find(x => x.id === ph.parentId) : undefined;
              return { key: `${project.id}:${ph.id}`, project, date, images, part: parent?.name };
            })
            .filter(e => {
              // one card per project and day
              const k = isValid(e.date) ? e.date.toDateString() : '';
              if (!k || seen.has(k)) return false;
              seen.add(k);
              return true;
            });
        })
        .sort((a, b) => +a.date - +b.date || a.project.name.localeCompare(b.project.name)),
    [projects]
  );
  const scheduledProjects = new Set(entries.map(e => e.project.id)).size;
  const unscheduled = projects.length - scheduledProjects;
  const upcoming = entries.filter(e => e.date >= today).length;

  // "Today" sits halfway between the last past feature and the first upcoming one
  const todayIndex = entries.findIndex(e => e.date >= today);
  const todayX = PAD + (todayIndex < 0 ? entries.length - 0.5 : todayIndex - 0.5) * STEP;
  const width = PAD * 2 + Math.max(0, entries.length - 1) * STEP;

  // A divider before the first feature of every month (bolder when the year changes)
  const dividers = entries.flatMap((e, i) => {
    const prev = entries[i - 1]?.date;
    const sameMonth = prev && prev.getFullYear() === e.date.getFullYear() && prev.getMonth() === e.date.getMonth();
    if (sameMonth) return [];
    const year = !prev || prev.getFullYear() !== e.date.getFullYear();
    return [{ key: format(e.date, 'yyyy-MM'), x: PAD + (i - 0.5) * STEP, year, label: format(e.date, year ? 'MMM yyyy' : 'MMM') }];
  });

  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = Math.max(0, todayX - el.clientWidth / 2);
  }, [todayX]);

  // Vertical wheel scrolls sideways
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Drag to pan (a drag doesn't count as a click on a card)
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);

  const scrollBy = (dx: number) => scroller.current?.scrollBy({ left: dx, behavior: 'smooth' });
  const toToday = () => {
    const el = scroller.current;
    if (el) el.scrollTo({ left: Math.max(0, todayX - el.clientWidth / 2), behavior: 'smooth' });
  };

  if (isMobile) return <MobileTimeline entries={entries} today={today} upcoming={upcoming} onOpen={onOpen} />;

  return (
    <div
      className="flex-1 min-h-0 flex flex-col overflow-hidden"
      style={{
        background: `radial-gradient(circle at 1px 1px, ${PURPLE}14 1px, transparent 0) 0 0 / 22px 22px, linear-gradient(180deg, #FBFAFF 0%, #F3F0FF 100%)`,
      }}
    >
      {/* Title bar */}
      <div className="flex-none flex flex-wrap items-center justify-between gap-4 px-10 pt-6 pb-2">
        <div>
          <p className="text-[11px] font-semibold tracking-[0.25em] uppercase" style={{ color: PURPLE }}>
            Release roadmap
          </p>
          <h2 className="mt-1 text-[28px] font-bold leading-tight" style={{ color: NAVY }}>
            Feature Go-live Timeline
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-full bg-white shadow-sm text-gray-600">
              <b style={{ color: NAVY }}>{scheduledProjects}</b> features · <b style={{ color: NAVY }}>{entries.length}</b> go-lives
            </span>
            <span className="px-2.5 py-1 rounded-full bg-white shadow-sm text-gray-600">
              <b style={{ color: PURPLE }}>{upcoming}</b> upcoming
            </span>
            {unscheduled > 0 && <span className="px-2.5 py-1 rounded-full bg-white/70 text-gray-400">{unscheduled} without a Go-live date</span>}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden lg:inline text-xs text-gray-400 mr-2">Scroll or drag · click a card to open its gallery</span>
          <button type="button" onClick={() => scrollBy(-STEP * 3)} className="w-10 h-10 grid place-items-center rounded-full bg-white shadow-sm ring-1 ring-black/5 hover:shadow-md text-gray-700" title="Earlier">
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={toToday}
            className="h-10 flex items-center gap-1.5 px-4 rounded-full text-sm font-semibold text-white shadow-sm hover:shadow-md"
            style={{ background: NAVY }}
          >
            <LocateFixed className="w-4 h-4" /> Today
          </button>
          <button type="button" onClick={() => scrollBy(STEP * 3)} className="w-10 h-10 grid place-items-center rounded-full bg-white shadow-sm ring-1 ring-black/5 hover:shadow-md text-gray-700" title="Later">
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Track */}
      <div
        ref={scroller}
        className={clsx('flex-1 min-h-0 overflow-x-auto overflow-y-hidden select-none [scrollbar-width:thin]', dragging ? 'cursor-grabbing' : 'cursor-grab')}
        onPointerDown={e => {
          if (e.button !== 0) return;
          drag.current = { x: e.clientX, left: scroller.current!.scrollLeft, moved: false };
        }}
        onPointerMove={e => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          if (!d.moved && Math.abs(dx) > 4) {
            d.moved = true;
            setDragging(true);
          }
          if (d.moved) scroller.current!.scrollLeft = d.left - dx;
        }}
        onPointerUp={() => {
          setDragging(false);
          setTimeout(() => (drag.current = null), 0);
        }}
        onPointerLeave={() => {
          setDragging(false);
          drag.current = null;
        }}
      >
        <div className="relative h-full" style={{ width, minHeight: 620 }}>
          {/* Axis */}
          <div
            className="absolute left-0 right-0 top-1/2 h-[3px] -translate-y-1/2"
            style={{ background: `linear-gradient(to right, transparent, ${PURPLE} 6%, ${NAVY} 50%, ${PURPLE} 94%, transparent)` }}
          />

          {/* Month / year dividers: a line wherever the month changes between two features */}
          {dividers.map(d => (
            <div key={d.key} className="absolute top-0 bottom-0 z-[1] pointer-events-none" style={{ left: d.x }}>
              <div
                className="absolute top-9 bottom-4 -translate-x-1/2"
                style={
                  d.year
                    ? { width: 2, background: `linear-gradient(to bottom, ${NAVY}55, ${NAVY}22)` }
                    : { width: 0, borderLeft: `1.5px dashed ${PURPLE}40` }
                }
              />
              <span
                className="absolute top-2 -translate-x-1/2 whitespace-nowrap rounded-full font-bold shadow-sm"
                style={
                  d.year
                    ? { background: NAVY, color: '#fff', fontSize: 13, padding: '3px 12px', letterSpacing: '0.04em' }
                    : { background: '#fff', color: PURPLE, fontSize: 11, padding: '2px 10px', letterSpacing: '0.12em', textTransform: 'uppercase', boxShadow: `inset 0 0 0 1px ${PURPLE}33` }
                }
              >
                {d.label}
              </span>
            </div>
          ))}

          {/* Today */}
          {entries.length > 0 && (
            <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-[3]" style={{ left: todayX }}>
              <span className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-white text-xs font-bold text-red-600 shadow-md ring-2 ring-red-500 whitespace-nowrap">
                <span className="relative flex w-2 h-2">
                  <span className="absolute inline-flex w-full h-full rounded-full bg-red-400 opacity-75 animate-ping" />
                  <span className="relative inline-flex w-2 h-2 rounded-full bg-red-500" />
                </span>
                Today · {format(today, 'd MMM')}
              </span>
            </div>
          )}

          {entries.map((e, i) => (
            <Milestone
              key={e.key}
              entry={e}
              x={PAD + i * STEP}
              above={i % 2 === 0}
              past={e.date < today}
              onOpen={() => {
                if (!drag.current?.moved) onOpen(e.project);
              }}
            />
          ))}

          {entries.length === 0 && (
            <div className="absolute inset-0 grid place-items-center text-gray-500">No features with a Go-live date yet.</div>
          )}
        </div>
      </div>
    </div>
  );
}

function Milestone({ entry, x, above, past, onOpen }: { entry: Entry; x: number; above: boolean; past: boolean; onOpen: () => void }) {
  const { date } = entry;
  return (
    <motion.div
      className="absolute top-1/2 z-[4]"
      style={{ left: x }}
      initial={{ opacity: 0, y: above ? -28 : 28 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
    >
      {/* Date chip on the axis */}
      <span
        className={clsx(
          'absolute -translate-x-1/2 -translate-y-1/2 flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap shadow-sm',
          past ? 'text-white' : 'bg-white'
        )}
        style={past ? { background: PURPLE } : { color: NAVY, boxShadow: `inset 0 0 0 2px ${NAVY}` }}
      >
        {past ? <Check className="w-3 h-3" strokeWidth={3} /> : <FinishFlag className="w-3 h-3.5" />}
        {format(date, 'd MMM')}
      </span>

      {/* Card: a speech bubble pointing at the date */}
      <BubbleCard
        entry={entry}
        past={past}
        tail={above ? 'down' : 'up'}
        onOpen={onOpen}
        className="absolute"
        // Layout as inline styles so the card holds its place even before new utility classes are built
        style={{ width: CARD_W, marginLeft: -CARD_W / 2, ...(above ? { bottom: 30 } : { top: 30 }) }}
      />
    </motion.div>
  );
}

/** Speech-bubble card: screenshot(s) that slide on hover, Go-live date, name, part, status; tail points at the axis. */
function BubbleCard({
  entry,
  past,
  tail,
  onOpen,
  className,
  style,
}: {
  entry: Entry;
  past: boolean;
  tail: 'down' | 'up' | 'left';
  onOpen: () => void;
  className?: string;
  style?: React.CSSProperties;
}) {
  const { project, date, images, part } = entry;
  const [hover, setHover] = useState(false);
  const [shown, setShown] = useState(0);
  const daysAway = differenceInCalendarDays(date, startOfDay(new Date()));

  // Slide through the gallery while hovered
  useEffect(() => {
    if (!hover || images.length < 2) return;
    const t = setInterval(() => setShown(i => (i + 1) % images.length), 1300);
    return () => clearInterval(t);
  }, [hover, images.length]);

  return (
      <motion.button
        type="button"
        onClick={onOpen}
        onHoverStart={() => setHover(true)}
        onHoverEnd={() => {
          setHover(false);
          setShown(0);
        }}
        whileHover={tail === 'left' ? { x: 4 } : { y: tail === 'down' ? -6 : 6 }}
        transition={{ type: 'spring', stiffness: 320, damping: 22 }}
        className={clsx('group text-left focus:outline-none', past && 'opacity-90 hover:opacity-100', className)}
        style={style}
        title={images.length ? `Open ${project.name} gallery (${images.length})` : `Open ${project.name}`}
      >
        <span
          className="block transition-shadow duration-300 shadow-md group-hover:shadow-xl"
          style={{ background: LAVENDER, borderRadius: 22, padding: 7 }}
        >
          <span className="block overflow-hidden bg-white" style={{ borderRadius: 16 }}>
            {/* Screenshot(s) */}
            <span className="relative block aspect-[16/10] bg-[#F1EEFF]">
              {images.length ? (
                images.map((src, i) => (
                  <img
                    key={src}
                    src={src}
                    alt=""
                    draggable={false}
                    loading="lazy"
                    className={clsx(
                      'absolute inset-0 w-full h-full object-cover object-top transition-all duration-700',
                      i === shown ? 'opacity-100 scale-100' : 'opacity-0 scale-105',
                      past && 'saturate-[0.85]'
                    )}
                  />
                ))
              ) : (
                <span className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-[#8B7FD9]">
                  <FinishFlag className="w-7 h-8 opacity-80" />
                  <span className="text-[11px] font-medium">No screenshots yet</span>
                </span>
              )}
              {images.length > 1 && (
                <span className="absolute bottom-2 right-2 flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/55 backdrop-blur-sm text-white text-[10px] font-medium">
                  <Images className="w-3 h-3" /> {images.length}
                </span>
              )}
              {!past && daysAway <= 30 && (
                <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-amber-400 text-[10px] font-bold text-amber-950 shadow-sm">
                  {daysAway === 0 ? 'Today' : `In ${daysAway} day${daysAway > 1 ? 's' : ''}`}
                </span>
              )}
            </span>

            {/* Text */}
            <span className="block px-3.5 pt-2.5 pb-3">
              <span className="block text-[11px] font-bold tracking-[0.14em] uppercase" style={{ color: past ? PURPLE : NAVY }}>
                Go-live · {format(date, 'd MMM yyyy')}
              </span>
              <span className="mt-1 block text-[14px] font-semibold leading-snug text-gray-900 line-clamp-2">{project.name}</span>
              {part && (
                <span className="mt-0.5 block text-[12px] font-medium leading-snug line-clamp-1" style={{ color: PURPLE }} title={part}>
                  › {part}
                </span>
              )}
              <span
                className={clsx('mt-2 inline-block px-2 py-0.5 rounded-full border text-[10px] font-semibold', statusColors[project.status] || 'bg-gray-100 text-gray-700 border-gray-200')}
              >
                {project.status}
              </span>
            </span>
          </span>
        </span>
        {/* Tail */}
        {tail === 'left' ? (
          <span
            className="absolute top-6 w-0 h-0 border-y-[11px] border-y-transparent"
            style={{ right: '100%', borderRight: `12px solid ${LAVENDER}` }}
          />
        ) : (
          <span
            className="absolute left-1/2 -translate-x-1/2 w-0 h-0 border-x-[12px] border-x-transparent"
            style={tail === 'down' ? { top: '100%', borderTop: `13px solid ${LAVENDER}` } : { bottom: '100%', borderBottom: `13px solid ${LAVENDER}` }}
          />
        )}
      </motion.button>
  );
}

/** Phones: the same timeline running top to bottom — axis on the left, cards to its right. */
function MobileTimeline({ entries, today, upcoming, onOpen }: { entries: Entry[]; today: Date; upcoming: number; onOpen: (p: ReleaseData) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const todayRef = useRef<HTMLDivElement>(null);
  const toToday = (smooth = true) => {
    const el = scroller.current;
    const t = todayRef.current;
    if (el && t) el.scrollTo({ top: Math.max(0, t.offsetTop - 80), behavior: smooth ? 'smooth' : 'auto' });
  };
  useLayoutEffect(() => toToday(false), [entries.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const todayIndex = entries.findIndex(e => e.date >= today);
  const rows: { kind: 'month' | 'today' | 'entry'; key: string; label?: string; year?: boolean; entry?: Entry }[] = [];
  entries.forEach((e, i) => {
    if (i === todayIndex) rows.push({ kind: 'today', key: 'today' });
    const prev = entries[i - 1]?.date;
    if (!prev || prev.getFullYear() !== e.date.getFullYear() || prev.getMonth() !== e.date.getMonth()) {
      const year = !prev || prev.getFullYear() !== e.date.getFullYear();
      rows.push({ kind: 'month', key: `m${format(e.date, 'yyyy-MM')}`, label: format(e.date, 'MMMM yyyy'), year });
    }
    rows.push({ kind: 'entry', key: e.key, entry: e });
  });
  if (todayIndex < 0 && entries.length) rows.push({ kind: 'today', key: 'today' });

  return (
    <div ref={scroller} className="flex-1 min-h-0 overflow-y-auto" style={{ background: 'linear-gradient(180deg, #FBFAFF 0%, #F3F0FF 100%)' }}>
      <div className="sticky top-0 z-20 flex items-center justify-between gap-3 px-4 py-3 bg-white/85 backdrop-blur border-b border-violet-100">
        <div className="min-w-0">
          <h2 className="text-lg font-bold leading-tight truncate" style={{ color: NAVY }}>
            Go-live Timeline
          </h2>
          <p className="text-[11px] text-gray-500">
            {entries.length} go-lives · <b style={{ color: PURPLE }}>{upcoming}</b> upcoming
          </p>
        </div>
        <button
          type="button"
          onClick={() => toToday()}
          className="flex-none h-9 flex items-center gap-1.5 px-3.5 rounded-full text-sm font-semibold text-white"
          style={{ background: NAVY }}
        >
          <LocateFixed className="w-4 h-4" /> Today
        </button>
      </div>

      <div className="relative px-4 pb-16 pt-2">
        {/* Axis */}
        <div className="absolute top-0 bottom-0 left-[38px] w-[3px] rounded-full" style={{ background: `linear-gradient(to bottom, ${PURPLE}, ${NAVY})` }} />
        {rows.map(r =>
          r.kind === 'month' ? (
            <div key={r.key} className="relative flex items-center pt-5 pb-2 pl-1">
              <span
                className="relative z-[1] px-3 py-1 rounded-full text-xs font-bold shadow-sm"
                style={r.year ? { background: NAVY, color: '#fff' } : { background: '#fff', color: PURPLE, boxShadow: `inset 0 0 0 1px ${PURPLE}40` }}
              >
                {r.label}
              </span>
            </div>
          ) : r.kind === 'today' ? (
            <div key={r.key} ref={todayRef} className="relative flex items-center py-3 pl-1">
              <span className="relative z-[1] flex items-center gap-1.5 px-3 py-1 rounded-full bg-white text-xs font-bold text-red-600 shadow ring-2 ring-red-500">
                <span className="relative flex w-2 h-2">
                  <span className="absolute inline-flex w-full h-full rounded-full bg-red-400 opacity-75 animate-ping" />
                  <span className="relative inline-flex w-2 h-2 rounded-full bg-red-500" />
                </span>
                Today · {format(today, 'd MMM')}
              </span>
            </div>
          ) : (
            <motion.div
              key={r.key}
              className="relative flex items-start gap-4 py-2.5"
              initial={{ opacity: 0, x: 24 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            >
              {/* Date chip on the axis */}
              <span
                className="relative z-[1] flex-none w-[46px] mt-4 flex flex-col items-center py-1 rounded-xl text-[11px] font-bold leading-tight shadow-sm"
                style={r.entry!.date < today ? { background: PURPLE, color: '#fff' } : { background: '#fff', color: NAVY, boxShadow: `inset 0 0 0 2px ${NAVY}` }}
              >
                <span className="text-base leading-none">{format(r.entry!.date, 'd')}</span>
                {format(r.entry!.date, 'MMM')}
              </span>
              <BubbleCard entry={r.entry!} past={r.entry!.date < today} tail="left" onOpen={() => onOpen(r.entry!.project)} className="relative flex-1 min-w-0" />
            </motion.div>
          )
        )}
        {entries.length === 0 && <p className="py-16 text-center text-gray-500">No features with a Go-live date yet.</p>}
      </div>
    </div>
  );
}
