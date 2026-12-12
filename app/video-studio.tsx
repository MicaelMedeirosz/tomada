"use client";

import { useEffect, useRef, useState, type ChangeEvent, type RefObject } from "react";
import { AudioLines, Clapperboard, Film, Sparkles, Upload } from "lucide-react";
import {
  maxVideoBytes, videoHeight, videoStyles, videoWidth,
  type EditedVideo, type ImportedVideo, type VideoDraft, type VideoJob, type VideoStyle,
} from "../lib/video";
import type { VideoBranding } from "../lib/video-motion";
import { editsOf, type TimelineResponse, type VideoTimeline } from "../lib/video-timeline";
import TimelineEditor from "./timeline-editor";

type Recording = ImportedVideo & { name: string };
type Preview = EditedVideo & { url: string };

async function readEditingStatus(url: string): Promise<VideoJob> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (response?.ok) {
      const state = await response.json().catch(() => null);
      if (state) return state as VideoJob;
    } else if (response && response.status < 500) {
      const body = await response.json().catch(() => null);
      return { status: "failed", error: body?.error || "Não foi possível encontrar a edição." };
    }
    if (attempt >= 6) throw new Error("A conexão com o Tomada foi interrompida. Clique em Verificar edição para retomar.");
    await new Promise(resolve => setTimeout(resolve, 1200));
  }
}

function uploadVideo(file: File, onProgress: (percent: number) => void): Promise<ImportedVideo> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/video?acao=importar");
    request.responseType = "json";
    request.timeout = 180_000;
    request.setRequestHeader("Content-Type", "application/octet-stream");
    request.upload.onprogress = event => {
      if (event.lengthComputable) onProgress(Math.round(event.loaded / event.total * 100));
    };
    request.onload = () => {
      if (request.status === 201 && request.response?.id) resolve(request.response as ImportedVideo);
      else reject(new Error(request.response?.error || "Não foi possível carregar o vídeo."));
    };
    request.onerror = request.ontimeout = () => reject(new Error("A importação foi interrompida. Tente novamente."));
    request.send(file);
  });
}

function durationText(seconds: number) {
  const total = Math.round(seconds);
  return total < 60 ? `${total} s` : `${Math.floor(total / 60)} min ${total % 60} s`;
}

