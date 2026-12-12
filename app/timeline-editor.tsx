"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { ArrowLeft, AudioLines, Captions, Check, ChevronRight, Clapperboard, Film, Move, Pause, Play, SlidersHorizontal, Sparkles, ZoomIn } from "lucide-react";
import { videoHeight, videoWidth } from "../lib/video";
import { activeOverlays, overlayBounds, paintTimeline } from "../lib/video-overlay";
import { applyTimelineEdits, changeCaption, editsOf, isCard, timelineEditsSchema,
  type OverlayDesign, type TimelineItem, type TimelineResponse, type VideoTimeline } from "../lib/video-timeline";

const family = "Poppins";
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const roundTime = (value: number) => Math.round(value * 100) / 100;
const timeLabel = (value: number) => `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}.${Math.floor(value % 1 * 10)}`;
const itemTitle = (item: TimelineItem) => isCard(item) ? ({ opening: "Abertura", highlight: "Destaque", cta: "Chamada para ação" })[item.kind] : "Legenda";
const allItems = (timeline: VideoTimeline): TimelineItem[] => [...timeline.cards, ...timeline.captions];

type Snapshot = { timeline: VideoTimeline; revision: number };
type Drag = { id: string; originX: number; originY: number; x: number; y: number; width: number; height: number; frame: DOMRect };
type ClipDrag = { id: string; origin: number; laneWidth: number; start: number; end: number; mode: "move" | "start" | "end" };

function cachedDraft(key: string, initial: TimelineResponse): Snapshot {
  try {
    const cached = JSON.parse(localStorage.getItem(key) ?? "null");
    if (cached && Number.isInteger(cached.revision) && cached.revision > initial.revision) {
      const edits = timelineEditsSchema.safeParse(cached.edits);
      const timeline = edits.success && applyTimelineEdits(initial.timeline, edits.data);
      if (timeline) return { timeline, revision: cached.revision };
    }
  } catch { /* The saved disk version remains available. */ }
  return { timeline: initial.timeline, revision: initial.revision };
}

