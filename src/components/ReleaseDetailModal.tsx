import React, { useState } from 'react';
import { X, Calendar, User, Clock, CheckCircle2, ChevronLeft, ChevronRight, Upload, Loader2, Trash2, ImagePlus } from 'lucide-react';
import { uploadFeatureImage, deleteFeatureImage } from '../featureImages';
import type { ReleaseData } from '../types';
import { isGoLivePhase, phaseColor, phaseTreeWorkDays, projectWorkDays, toImageUrl } from '../utils';
import { format, parseISO } from 'date-fns';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Title,
  Tooltip,
  Legend,
  TimeScale
} from 'chart.js';
import 'chartjs-adapter-date-fns';
import { Bar } from 'react-chartjs-2';
import { UsageChart } from './UsageChart';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  Title,
  Tooltip,
  Legend,
  TimeScale
);

interface Props {
  release: ReleaseData;
  onClose: () => void;
  /** Saves the project's gallery (comma-separated image URLs). Enables upload / delete / reorder. */
  onGalleryChange?: (release: ReleaseData, gallery: string) => Promise<void>;
}

export const ReleaseDetailModal: React.FC<Props> = ({ release, onClose, onGalleryChange }) => {
  // Kept locally so uploads / deletes show right away; saved through onGalleryChange
  const [urls, setUrls] = useState<string[]>(() => (release.gallery ? release.gallery.split(',').map(s => s.trim()).filter(Boolean) : []));
  const images = urls.map(toImageUrl);
  const hasGallery = images.length > 0 || !!onGalleryChange;
  const [uploading, setUploading] = useState(0);
  const [galleryError, setGalleryError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = React.useRef<HTMLInputElement>(null);

  const saveGallery = async (next: string[]) => {
    const before = urls;
    setUrls(next);
    try {
      await onGalleryChange?.(release, next.join(', '));
    } catch (err) {
      setUrls(before);
      setGalleryError(err instanceof Error ? err.message : String(err));
      throw err;
    }
  };

  const addFiles = async (files: FileList | File[]) => {
    const list = Array.from(files).filter(f => f.type.startsWith('image/'));
    if (!list.length || !onGalleryChange) return;
    setGalleryError(null);
    setUploading(n => n + list.length);
    const added: string[] = [];
    for (const file of list) {
      try {
        added.push(await uploadFeatureImage(release.id, file));
      } catch (err) {
        setGalleryError(err instanceof Error ? err.message : String(err));
      } finally {
        setUploading(n => n - 1);
      }
    }
    if (added.length) await saveGallery([...urls, ...added]).catch(() => {});
  };

  const removeImage = async (idx: number) => {
    if (!window.confirm('Remove this image from the gallery?')) return;
    const url = urls[idx];
    try {
      await saveGallery(urls.filter((_, i) => i !== idx));
      await deleteFeatureImage(url).catch(() => {}); // file cleanup is best-effort
    } catch {
      /* error already shown */
    }
  };

  const moveImage = (idx: number, dir: -1 | 1) => {
    const j = idx + dir;
    if (j < 0 || j >= urls.length) return;
    const next = [...urls];
    [next[idx], next[j]] = [next[j], next[idx]];
    saveGallery(next).catch(() => {});
  };
  const [activeTab, setActiveTab] = useState<'details' | 'usage' | 'gallery'>(images.length ? 'gallery' : 'details');
  const [selectedImageIdx, setSelectedImageIdx] = useState<number | null>(null);
  
  React.useEffect(() => {
    const originalStyle = window.getComputedStyle(document.body).overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = originalStyle;
    };
  }, []);
  
  
  const hasUsage = [
    'Year Plan Report', 
    'Search by Brief', 
    'Centralize Draft Submission', 
    'Draft improvement', 
    'Draft Improvement #2',
    'Buddy Rank Content Idea Co-pilot',
    'Buddy Ranks',
    'Expense Report Bug, Evidence for Lotus Report',
    'Convert Manual post / Manual account',
    'AI pillar, Year Plan Report improvement',
    'Schedule update post data'
  ].includes(release.name);

  // Chart Data preparation
  const phases = release.phases
    .filter(p => !isGoLivePhase(p))
    .map(p => ({ label: p.name, start: p.start, end: p.end, owner: p.owner, days: phaseTreeWorkDays(release.phases, p, release.actionItems), color: phaseColor(p.color).hex }))
    .filter(p => p.start && p.end);

  const maxPhaseTime = phases.length > 0 ? Math.max(...phases.map(p => parseISO(p.end).getTime())) : 0;
  const releaseTime = release.releaseDate ? parseISO(release.releaseDate).getTime() : 0;
  const minDate = phases.length > 0 ? Math.min(...phases.map(p => parseISO(p.start).getTime())) - (7 * 24 * 60 * 60 * 1000) : undefined;
  const maxDate = phases.length > 0 ? Math.max(maxPhaseTime, releaseTime) + (7 * 24 * 60 * 60 * 1000) : undefined;

  const data = {
    labels: phases.map(p => p.label),
    datasets: [
      {
        label: 'Timeline',
        data: phases.map(p => [parseISO(p.start).getTime(), parseISO(p.end).getTime()]),
        backgroundColor: phases.map(p => `${p.color}cc`),
        borderWidth: 0,
        borderRadius: 4,
        barPercentage: 0.5,
      },
    ],
  };

  const options = {
    indexAxis: 'y' as const,
    responsive: true,
    maintainAspectRatio: false,
    layout: {
      padding: {
        top: 20
      }
    },
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          label: (context: any) => {
            const start = format(new Date(context.raw[0]), 'MMM d, yyyy');
            const end = format(new Date(context.raw[1]), 'MMM d, yyyy');
            const phase = phases[context.dataIndex];
            return ` ${start} - ${end} (${phase.days} work days)`;
          },
        }
      }
    },
    scales: {
      x: {
        type: 'time' as const,
        min: minDate,
        max: maxDate,
        grid: {
          color: '#f3f4f6',
        }
      },
      y: {
        grid: { display: false }
      }
    },
  };

  const timelinePlugins = React.useMemo(() => {
    return [
      {
        id: 'releaseTimelineLine',
        afterDraw: (chart: any) => {
          if (!release.releaseDate) return;
          const rTime = parseISO(release.releaseDate).getTime();
          const xAxis = chart.scales.x;
          
          if (rTime >= xAxis.min && rTime <= xAxis.max) {
            const xPixel = xAxis.getPixelForValue(rTime);
            const yAxis = chart.scales.y;
            const ctx = chart.ctx;
            
            ctx.save();
            ctx.fillStyle = '#6b7280'; // gray-500
            ctx.font = '11px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('Release', xPixel, yAxis.top - 6);
            ctx.restore();

            ctx.save();
            ctx.beginPath();
            ctx.setLineDash([5, 5]);
            ctx.moveTo(xPixel, yAxis.top);
            ctx.lineTo(xPixel, yAxis.bottom);
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#9ca3af'; // gray-400
            ctx.stroke();
            ctx.restore();
          }
        }
      }
    ];
  }, [release.releaseDate]);

  return (
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center p-0 md:p-4 bg-gray-900/50 backdrop-blur-sm" 
      onClick={onClose}
    >
      <div 
        className="bg-white md:rounded-2xl shadow-xl w-full h-full md:w-[95vw] md:max-w-[1600px] md:h-[95vh] overflow-y-auto flex flex-col animate-in fade-in zoom-in duration-200"
        onClick={(e) => e.stopPropagation()}
      >

        {/* Header */}
        <div className="flex items-start justify-between p-6 border-b border-gray-100">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="text-sm px-2 py-1 bg-gray-100 text-gray-700 rounded-md font-medium">
                {release.type}
              </span>
              <span className="text-sm px-2 py-1 bg-green-100 text-green-700 rounded-md font-medium flex items-center gap-1">
                <CheckCircle2 className="w-4 h-4" /> {release.status}
              </span>
            </div>
            <h2 className="text-2xl font-bold text-gray-900">{release.name}</h2>
            {release.releaseDate && (
              <p className="text-gray-500 mt-2 flex items-center gap-2">
                <Calendar className="w-4 h-4" /> Released on {format(parseISO(release.releaseDate), 'MMMM d, yyyy')}
              </p>
            )}
          </div>
          <button
            onClick={onClose}
            className="p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-600 rounded-full transition-colors"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* Tabs Navigation */}
        {(hasUsage || hasGallery) && (
          <div className="px-6 border-b border-gray-100 flex gap-6">
            {hasGallery && (
              <button
                onClick={() => setActiveTab('gallery')}
                className={`py-3 text-sm font-medium border-b-2 transition-colors ${activeTab === 'gallery' ? 'border-primary-600 text-primary-700' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
              >
                Gallery
              </button>
            )}
            <button
              onClick={() => setActiveTab('details')}
              className={`py-3 text-sm font-medium border-b-2 transition-colors ${activeTab === 'details' ? 'border-primary-600 text-primary-700' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
            >
              Details
            </button>
            {hasUsage && (
              <button
                onClick={() => setActiveTab('usage')}
                className={`py-3 text-sm font-medium border-b-2 transition-colors ${activeTab === 'usage' ? 'border-primary-600 text-primary-700' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
              >
                Usage
              </button>
            )}
          </div>
        )}

        {/* Content */}
        <div className="p-6 flex-1 flex flex-col">
          {activeTab === 'details' ? (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Main timeline column */}
              <div className="md:col-span-2 space-y-6">
                <div className="bg-gray-50 rounded-xl p-5 border border-gray-100">
                  <h3 className="text-lg font-semibold text-gray-900 mb-4">Implementation Timeline</h3>
                  <div className="h-64 w-full">
                    {phases.length > 0 ? (
                      <Bar data={data} options={options} plugins={timelinePlugins} />
                    ) : (
                      <div className="h-full flex items-center justify-center text-gray-400">
                        No detailed timeline dates available.
                      </div>
                    )}
                  </div>
                </div>

                <div className="bg-gray-50 rounded-xl p-5 border border-gray-100">
                  <h3 className="text-lg font-semibold text-gray-900 mb-4">Phase Breakdown</h3>
                  <div className="space-y-4">
                    {phases.map((phase, idx) => (
                      <div key={idx} className="flex justify-between items-center pb-4 border-b border-gray-200 last:border-0 last:pb-0">
                        <div>
                          <div className="font-medium text-gray-900">{phase.label}</div>
                          <div className="text-sm text-gray-500 flex items-center gap-2 mt-1">
                            <User className="w-3 h-3" /> {phase.owner || 'Unassigned'}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-medium text-gray-900">{phase.days} work days</div>
                          <div className="text-sm text-gray-500 flex items-center gap-1 justify-end mt-1">
                            <Clock className="w-3 h-3" />
                            {format(parseISO(phase.start), 'MMM d')} - {format(parseISO(phase.end), 'MMM d')}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Sidebar */}
              <div className="space-y-6">
                <div className="bg-purple-50 rounded-xl p-5 border border-purple-100">
                  <h3 className="text-sm font-semibold text-purple-900 uppercase tracking-wider mb-2">Total Effort</h3>
                  <div className="text-4xl font-bold text-purple-700">{projectWorkDays(release)}</div>
                  <div className="text-sm text-purple-600 mt-1">Work days</div>
                </div>
              </div>
            </div>
          ) : activeTab === 'gallery' ? (
            <div
              className={`flex flex-col gap-4 rounded-xl ${dragOver ? 'ring-2 ring-blue-400 ring-offset-4 bg-blue-50/40' : ''}`}
              onDragOver={onGalleryChange ? e => { e.preventDefault(); setDragOver(true); } : undefined}
              onDragLeave={() => setDragOver(false)}
              onDrop={onGalleryChange ? e => { e.preventDefault(); setDragOver(false); addFiles(e.dataTransfer.files); } : undefined}
            >
              {onGalleryChange && (
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    multiple
                    hidden
                    onChange={e => {
                      if (e.target.files) addFiles(e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInput.current?.click()}
                    disabled={uploading > 0}
                    className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#01082F] hover:bg-[#1a2150] rounded-lg disabled:opacity-60"
                  >
                    {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                    {uploading ? `Uploading ${uploading}…` : 'Upload images'}
                  </button>
                  <span className="text-sm text-gray-500">or drop images here · PNG, JPG, WebP, GIF · large images are resized</span>
                </div>
              )}
              {galleryError && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">{galleryError}</div>}
              {images.length === 0 ? (
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  className="flex flex-col items-center justify-center gap-2 py-16 rounded-xl border-2 border-dashed border-gray-300 text-gray-500 hover:border-blue-400 hover:text-blue-700"
                >
                  <ImagePlus className="w-8 h-8" />
                  No screenshots yet — upload some to show what this feature looks like
                </button>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 auto-rows-max">
                  {images.map((img, idx) => (
                    <div key={urls[idx]} className="relative rounded-xl overflow-hidden border border-gray-100 shadow-sm bg-gray-50 aspect-video flex items-center justify-center cursor-pointer group" onClick={() => setSelectedImageIdx(idx)}>
                      <img src={img} alt={`${release.name} screenshot ${idx + 1}`} loading="lazy" className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105" />
                      {onGalleryChange && (
                        <div className="absolute top-2 right-2 hidden group-hover:flex gap-1" onClick={e => e.stopPropagation()}>
                          <button type="button" title="Move left" disabled={idx === 0} onClick={() => moveImage(idx, -1)} className="p-1.5 rounded-md bg-white/90 shadow text-gray-700 hover:bg-white disabled:opacity-40">
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                          <button type="button" title="Move right" disabled={idx === images.length - 1} onClick={() => moveImage(idx, 1)} className="p-1.5 rounded-md bg-white/90 shadow text-gray-700 hover:bg-white disabled:opacity-40">
                            <ChevronRight className="w-4 h-4" />
                          </button>
                          <button type="button" title="Remove image" onClick={() => removeImage(idx)} className="p-1.5 rounded-md bg-white/90 shadow text-red-600 hover:bg-white">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 w-full h-full min-h-[500px] pb-6">
              <UsageChart releaseName={release.name} releaseDate={release.releaseDate} />
            </div>
          )}
        </div>
      </div>

      {/* Lightbox Slider */}
      {selectedImageIdx !== null && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4">
          <button
            onClick={() => setSelectedImageIdx(null)}
            className="absolute top-6 right-6 p-2 text-white/70 hover:text-white transition-colors"
          >
            <X className="w-8 h-8" />
          </button>
          
          <div className="relative w-full h-full flex items-center justify-center py-12 px-12 md:px-24">
            {images.length > 1 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedImageIdx((prev) => (prev! === 0 ? images.length - 1 : prev! - 1));
                }}
                className="absolute left-2 md:left-6 z-10 p-3 text-white/50 hover:text-white hover:bg-white/10 rounded-full transition-all"
              >
                <ChevronLeft className="w-10 h-10" />
              </button>
            )}
            
            <img 
              src={images[selectedImageIdx]} 
              alt="Preview full screen" 
              className="w-full h-full object-contain rounded-md drop-shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            />

            {images.length > 1 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedImageIdx((prev) => (prev! === images.length - 1 ? 0 : prev! + 1));
                }}
                className="absolute right-2 md:right-6 z-10 p-3 text-white/50 hover:text-white hover:bg-white/10 rounded-full transition-all"
              >
                <ChevronRight className="w-10 h-10" />
              </button>
            )}
          </div>
          
          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 text-white/70 text-sm bg-black/50 px-4 py-2 rounded-full">
            {selectedImageIdx + 1} / {images.length}
          </div>
        </div>
      )}
    </div>
  );
};