export default function VideoStudio({ active, headingRef, onBusy, onBack, backLabel, branding, aiAvailable, initialDraft, onDraftChange }: {
  active: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onBusy: (busy: boolean) => void;
  onBack: () => void;
  backLabel: string;
  branding?: VideoBranding;
  aiAvailable: boolean;
  initialDraft?: VideoDraft;
  onDraftChange: (draft: VideoDraft) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const [recording, setRecording] = useState<Recording | undefined>(initialDraft?.recording);
  const [style, setStyle] = useState<VideoStyle>(initialDraft?.style ?? "dynamic");
  const [aiDirection, setAiDirection] = useState(initialDraft?.aiDirection ?? false);
  const [customText, setCustomText] = useState<Partial<Record<"business" | "headline" | "highlights" | "cta", string>>>(initialDraft?.customText ?? {});
  const [busy, setBusy] = useState<"uploading" | "editing" | "preparing">();
  const [filename, setFilename] = useState("");
  const [progress, setProgress] = useState(0);
  const [preview, setPreview] = useState<Preview | undefined>(initialDraft?.preview);
  const [previewDuration, setPreviewDuration] = useState<number>();
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<{ response: TimelineResponse; job: string }>();
  const [timelinePending, setTimelinePending] = useState(initialDraft?.timelinePending ?? false);
  const [pendingJob, setPendingJob] = useState<{ id: string; signature: string } | undefined>(initialDraft?.pendingJob);
  const copy = {
    business: customText.business ?? branding?.business ?? "",
    headline: customText.headline ?? branding?.headline ?? "",
    highlights: customText.highlights ?? branding?.highlights?.join("\n") ?? "",
    cta: customText.cta ?? branding?.cta ?? "",
  };
  const requestedBranding: VideoBranding | undefined = style === "uncut" ? undefined : {
    business: copy.business.trim() || undefined,
    headline: copy.headline.trim() || undefined,
    highlights: copy.highlights.split(/\r?\n/).map(line => line.trim().slice(0, 160)).filter(Boolean).slice(0, 3),
    cta: copy.cta.trim() || undefined,
  };
  const useAi = style === "dynamic" && aiAvailable && aiDirection;
  const signature = JSON.stringify({ style, branding: requestedBranding, aiDirection: useAi });

  useEffect(() => {
    onDraftChange({ recording, style, customText, aiDirection, preview, timelinePending, pendingJob });
  }, [recording, style, customText, aiDirection, preview, timelinePending, pendingJob, onDraftChange]);

  useEffect(() => {
    if (!active) player.current?.pause();
  }, [active]);

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || busy) return;
    setError("");
    if (file.size === 0 || file.size > maxVideoBytes) {
      setError(file.size === 0 ? "Este arquivo está vazio." : "Escolha um vídeo de até 200 MB.");
      return;
    }
    setFilename(file.name);
    setProgress(0);
    setBusy("uploading");
    onBusy(true);
    try {
      const imported = await uploadVideo(file, setProgress);
      if (recording) {
        void fetch(`/api/video?id=${recording.id}`, { method: "DELETE" }).catch(() => undefined);
      }
      setRecording({ ...imported, name: file.name });
      setStyle("dynamic");
      setPendingJob(undefined);
      setPreview(undefined);
      setEditor(undefined);
      setTimelinePending(false);
      setPreviewDuration(undefined);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Falha na importação.");
    } finally {
      setBusy(undefined);
      onBusy(false);
    }
  }

  async function confirmEdit() {
    if (!recording || busy) return;
    setBusy("editing");
    onBusy(true);
    setError("");
    try {
      let job = pendingJob?.signature === signature ? pendingJob.id : undefined;
      if (!job) {
        const response = await fetch("/api/video?acao=iniciar", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: recording.id, style, branding: requestedBranding, aiDirection: useAi }),
        });
        const body = await response.json().catch(() => null);
        if (!response.ok || !body?.job) {
          if (response.status === 404) setRecording(undefined);
          throw new Error(body?.error || "Não foi possível iniciar a edição deste vídeo.");
        }
        job = String(body.job);
        setPendingJob({ id: job, signature });
      }
      const params = new URLSearchParams({ id: recording.id, job });
      const statusUrl = `/api/video?acao=status&${params}`;
      let state = await readEditingStatus(statusUrl);
      while (state.status === "processing") {
        await new Promise(resolve => setTimeout(resolve, 1000));
        state = await readEditingStatus(statusUrl);
      }
      setPendingJob(undefined);
      if (state.status === "failed") throw new Error(state.error);
      setPreviewDuration(undefined);
      setPreview({ ...state.result, url: `/api/video?acao=arquivo&${params}` });
      setTimelinePending(false);
    } catch (issue) {
      setError(issue instanceof Error && !(issue instanceof TypeError) ? issue.message
        : "Não foi possível conectar ao Tomada para iniciar a edição. Tente novamente.");
    } finally {
      setBusy(undefined);
      onBusy(false);
    }
  }

  async function openTimeline() {
    if (!recording || !preview || busy) return;
    const job = new URLSearchParams(preview.url.split("?")[1]).get("job");
    if (!job) { setError("A edição não está disponível para ajustes."); return; }
    player.current?.pause();
    setBusy("preparing"); onBusy(true); setError("");
    try {
      const response = await fetch("/api/video?acao=preparar-timeline", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: recording.id, job, style, branding: requestedBranding, aiDirection: useAi }) });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.timeline) throw new Error(body?.error || "Não foi possível preparar a timeline.");
      setEditor({ response: body as TimelineResponse, job });
      if (body.revision > 0) setTimelinePending(true);
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Não foi possível preparar a timeline."); }
    finally { setBusy(undefined); onBusy(false); }
  }

  async function renderTimeline(timeline: VideoTimeline, revision: number) {
    if (!recording || !editor) throw new Error("A edição não está disponível.");
    onBusy(true);
    try {
      const response = await fetch("/api/video?acao=exportar-timeline", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: recording.id, job: editor.job, revision, edits: editsOf(timeline) }) });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.job) throw new Error(body?.error || "Não foi possível renderizar a timeline.");
      const params = new URLSearchParams({ id: recording.id, job: String(body.job) });
      const statusUrl = `/api/video?acao=status&${params}`;
      let state = await readEditingStatus(statusUrl);
      while (state.status === "processing") {
        await new Promise(resolve => setTimeout(resolve, 1000));
        state = await readEditingStatus(statusUrl);
      }
      if (state.status === "failed") throw new Error(state.error);
      setPreviewDuration(undefined);
      setPreview({ ...state.result, url: `/api/video?acao=arquivo&${params}` });
      setTimelinePending(false);
      setEditor(undefined);
    } finally { onBusy(false); }
  }

  if (editor && recording) return <section className="panel output video-panel timeline-active" hidden={!active} aria-label="Ajustar edição">
    <TimelineEditor initial={editor.response} recordingId={recording.id} job={editor.job} active={active}
      onClose={pending => { setTimelinePending(pending); setEditor(undefined); }} onPendingChange={setTimelinePending} onRender={renderTimeline} />
  </section>;

  const importing = busy === "uploading" || !recording;
  const heading = importing ? "Importe sua gravação"
    : busy === "editing" ? "Editando seu vídeo"
      : busy === "preparing" ? "Preparando a timeline" : preview ? "Vídeo" : "Escolha o estilo da edição";

  return <section className="panel output video-panel" hidden={!active} aria-labelledby="video-heading">
    <div className="panel-header"><h1 id="video-heading" ref={active ? headingRef : undefined} tabIndex={-1}>{heading}</h1></div>
    <div className="output-body video-body">
      <input ref={input} type="file" accept=".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm"
        aria-label="Selecionar arquivo de vídeo" hidden onChange={chooseFile} />
      {importing ? <>
        <p>Escolha um vídeo para editar.</p>
        <div className="video-import">
          <span className="video-upload-icon"><Upload aria-hidden="true" size={24} /></span>
          <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => input.current?.click()}>
            Selecionar vídeo
          </button>
          <p>MP4, MOV ou WebM · até 200 MB e 5 minutos</p>
        </div>
        {busy === "uploading" && <div className="video-progress" role="status">
          <strong>{filename}</strong>
          <span>{progress < 100 ? "Carregando vídeo…" : "Validando vídeo…"}</span>
          <progress aria-label="Importação do vídeo" max={100} value={progress > 0 && progress < 100 ? progress : undefined} />
        </div>}
      </> : (busy === "editing" || busy === "preparing") ? <div className="video-progress" role="status">
        <strong>{recording.name}</strong>
        <span>{busy === "preparing" ? "Carregando os cortes e elementos editáveis…" : "Transcrevendo a fala, escolhendo os cortes e compondo os efeitos…"}</span>
        <progress aria-label="Processamento do vídeo" />
      </div> : preview ? <>
        <p>Assista à versão editada antes de exportar.</p>
        <div className="video-result">
          <div>
            <h2>Prévia editada</h2>
            <video ref={player} src={preview.url} controls playsInline preload="metadata"
              aria-label="Prévia editada" onLoadedMetadata={event => setPreviewDuration(event.currentTarget.duration)}
              onError={() => setError("A edição terminou, mas o navegador não conseguiu carregar a prévia. Tente baixar o MP4.")} />
          </div>
          <div className="video-details">
            <h2>Edição concluída</h2>
            <div className="video-file">
              <span>{recording.name}</span>
              <button className="example" type="button" onClick={() => input.current?.click()}>Importar outro vídeo</button>
            </div>
            <ul>
              {style !== "uncut" && preview.adjustedAudio && <li>{preview.cutPauses ? `Pausas reduzidas${preview.removedSeconds ? ` · ${durationText(preview.removedSeconds)} removidos` : ""}` : "Ritmo original preservado"}</li>}
              {preview.adjustedAudio && <li>{style === "uncut" ? "Volume equilibrado" : "Voz tratada com redução de ruído, equalização e compressão"}</li>}
              {Boolean(preview.cards) && <li>{preview.cards} {preview.cards === 1 ? "card animado" : "cards animados"}</li>}
              {preview.soundEffects && <li>Efeitos sonoros de transição</li>}
              {preview.director === "nvidia" && <li>Direção de cards e zooms pela NVIDIA</li>}
              {preview.director === "fallback" && <li>Direção local aplicada porque a IA não devolveu um plano válido</li>}
              {preview.captions ? <li>Legendas sincronizadas em português, com destaque da fala</li> : style !== "uncut" && recording.hasAudio && <li>Nenhuma fala reconhecida para legendar</li>}
              {preview.motion && <li>Efeitos visuais aplicados</li>}
              <li>Formato vertical 9:16</li>
            </ul>
            {timelinePending && <p className="timeline-pending-message">Há ajustes salvos na timeline. Renderize para atualizar o arquivo MP4.</p>}
            <a className="primary" href={preview.url} download={`${recording.name.replace(/\.[^.]+$/, "")}-tomada.mp4`}>
              {timelinePending ? "Exportar MP4 atual" : "Exportar MP4"}
            </a>
            <button className="secondary video-reedit" type="button" onClick={openTimeline}>Ajustar edição</button>
            <button className="example video-recreate" type="button" onClick={() => setPreview(undefined)}>Recriar edição automática</button>
            <p className="video-spec">{previewDuration !== undefined && Number.isFinite(previewDuration)
              ? `${durationText(previewDuration)} · ` : ""}{videoWidth} × {videoHeight}</p>
          </div>
        </div>
      </> : <>
        <div className="video-file video-loaded">
          <div><strong>{recording.name}</strong><p>Vídeo carregado · {durationText(recording.duration)}</p></div>
          <button className="example" type="button" onClick={() => input.current?.click()}>Trocar vídeo</button>
        </div>
        <fieldset className="video-presets" aria-label="Estilo da edição">
          <legend>Estilo da edição</legend>
          {videoStyles.map(option => {
            const Icon = option.id === "dynamic" ? Sparkles : option.id === "natural" ? Clapperboard : Film;
            return <label className={`video-preset ${style === option.id ? "selected" : ""}`} key={option.id}>
              <input type="radio" name="video-style" value={option.id} checked={style === option.id}
                onChange={() => setStyle(option.id)} />
              <span className="video-preset-icon"><Icon size={21} aria-hidden="true" /></span>
              <span className="video-preset-copy"><strong>{option.label}</strong><span>{option.description}</span></span>
            </label>;
          })}
        </fieldset>
        {style !== "uncut" && <fieldset className="video-copy">
          <legend>Personalizar cards <span>(opcional)</span></legend>
          <p className="video-auto-note">O Tomada identifica automaticamente a fala, cria legendas e seleciona destaques. Preencha apenas se quiser substituir os textos dos cards.</p>
          <label className="form-row">Nome do negócio
            <input value={copy.business} maxLength={100} placeholder="Ex.: Café da Vila" onChange={event => setCustomText(previous => ({ ...previous, business: event.target.value }))} />
          </label>
          <label className="form-row">Gancho da abertura
            <input value={copy.headline} maxLength={160} placeholder="Ex.: Seu café da manhã em outro nível" onChange={event => setCustomText(previous => ({ ...previous, headline: event.target.value }))} />
          </label>
          {style === "dynamic" && <label className="form-row">Destaques durante o vídeo
            <textarea value={copy.highlights} maxLength={482} rows={3} placeholder="Até 3 frases, uma por linha" onChange={event => setCustomText(previous => ({ ...previous, highlights: event.target.value }))} />
          </label>}
          <label className="form-row">Chamada para ação
            <input value={copy.cta} maxLength={160} placeholder="Ex.: Peça pelo WhatsApp" onChange={event => setCustomText(previous => ({ ...previous, cta: event.target.value }))} />
          </label>
          {style === "dynamic" && aiAvailable && <label className="video-ai-choice">
            <input type="checkbox" checked={aiDirection} onChange={event => setAiDirection(event.target.checked)} />
            <span><strong>Direção com IA</strong><span>Envia os textos e a transcrição disponível à NVIDIA para planejar cards e zooms. O arquivo de vídeo fica no computador.</span></span>
          </label>}
          <div className="video-audio-note"><AudioLines size={18} aria-hidden="true" /> Voz tratada automaticamente{style === "dynamic" ? " com efeitos de transição discretos." : "."}</div>
        </fieldset>}
        <button className="primary" type="button" onClick={confirmEdit}>
          {pendingJob?.signature === signature ? "Verificar edição" : "Confirmar e editar"}
        </button>
      </>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
    <div className="step-actions">
      <button className="secondary" type="button" onClick={onBack} disabled={Boolean(busy)}>{backLabel}</button>
    </div>
  </section>;
}