export default function TimelineEditor({ initial, recordingId, job, active, onClose, onRender, onPendingChange }: {
  initial: TimelineResponse; recordingId: string; job: string; active: boolean;
  onClose: (pending: boolean) => void; onPendingChange: (pending: boolean) => void; onRender: (timeline: VideoTimeline, revision: number) => Promise<void>;
}) {
  const cacheKey = `tomada-timeline-${recordingId}-${job}`;
  const [snapshot, setSnapshot] = useState<Snapshot>(() => cachedDraft(cacheKey, initial));
  const latest = useRef(snapshot);
  const saved = useRef(initial.revision);
  const { timeline } = snapshot;
  const first = allItems(timeline)[0];
  const [selectedId, setSelectedId] = useState(first?.id);
  const [currentTime, setCurrentTime] = useState(first ? Math.min(first.end - .02, first.start + .4) : 0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"saved" | "pending" | "error">(snapshot.revision > initial.revision ? "pending" : "saved");
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(1);
  const [fontReady, setFontReady] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | undefined>(undefined);
  const clipDrag = useRef<ClipDrag | undefined>(undefined);
  const selected = allItems(timeline).find(item => item.id === selectedId);

  const persist = useCallback(async () => {
    const state = latest.current;
    if (state.revision <= saved.current) return true;
    try {
      const response = await fetch("/api/video?acao=timeline", { method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: recordingId, job, revision: state.revision, edits: editsOf(state.timeline) }) });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || "Falha ao salvar os ajustes.");
      saved.current = Math.max(saved.current, state.revision);
      if (latest.current.revision <= saved.current) setSaveStatus("saved");
      return true;
    } catch { setSaveStatus("error"); return false; }
  }, [recordingId, job]);

  useEffect(() => { if (snapshot.revision > 0) onPendingChange(true); }, [snapshot.revision, onPendingChange]);

  useEffect(() => {
    if (snapshot.revision <= saved.current) return;
    const timer = window.setTimeout(() => { void persist(); }, 350);
    return () => window.clearTimeout(timer);
  }, [snapshot.revision, persist]);

  function commit(next: VideoTimeline) {
    const revision = Math.max(Date.now(), latest.current.revision + 1);
    const state = { timeline: next, revision };
    latest.current = state;
    setSnapshot(state);
    setSaveStatus("pending");
    try { localStorage.setItem(cacheKey, JSON.stringify({ revision, edits: editsOf(next) })); } catch { /* Disk autosave remains enabled. */ }
  }

  function updateItem(id: string, updater: (item: TimelineItem) => TimelineItem) {
    const current = latest.current.timeline;
    commit({ ...current,
      cards: current.cards.map(card => card.id === id ? updater(card) as typeof card : card),
      captions: current.captions.map(caption => caption.id === id ? updater(caption) as typeof caption : caption),
    });
  }

  function setTiming(id: string, start: number, end: number) {
    updateItem(id, item => isCard(item) ? { ...item, start, end } : changeCaption(item, start, end, item.text));
    if (selectedId === id && (currentTime < start || currentTime >= end)) seek(start + Math.min(.35, (end - start) / 2));
  }

  function setText(item: TimelineItem, text: string) {
    updateItem(item.id, current => isCard(current) ? { ...current, text } : changeCaption(current, current.start, current.end, text));
  }

  function setDesign(id: string, values: Partial<OverlayDesign>) {
    updateItem(id, item => {
      const next = { ...item, design: { ...item.design, ...values } };
      const ctx = canvas.current?.getContext("2d");
      if (ctx && (values.x !== undefined || values.y !== undefined || values.scale !== undefined)) {
        const bounds = overlayBounds(ctx, next, latest.current.timeline.style, family);
        next.design.x = (bounds.x + bounds.width / 2) / videoWidth;
        next.design.y = (bounds.y + bounds.height / 2) / videoHeight;
      }
      return next;
    });
  }

  function seek(seconds: number) {
    const target = clamp(seconds, 0, Math.max(0, latest.current.timeline.duration - .005));
    if (video.current) video.current.currentTime = target;
    setCurrentTime(target);
  }

  function select(item: TimelineItem, movePlayhead = true) {
    video.current?.pause();
    setSelectedId(item.id);
    if (movePlayhead) seek(Math.min(item.end - .01, item.start + Math.min(.4, (item.end - item.start) / 2)));
  }

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => { if (video.current) setCurrentTime(video.current.currentTime); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const paint = useCallback(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const time = Math.min(currentTime, Math.max(0, timeline.duration - .003));
    paintTimeline(ctx, timeline, time, family, playing ? undefined : selectedId);
    const item = activeOverlays(timeline, time).find(item => item.id === selectedId);
    if (item && !playing) {
      const bounds = overlayBounds(ctx, item, timeline.style, family);
      ctx.strokeStyle = "#D5FF73"; ctx.lineWidth = 6;
      ctx.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);
    }
  }, [timeline, currentTime, selectedId, playing]);
  useEffect(() => { paint(); }, [paint, fontReady]);
  useEffect(() => { void document.fonts.load('600 56px "Poppins"').then(() => setFontReady(true)).catch(() => undefined); }, []);
  useEffect(() => { if (!active) video.current?.pause(); }, [active]);

  function pointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (busy) return;
    const frame = event.currentTarget.getBoundingClientRect();
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const x = (event.clientX - frame.left) / frame.width * videoWidth;
    const y = (event.clientY - frame.top) / frame.height * videoHeight;
    const item = [...activeOverlays(timeline, currentTime)].reverse().find(candidate => {
      const bounds = overlayBounds(ctx, candidate, timeline.style, family);
      return x >= bounds.x && x <= bounds.x + bounds.width && y >= bounds.y && y <= bounds.y + bounds.height;
    });
    if (!item) return;
    select(item, false);
    const bounds = overlayBounds(ctx, item, timeline.style, family);
    drag.current = { id: item.id, originX: event.clientX, originY: event.clientY,
      x: (bounds.x + bounds.width / 2) / videoWidth, y: (bounds.y + bounds.height / 2) / videoHeight,
      width: bounds.width / videoWidth, height: bounds.height / videoHeight, frame };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function pointerMove(event: PointerEvent<HTMLCanvasElement>) {
    const state = drag.current;
    if (!state) return;
    setDesign(state.id, {
      x: clamp(state.x + (event.clientX - state.originX) / state.frame.width, state.width / 2, 1 - state.width / 2),
      y: clamp(state.y + (event.clientY - state.originY) / state.frame.height, state.height / 2, 1 - state.height / 2),
    });
  }

  function beginClip(event: PointerEvent<HTMLButtonElement>, item: TimelineItem) {
    if (busy) return;
    event.stopPropagation();
    const edge = (event.target as HTMLElement).dataset.edge;
    const mode = edge === "start" || edge === "end" ? edge : "move";
    const laneWidth = event.currentTarget.parentElement?.getBoundingClientRect().width ?? 1;
    clipDrag.current = { id: item.id, origin: event.clientX, laneWidth, start: item.start, end: item.end, mode };
    event.currentTarget.setPointerCapture(event.pointerId);
    select(item);
  }

  function moveClip(event: PointerEvent<HTMLButtonElement>) {
    const state = clipDrag.current;
    if (!state) return;
    const duration = latest.current.timeline.duration;
    const delta = (event.clientX - state.origin) / state.laneWidth * duration;
    const length = state.end - state.start;
    const minimum = Math.min(length, .12);
    let start = state.start, end = state.end;
    if (state.mode === "start") start = clamp(roundTime(state.start + delta), 0, end - minimum);
    else if (state.mode === "end") end = clamp(roundTime(state.end + delta), start + minimum, duration);
    else { start = clamp(roundTime(state.start + delta), 0, duration - length); end = start + length; }
    setTiming(state.id, start, end);
    seek(start + Math.min(.35, (end - start) / 2));
  }

  async function finish(render: boolean) {
    video.current?.pause();
    setBusy(true); setError("");
    try {
      if (!await persist()) throw new Error("Não foi possível salvar os ajustes. Tente novamente.");
      if (render) await onRender(latest.current.timeline, latest.current.revision);
      else onClose(latest.current.revision > 0);
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Não foi possível concluir a operação."); setBusy(false); }
  }

  function scrubRuler(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    seek((event.clientX - bounds.left) / bounds.width * timeline.duration);
  }

  const trackWidth = Math.max(610, timeline.duration * 42 * zoom);
  const ticks = Math.max(1, Math.ceil(timeline.duration / (timeline.duration > 90 ? 15 : timeline.duration > 35 ? 5 : 2)));
  const segments = timeline.ranges.map((range, index) => {
    const start = timeline.ranges.slice(0, index).reduce((sum, previous) => sum + previous.end - previous.start, 0);
    return { start, end: start + range.end - range.start };
  });
  const renderClips = (items: TimelineItem[], kind: "cards" | "captions") => <div className={`timeline-lane ${kind}`} onClick={event => {
    if (event.target === event.currentTarget) seek((event.clientX - event.currentTarget.getBoundingClientRect().left) / event.currentTarget.getBoundingClientRect().width * timeline.duration);
  }}>{items.map(item => <button type="button" key={item.id} className={`timeline-clip ${selectedId === item.id ? "selected" : ""}`}
    title={`${itemTitle(item)} · ${item.text}`} aria-label={`${itemTitle(item)}: ${item.text || "Sem texto"}`} aria-pressed={selectedId === item.id}
    style={{ left: `${item.start / timeline.duration * 100}%`, width: `${(item.end - item.start) / timeline.duration * 100}%` }}
    onPointerDown={event => beginClip(event, item)} onPointerMove={moveClip} onPointerUp={() => { clipDrag.current = undefined; }}
    onPointerCancel={() => { clipDrag.current = undefined; }} onClick={event => { if (event.detail === 0) select(item); }}>
    <span className="timeline-edge start" data-edge="start" /><span className="timeline-clip-text">{item.text || itemTitle(item)}</span><span className="timeline-edge end" data-edge="end" />
  </button>)}</div>;

  return <div className="timeline-editor" aria-label="Editor de vídeo">
    <div className="timeline-top"><div className="timeline-title"><button type="button" className="timeline-back" onClick={() => finish(false)} disabled={busy} aria-label="Salvar e voltar"><ArrowLeft size={20} /></button>
      <div><h2>Ajustar edição</h2><span className={`timeline-save ${saveStatus}`}>{saveStatus === "saved" ? <><Check size={14} /> Ajustes salvos</> : saveStatus === "pending" ? "Salvando…" : "Falha ao salvar"}</span></div></div>
      <button type="button" className="primary timeline-export" disabled={busy} onClick={() => finish(true)}><Film size={19} aria-hidden="true" /> {busy ? "Processando…" : "Renderizar vídeo"}</button>
    </div>
    <div className="timeline-workarea">
      <div className="timeline-player-section"><div className="timeline-player-stage"><div className="timeline-video-frame">
        <video ref={video} src={initial.baseUrl} playsInline preload="auto" onLoadedMetadata={() => seek(currentTime)}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
          onError={() => setError("Não foi possível carregar a prévia da edição.")} />
        <canvas ref={canvas} width={videoWidth} height={videoHeight} aria-label="Prévia dos elementos editáveis, arraste para reposicionar"
          onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={() => { drag.current = undefined; }} onPointerCancel={() => { drag.current = undefined; }} />
      </div></div><div className="timeline-player-controls"><button type="button" className="timeline-play" aria-label={playing ? "Pausar vídeo" : "Reproduzir vídeo"} onClick={() => {
        if (playing) video.current?.pause(); else void video.current?.play().catch(() => setError("Não foi possível reproduzir a prévia."));
      }}>{playing ? <Pause size={21} /> : <Play size={21} />}</button><span>{timeLabel(currentTime)} / {timeLabel(timeline.duration)}</span>
        <input type="range" min={0} max={timeline.duration} step={.01} value={Math.min(currentTime, timeline.duration)} aria-label="Posição do vídeo" onChange={event => seek(Number(event.target.value))} /></div>
        <p className="timeline-player-hint"><Move size={15} /> Arraste os cards e as legendas na prévia.</p>
      </div>
      <aside className="timeline-inspector"><div className="timeline-inspector-header"><SlidersHorizontal size={19} /><h3>Propriedades</h3></div>
        {selected ? <><div className="timeline-selection"><span>{isCard(selected) ? <Sparkles size={16} /> : <Captions size={16} />}</span><div><strong>{itemTitle(selected)}</strong><small>{timeLabel(selected.start)} – {timeLabel(selected.end)}</small></div></div>
          <label className="timeline-field">Texto<textarea rows={3} maxLength={240} value={selected.text} disabled={busy} onChange={event => setText(selected, event.target.value)} /></label>
          {isCard(selected) && <label className="timeline-field">Texto secundário<input value={selected.label ?? ""} maxLength={100} disabled={busy} onChange={event => updateItem(selected.id, item => ({ ...item, label: event.target.value }))} /></label>}
          <div className="timeline-colors">{([["background", "Fundo"], ["foreground", "Texto"], ["accent", "Destaque"]] as const).map(([key, label]) => <label key={key} className="timeline-color"><span>{label}</span><input type="color" value={selected.design[key]} aria-label={`Cor de ${label.toLowerCase()}`} disabled={busy} onChange={event => setDesign(selected.id, { [key]: event.target.value })} /></label>)}</div>
          <label className="timeline-field">Tamanho <span>{Math.round(selected.design.scale * 100)}%</span><input type="range" min={.55} max={1.35} step={.01} value={selected.design.scale} disabled={busy} onChange={event => setDesign(selected.id, { scale: Number(event.target.value) })} /></label>
          <div className="timeline-position"><label className="timeline-field">Posição X <span>{Math.round(selected.design.x * 100)}%</span><input type="range" min={0} max={1} step={.01} value={selected.design.x} disabled={busy} onChange={event => setDesign(selected.id, { x: Number(event.target.value) })} /></label>
            <label className="timeline-field">Posição Y <span>{Math.round(selected.design.y * 100)}%</span><input type="range" min={0} max={1} step={.01} value={selected.design.y} disabled={busy} onChange={event => setDesign(selected.id, { y: Number(event.target.value) })} /></label></div>
          <div className="timeline-time-fields"><label className="timeline-field">Início (s)<input type="number" min={0} max={selected.end - .05} step={.01} value={roundTime(selected.start)} disabled={busy} onChange={event => { if (event.target.value) setTiming(selected.id, clamp(Number(event.target.value), 0, selected.end - .05), selected.end); }} /></label>
            <label className="timeline-field">Fim (s)<input type="number" min={selected.start + .05} max={timeline.duration} step={.01} value={roundTime(selected.end)} disabled={busy} onChange={event => { if (event.target.value) setTiming(selected.id, selected.start, clamp(Number(event.target.value), selected.start + .05, timeline.duration)); }} /></label></div>
        </> : <p className="timeline-inspector-empty">Selecione um card ou uma legenda na timeline para ajustar.</p>}
      </aside>
    </div>
    <div className="timeline-tracks"><div className="timeline-track-heading"><h3>Timeline</h3><label><ZoomIn size={17} aria-hidden="true" /><input type="range" min={1} max={4} step={.25} value={zoom} aria-label="Zoom da timeline" onChange={event => setZoom(Number(event.target.value))} /></label></div>
      <div className="timeline-scroll"><div className="timeline-track-labels"><div /><div><Clapperboard size={16} /> Vídeo</div><div><Sparkles size={16} /> Cards</div><div><Captions size={16} /> Legendas</div><div><AudioLines size={16} /> Áudio</div></div>
        <div className="timeline-track-content" style={{ width: trackWidth }}><div className="timeline-ruler" onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); scrubRuler(event); }}
          onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) scrubRuler(event); }}>
          {Array.from({ length: ticks + 1 }, (_, index) => <span key={index} style={{ left: `${index / ticks * 100}%` }}>{timeLabel(index / ticks * timeline.duration).slice(0, -2)}</span>)}</div>
          <div className="timeline-lane video-lane">{segments.map((segment, index) => <div className="timeline-video-clip" key={index} style={{ left: `${segment.start / timeline.duration * 100}%`, width: `${(segment.end - segment.start) / timeline.duration * 100}%` }}><Film size={15} /> <span>Trecho {index + 1}</span></div>)}</div>
          {renderClips(timeline.cards, "cards")}{renderClips(timeline.captions, "captions")}
          <div className="timeline-lane"><div className="timeline-audio-clip"><AudioLines size={16} /> <span>{timeline.hasAudio ? "Voz tratada" : "Vídeo sem voz"}{timeline.style === "dynamic" ? " · efeitos na exportação" : ""}</span></div></div>
          <div className="timeline-playhead" style={{ left: `${clamp(currentTime / timeline.duration, 0, 1) * 100}%` }}><i /></div>
        </div></div>
      <p className="timeline-track-hint"><ChevronRight size={14} /> Arraste os blocos para mudar o tempo e as bordas para ajustar a duração.</p>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}
