"use client";

import { useEffect, useRef, useState, type ChangeEvent, type RefObject } from "react";
import {
  maxVideoBytes, videoHeight, videoStyles, videoWidth,
  type EditedVideo, type ImportedVideo, type VideoJob, type VideoStyle,
} from "../lib/video";
import type { VideoBranding } from "../lib/video-motion";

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

export default function VideoStudio({ active, headingRef, onBusy, onBack, backLabel, branding }: {
  active: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onBusy: (busy: boolean) => void;
  onBack: () => void;
  backLabel: string;
  branding?: VideoBranding;
}) {
  const input = useRef<HTMLInputElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const [recording, setRecording] = useState<Recording>();
  const [style, setStyle] = useState<VideoStyle>("natural");
  const [busy, setBusy] = useState<"uploading" | "editing">();
  const [filename, setFilename] = useState("");
  const [progress, setProgress] = useState(0);
  const [preview, setPreview] = useState<Preview>();
  const [previewDuration, setPreviewDuration] = useState<number>();
  const [error, setError] = useState("");
  const [pendingJob, setPendingJob] = useState<{ id: string; style: VideoStyle }>();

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
      setStyle("natural");
      setPendingJob(undefined);
      setPreview(undefined);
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
      let job = pendingJob?.style === style ? pendingJob.id : undefined;
      if (!job) {
        const response = await fetch("/api/video?acao=iniciar", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: recording.id, style, branding }),
        });
        const body = await response.json().catch(() => null);
        if (!response.ok || !body?.job) {
          if (response.status === 404) setRecording(undefined);
          throw new Error(body?.error || "Não foi possível iniciar a edição deste vídeo.");
        }
        job = String(body.job);
        setPendingJob({ id: job, style });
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
    } catch (issue) {
      setError(issue instanceof Error && !(issue instanceof TypeError) ? issue.message
        : "Não foi possível conectar ao Tomada para iniciar a edição. Tente novamente.");
    } finally {
      setBusy(undefined);
      onBusy(false);
    }
  }

  const importing = busy === "uploading" || !recording;
  const heading = importing ? "Importe sua gravação"
    : busy === "editing" ? "Editando seu vídeo"
      : preview ? "Vídeo" : "Escolha o estilo da edição";

  return <section className="panel output video-panel" hidden={!active} aria-labelledby="video-heading">
    <div className="panel-header"><h1 id="video-heading" ref={active ? headingRef : undefined} tabIndex={-1}>{heading}</h1></div>
    <div className="output-body video-body">
      <input ref={input} type="file" accept=".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm"
        aria-label="Selecionar arquivo de vídeo" hidden onChange={chooseFile} />
      {importing ? <>
        <p>Escolha um vídeo para editar.</p>
        <div className="video-import">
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
      </> : busy === "editing" ? <div className="video-progress" role="status">
        <strong>{recording.name}</strong>
        <span>Aplicando o estilo {videoStyles.find(option => option.id === style)?.label}…</span>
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
              {style !== "uncut" && preview.adjustedAudio && <li>{preview.cutPauses ? "Pausas longas reduzidas" : "Nenhum corte aplicado"}</li>}
              {preview.adjustedAudio && <li>Volume ajustado</li>}
              {preview.captions && <li>Legendas sincronizadas em português</li>}
              {preview.motion && <li>Efeitos visuais aplicados</li>}
              <li>Formato vertical 9:16</li>
            </ul>
            <a className="primary" href={preview.url} download={`${recording.name.replace(/\.[^.]+$/, "")}-tomada.mp4`}>
              Exportar MP4
            </a>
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
          {videoStyles.map(option => <label key={option.id}>
            <input type="radio" name="video-style" value={option.id} checked={style === option.id}
              onChange={() => setStyle(option.id)} />
            <span><strong>{option.label}</strong><span>{option.description}</span></span>
          </label>)}
        </fieldset>
        <button className="primary" type="button" onClick={confirmEdit}>
          {pendingJob?.style === style ? "Verificar edição" : "Confirmar e editar"}
        </button>
      </>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
    <div className="step-actions">
      <button className="secondary" type="button" onClick={onBack} disabled={Boolean(busy)}>{backLabel}</button>
    </div>
  </section>;
}
