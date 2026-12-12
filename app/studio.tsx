"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronDown } from "lucide-react";
import VideoStudio from "./video-studio";
import {
  channels, emptyBrief, exampleBrief, goals, sceneSchema, sceneTextLimits, sceneTextSchema, tones,
  type Brief, type Creative, type Generation, type Scene,
} from "../lib/creative";

const steps = [
  { id: "briefing", label: "Briefing" },
  { id: "roteiro", label: "Roteiro" },
  { id: "teleprompter", label: "Teleprompter" },
  { id: "video", label: "Vídeo" },
] as const;
type Step = typeof steps[number]["id"];
const durationOptions = [15, 30, 45] as const;
const textFields = [
  { key: "business", label: "Nome do negócio", placeholder: "Ex. Café da Vila", max: 100 },
  { key: "offer", label: "Produto, serviço ou oferta", placeholder: "Ex. Combo de cappuccino e pão de queijo", max: 280 },
  { key: "audience", label: "Público-alvo", placeholder: "Ex. Pessoas que trabalham perto do café", max: 180 },
] as const;
const sceneFields = [
  { key: "visual", label: "Imagem", rows: 2 },
  { key: "speech", label: "Fala", rows: 3 },
  { key: "overlay", label: "Texto na tela", rows: 2 },
] as const;

function SceneEditor({ scene, onSave, onCancel }: {
  scene: Scene;
  onSave: (scene: Scene) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(scene);
  const [error, setError] = useState("");

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = sceneTextSchema.safeParse(draft);
    if (!text.success) {
      setError("Preencha os três campos da cena.");
      return;
    }
    onSave({ ...text.data, seconds: scene.seconds });
  }

  return <form className="scene-editor" onSubmit={save}>
    {sceneFields.map(({ key, label, rows }) => <label key={key}>
      {label}
      <textarea autoFocus={key === "visual"} required rows={rows} maxLength={sceneTextLimits[key]}
        value={draft[key]} onChange={event => setDraft(current => ({ ...current, [key]: event.target.value }))} />
    </label>)}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="scene-actions">
      <button type="button" className="secondary" onClick={onCancel}>Cancelar</button>
      <button type="submit" className="primary">Salvar cena</button>
    </div>
  </form>;
}

