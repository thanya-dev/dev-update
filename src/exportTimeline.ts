import { format, isValid, parseISO, startOfDay } from 'date-fns';

/** One circle on the exported timeline. */
export interface TimelineEntry {
  name: string;
  /** yyyy-MM-dd; either may be empty */
  start: string;
  end: string;
  /** Extra line under the name, e.g. "(15 MD)" or the PIC. */
  note?: string;
  /** Draws the Go-live flag above the circle. */
  goLive?: boolean;
}

export interface TimelineDeck {
  title: string;
  subtitle: string;
  /** yyyy-MM-dd shown as "Update as of dd/MM/yyyy". */
  asOf: string;
  entries: TimelineEntry[];
}

const PURPLE = '5B2BDB';
const GRAY = 'A6A6A6';
const YELLOW = 'F2C94C';
const FLAG = 'E8B04B';
// A font every PowerPoint / Keynote / Google Slides has, so the slide looks the same for everyone
const FONT = 'Arial';

const d = (s: string) => {
  if (!s) return null;
  const x = parseISO(s);
  return isValid(x) ? x : null;
};

/** Past = purple, in progress today = yellow, not started (or undated) = gray. */
export function entryColor(e: TimelineEntry, today = startOfDay(new Date())): string {
  const start = d(e.start) ?? d(e.end);
  const end = d(e.end) ?? start;
  if (!start || !end) return GRAY;
  if (end < today) return PURPLE;
  if (start <= today) return YELLOW;
  return GRAY;
}

/** "23 Dec", "7-11 Dec", "16 Nov - 4 Dec", "28 Dec - 8 Jan". */
export function entryDateLabel(e: TimelineEntry): string {
  const start = d(e.start) ?? d(e.end);
  const end = d(e.end) ?? start;
  if (!start || !end) return '';
  if (+start === +end) return format(end, 'd MMM');
  if (start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear()) {
    return `${format(start, 'd')}-${format(end, 'd MMM')}`;
  }
  return `${format(start, 'd MMM')} - ${format(end, 'd MMM')}`;
}

async function logoData(): Promise<string | null> {
  try {
    const blob = await (await fetch('/logo.png')).blob();
    return await new Promise(resolve => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => resolve(null);
      r.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/** Builds a one-slide 16:9 deck (same layout as the hand-made project timeline slides) and downloads it. */
export async function exportTimelinePptx(deck: TimelineDeck, fileName: string) {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in
  const slide = pptx.addSlide();
  slide.background = { color: 'FFFFFF' };

  const logo = await logoData();
  if (logo) slide.addImage({ data: logo, x: 0.12, y: 0.1, w: 0.5, h: 0.5 });

  slide.addText(deck.title, { x: 0.75, y: 0.35, w: 10.5, h: 0.8, fontFace: FONT, fontSize: 36, bold: true, color: PURPLE, margin: 0 });
  slide.addText(deck.subtitle, { x: 0.75, y: 1.1, w: 8, h: 0.4, fontFace: FONT, fontSize: 16, color: '4B5563', margin: 0 });
  const asOf = d(deck.asOf);
  if (asOf) {
    slide.addText(`Update as of ${format(asOf, 'dd/MM/yyyy')}`, {
      x: 9.3, y: 0.3, w: 3.7, h: 0.3, fontFace: FONT, fontSize: 10, color: '9CA3AF', align: 'right', margin: 0,
    });
  }

  // Axis with an arrow at the end
  const lineY = 5.0;
  slide.addShape(pptx.ShapeType.line, { x: 0, y: lineY, w: 13.2, h: 0, line: { color: '000000', width: 2, endArrowType: 'triangle' } });

  const n = deck.entries.length;
  if (!n) return pptx.writeFile({ fileName });
  const left = 1.0;
  const right = 12.3;
  const step = n > 1 ? (right - left) / (n - 1) : 0;
  const labelW = Math.min(2.4, Math.max(1.3, step - 0.1 || 2.4));
  const fontSize = n <= 6 ? 15 : n <= 8 ? 13 : n <= 11 ? 11 : 9;
  const dot = 0.46;

  deck.entries.forEach((e, i) => {
    const cx = n > 1 ? left + i * step : (left + right) / 2;
    slide.addShape(pptx.ShapeType.ellipse, {
      x: cx - dot / 2, y: lineY - dot / 2, w: dot, h: dot,
      fill: { color: entryColor(e) }, line: { color: entryColor(e), width: 0 },
    });

    if (e.goLive) {
      // Pole + waving flag above the circle
      slide.addShape(pptx.ShapeType.line, { x: cx, y: lineY - 1.35, w: 0, h: 1.1, line: { color: '1F2937', width: 2.5 } });
      slide.addShape(pptx.ShapeType.rect, { x: cx + 0.02, y: lineY - 1.35, w: 0.6, h: 0.38, fill: { color: FLAG }, line: { color: FLAG, width: 0 } });
    }

    const date = entryDateLabel(e);
    const runs: { text: string; options: Record<string, unknown> }[] = [];
    if (date) runs.push({ text: date, options: { bold: true, breakLine: true } });
    runs.push({ text: e.name, options: { bold: !!e.goLive, breakLine: !!e.note } });
    if (e.note) runs.push({ text: e.note, options: {} });
    slide.addText(runs, {
      x: cx - labelW / 2, y: lineY + 0.42, w: labelW, h: 1.7,
      fontFace: FONT, fontSize, color: '111827', align: 'center', valign: 'top', margin: 0,
    });
  });

  return pptx.writeFile({ fileName });
}