function Teleprompter({ creative }: { creative: Creative }) {
  const prompter = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(45);
  const [size, setSize] = useState(32);
  const [screenMode, setScreenMode] = useState<"inline" | "fullscreen" | "viewport">("inline");
  const expanded = screenMode !== "inline";

  useEffect(() => {
    const element = prompter.current;
    function syncFullscreen() {
      setScreenMode(current => {
        if (document.fullscreenElement === element) return "fullscreen";
        return current === "fullscreen" ? "inline" : current;
      });
    }
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  useEffect(() => {
    if (screenMode !== "viewport") return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setScreenMode("inline");
    }
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [screenMode]);

  useEffect(() => {
    const area = viewport.current;
    if (!playing || !area) return;
    let frame = 0;
    let previous = performance.now();
    let position = area.scrollTop;
    function advance(now: number) {
      if (!area) return;
      position += Math.min(50, now - previous) * speed / 1000;
      previous = now;
      area.scrollTop = position;
      if (area.scrollTop + area.clientHeight >= area.scrollHeight - 1) {
        setPlaying(false);
        return;
      }
      frame = requestAnimationFrame(advance);
    }
    frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [playing, speed]);

  function reset() {
    setPlaying(false);
    viewport.current?.scrollTo({ top: 0 });
  }

  async function toggleFullscreen() {
    const element = prompter.current;
    if (!element) return;
    if (document.fullscreenElement === element) {
      await document.exitFullscreen();
      return;
    }
    if (expanded) {
      setScreenMode("inline");
      return;
    }
    if (document.fullscreenEnabled && element.requestFullscreen) {
      try {
        await element.requestFullscreen();
        return;
      } catch {
        // Embedded browsers can block fullscreen even when the API is available.
      }
    }
    setScreenMode("viewport");
  }

  return <div className="teleprompter" ref={prompter} data-expanded={expanded}>
    <div className="prompter-screen" ref={viewport} tabIndex={0} aria-label="Texto para leitura">
      <div style={{ fontSize: size }}>
        {creative.scenes.map((scene, index) => <p key={index}>{scene.speech}</p>)}
      </div>
    </div>
    <div className="prompter-controls">
      <button type="button" className="primary" onClick={() => setPlaying(!playing)}>
        {playing ? "Pausar" : "Iniciar"}
      </button>
      <button type="button" className="secondary" onClick={reset}>Reiniciar</button>
      <button type="button" className="secondary fullscreen-toggle" onClick={toggleFullscreen}>
        {expanded ? "Sair da tela cheia" : "Tela cheia"}
      </button>
      <label>Velocidade <input type="range" min="15" max="110" value={speed} onChange={event => setSpeed(+event.target.value)} /></label>
      <label>Tamanho do texto <input type="range" min="22" max="56" value={size} onChange={event => setSize(+event.target.value)} /></label>
    </div>
  </div>;
}

export default function Studio({ demo }: { demo: boolean }) {
  const [brief, setBrief] = useState<Brief>(emptyBrief);
  const [generated, setGenerated] = useState<{ brief: Brief; result: Generation }>();
  const [step, setStep] = useState<Step>("briefing");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [sceneAction, setSceneAction] = useState<{ index: number; type: "editing" | "regenerating" }>();
  const [sceneFeedback, setSceneFeedback] = useState<{ index: number; message: string; failed?: boolean }>();
  const [videoBusy, setVideoBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const workflow = useRef<HTMLElement>(null);
  const previousStep = useRef<Step>("briefing");
  const result = generated?.brief === brief ? generated.result : undefined;
  const creative = result?.creative;
  const total = creative?.scenes.reduce((sum, scene) => sum + scene.seconds, 0);
  const reviewing = step === "roteiro";
  const beforeVideo = result ? "teleprompter" : "briefing";
  const activeIndex = steps.findIndex(item => item.id === step);

  useEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    workflow.current?.scrollIntoView({ block: "start" });
    heading.current?.focus({ preventScroll: true });
  }, [step]);

  function change<K extends keyof Brief>(key: K, value: Brief[K]) {
    setBrief(current => ({ ...current, [key]: value }));
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    setCopyStatus("");
    setSceneFeedback(undefined);
    try {
      const response = await fetch("/api/roteiro", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(brief),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Tente novamente em instantes.");
      setGenerated({ brief, result: data as Generation });
      setStep("roteiro");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Não foi possível gerar o roteiro.");
    } finally {
      setPending(false);
    }
  }

  function replaceScene(index: number, scene: Scene) {
    setGenerated(current => {
      if (!current || current.brief !== brief) return current;
      const creative = current.result.creative;
      return {
        brief,
        result: {
          ...current.result,
          creative: {
            ...creative,
            scenes: creative.scenes.map((original, position) => position === index ? scene : original),
          },
        },
      };
    });
    setCopyStatus("");
  }

  async function regenerateScene(index: number) {
    if (!creative || sceneAction) return;
    setSceneAction({ index, type: "regenerating" });
    setSceneFeedback(undefined);
    try {
      const response = await fetch("/api/cena", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brief, creative, sceneIndex: index }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Não foi possível regenerar a cena.");
      const scene = sceneSchema.parse(data.scene);
      replaceScene(index, { ...scene, seconds: creative.scenes[index].seconds });
      setSceneFeedback({ index, message: "Nova versão da cena gerada." });
    } catch (issue) {
      setSceneFeedback({
        index, failed: true,
        message: issue instanceof Error && issue.name === "Error"
          ? issue.message
          : "Não foi possível regenerar a cena. Tente novamente.",
      });
    } finally {
      setSceneAction(undefined);
    }
  }

  async function copyScript() {
    if (!creative) return;
    const script = creative.scenes.map((scene, index) =>
      `Cena ${index + 1} · ${scene.seconds}s\nImagem: ${scene.visual}\nFala: ${scene.speech}\nTexto na tela: ${scene.overlay}`,
    ).join("\n\n");
    try {
      await navigator.clipboard.writeText(`${creative.title}\n\n${script}\n\nLegenda\n${creative.caption}\n\nChamada para ação\n${creative.cta}`);
      setCopyStatus("Roteiro copiado.");
    } catch {
      setCopyStatus("Não foi possível copiar. Você pode selecionar o texto do roteiro.");
    }
  }

  return <>
    <header className="topbar">
      <div className="top-inner">
        <div className="brand">Tomada</div>
        <span className="mode">{demo ? "Modo demo" : "NVIDIA ativa"}</span>
      </div>
    </header>
    <main className="shell">
      <div className="workspace">
        <nav className="workflow" ref={workflow} aria-label="Etapas do criativo">
          <ol>{steps.map(({ id, label }, index) => <li key={id}>
            <button type="button" onClick={() => setStep(id)}
              aria-current={id === step ? "step" : undefined}
              data-complete={Boolean(result) && index < activeIndex}
              disabled={pending || Boolean(sceneAction) || videoBusy || ((id === "roteiro" || id === "teleprompter") && !result)}>
              <span aria-hidden="true">{index + 1}.</span> {label}
            </button>
          </li>)}</ol>
        </nav>
        {step === "briefing" ? <div className="brief-layout">
        <div className="intro">
          <h1>Crie seu próximo anúncio</h1>
          <p>Conte o que você quer divulgar.</p>
          {demo && <p className="demo-note">No modo demo, os roteiros são montados a partir de modelos de texto, sem chamada à IA.</p>}
        </div>
        <section className="panel brief" aria-labelledby="brief-heading" aria-busy={pending}>
          <div className="panel-header">
            <h2 id="brief-heading" ref={heading} tabIndex={-1}>Briefing</h2>
            <button className="example" type="button" onClick={() => setBrief(exampleBrief)} disabled={pending}>Usar exemplo</button>
          </div>
          <form onSubmit={generate}>
            <fieldset disabled={pending}>
              {textFields.map(field => <label className="form-row" key={field.key}><span>{field.label}</span>
                <input required maxLength={field.max} placeholder={field.placeholder} value={brief[field.key]}
                  onChange={event => change(field.key, event.target.value)} />
              </label>)}
              <label className="form-row"><span>Diferencial ou condição <small>Opcional</small></span>
                <textarea rows={2} maxLength={280} placeholder="Ex. Disponível de segunda a sexta, até as 11h."
                  value={brief.detail} onChange={event => change("detail", event.target.value)} />
              </label>
              <label className="form-row"><span>Canal</span> <span className="select"><select value={brief.channel} onChange={event => change("channel", event.target.value as Brief["channel"])}>
                  {channels.map(channel => <option key={channel}>{channel}</option>)}
                </select><ChevronDown size={12} aria-hidden="true" /></span></label>
              <label className="form-row"><span>Objetivo</span> <span className="select"><select value={brief.goal} onChange={event => change("goal", event.target.value as Brief["goal"])}>
                  {goals.map(goal => <option key={goal}>{goal}</option>)}
                </select><ChevronDown size={12} aria-hidden="true" /></span></label>
              <label className="form-row"><span>Tom de voz</span> <span className="select"><select value={brief.tone} onChange={event => change("tone", event.target.value as Brief["tone"])}>
                {tones.map(tone => <option key={tone}>{tone}</option>)}
              </select><ChevronDown size={12} aria-hidden="true" /></span></label>
              <div className="duration form-row" role="radiogroup" aria-labelledby="duration-label">
                <span id="duration-label">Duração</span>
                <div>{durationOptions.map(seconds => <label key={seconds}>
                  <input type="radio" name="duration" value={seconds} checked={brief.duration === seconds}
                    onChange={() => change("duration", seconds)} /> {seconds} s
                </label>)}</div>
              </div>
              <button type="submit" className="primary generate">{pending ? "Gerando roteiro…" : "Gerar roteiro"}</button>
            </fieldset>
            {error && <p className="error" role="alert">{error}</p>}
          </form>
        </section></div> : step !== "video" && result && creative && <section className="panel output" aria-labelledby="output-heading">
          <div className="panel-header">
            <div><h1 id="output-heading" ref={heading} tabIndex={-1}>{reviewing ? "Roteiro" : "Teleprompter"}</h1>
              <p>{reviewing ? "Revise as cenas, a legenda e a chamada para ação." : "Ajuste a leitura e ensaie antes de gravar."}</p></div>
          </div>
          <div className="output-body">
            <div className="creative-header">
              <div>
                {reviewing && <span className="source">{result.mode === "demo" ? "Gerado no modo demo" : "Gerado com NVIDIA"}</span>}
                <h3>{creative.title}</h3>
                <p>{creative.scenes.length} cenas · {total} segundos</p>
              </div>
              {reviewing && <button type="button" className="secondary" onClick={copyScript}>Copiar</button>}
            </div>
            {reviewing && copyStatus && <p className="feedback" role="status">{copyStatus}</p>}
            {!reviewing ? <Teleprompter creative={creative} /> : <>
              <ol className="scenes">{creative.scenes.map((scene, index) => {
                const isEditing = sceneAction?.index === index && sceneAction.type === "editing";
                const isRegenerating = sceneAction?.index === index && sceneAction.type === "regenerating";
                return <li key={index}>
                  <div className="scene-head">
                    <strong>Cena {index + 1}</strong><span>{scene.seconds} s</span>
                    {!isEditing && <div className="scene-actions">
                      <button type="button" className="secondary" aria-label={`Editar cena ${index + 1}`}
                        disabled={Boolean(sceneAction)} onClick={() => {
                          setSceneFeedback(undefined);
                          setSceneAction({ index, type: "editing" });
                        }}>Editar</button>
                      <button type="button" className="secondary" aria-label={isRegenerating ? undefined : `Regenerar cena ${index + 1}`}
                        disabled={Boolean(sceneAction)} onClick={() => regenerateScene(index)}>
                        {isRegenerating ? "Regenerando…" : "Regenerar"}
                      </button>
                    </div>}
                  </div>
                  {isEditing ? <SceneEditor scene={scene} onCancel={() => setSceneAction(undefined)}
                    onSave={edited => {
                      replaceScene(index, edited);
                      setSceneAction(undefined);
                      setSceneFeedback({ index, message: "Cena salva." });
                    }} /> : <>
                    <p>{scene.visual}</p>
                    <blockquote>{scene.speech}</blockquote>
                    <p className="overlay"><strong>Na tela</strong> {scene.overlay}</p>
                  </>}
                  {sceneFeedback?.index === index && <p className={sceneFeedback.failed ? "error" : "feedback"}
                    role={sceneFeedback.failed ? "alert" : "status"}>{sceneFeedback.message}</p>}
                </li>;
              })}</ol>
              <div className="caption"><h4>Legenda</h4><p>{creative.caption}</p><h4>Chamada para ação</h4><p>{creative.cta}</p></div>
            </>}
          </div>
          <div className="step-actions">
            <button type="button" className="secondary" disabled={Boolean(sceneAction)} onClick={() => setStep(reviewing ? "briefing" : "roteiro")}>
              {reviewing ? "Voltar ao briefing" : "Voltar ao roteiro"}
            </button>
            {reviewing && <button type="button" className="primary" disabled={Boolean(sceneAction)} onClick={() => setStep("teleprompter")}>
              Ir para teleprompter
            </button>}
            {!reviewing && <button type="button" className="primary" onClick={() => setStep("video")}>
              Ir para vídeo
            </button>}
          </div>
        </section>}
        <VideoStudio active={step === "video"} headingRef={heading} onBusy={setVideoBusy} aiAvailable={!demo}
          branding={creative ? { business: brief.business.trim(), headline: creative.scenes[0]?.overlay || creative.title,
            highlights: creative.scenes.slice(1, -1).map(scene => scene.overlay).slice(0, 3), cta: creative.cta } : undefined}
          backLabel={beforeVideo === "teleprompter" ? "Voltar ao teleprompter" : "Voltar ao briefing"}
          onBack={() => setStep(beforeVideo)} />
      </div>
    </main>
  </>;
}
