import { z } from "zod";
import { briefSchema, creativeSchema, emptyBrief, type Brief } from "./creative";
import { videoStyles } from "./video";

export const projectSteps = ["briefing", "roteiro", "teleprompter", "video"] as const;
export type ProjectStep = typeof projectSteps[number];
const draftBriefSchema = briefSchema.extend({
  business: z.string().max(100), offer: z.string().max(280), audience: z.string().max(180),
});
const generationSchema = z.object({ brief: briefSchema, result: z.object({
  mode: z.enum(["demo", "nvidia"]), creative: creativeSchema,
}) });
const videoDraftSchema = z.object({
  recording: z.object({ id: z.uuid(), name: z.string().max(512), duration: z.number().positive().max(300), hasAudio: z.boolean() }).optional(),
  style: z.enum(videoStyles.map(style => style.id)),
  customText: z.object({ business: z.string().max(100).optional(), headline: z.string().max(160).optional(),
    highlights: z.string().max(482).optional(), cta: z.string().max(160).optional() }).optional(),
  aiDirection: z.boolean().optional(),
  preview: z.object({ url: z.string().startsWith("/api/video?acao=arquivo&").max(250),
    adjustedAudio: z.boolean(), cutPauses: z.boolean(), captions: z.boolean(), motion: z.boolean(),
    cards: z.number().nonnegative().optional(), soundEffects: z.boolean().optional(), removedSeconds: z.number().nonnegative().optional(),
    director: z.enum(["local", "nvidia", "fallback"]).optional(),
  }).optional(),
  timelinePending: z.boolean().optional(),
  pendingJob: z.object({ id: z.uuid(), signature: z.string().max(1200) }).optional(),
});
export const projectSchema = z.object({
  id: z.uuid(), createdAt: z.number().positive(), updatedAt: z.number().positive(),
  brief: draftBriefSchema, generated: generationSchema.optional(),
  step: z.enum(projectSteps), video: videoDraftSchema.optional(),
});
export type Project = z.infer<typeof projectSchema>;
export type ProjectDraft = Pick<Project, "brief" | "generated" | "step" | "video">;

export function sameBrief(a: Brief | undefined, b: Brief) {
  if (!a) return false;
  return (Object.keys(b) as (keyof Brief)[]).every(key => {
    const first = a[key];
    const second = b[key];
    return typeof first === "string" && typeof second === "string" ? first.trim() === second.trim() : first === second;
  });
}

export function newProject(id: string, now = Date.now()): Project {
  return { id, createdAt: now, updatedAt: now, brief: { ...emptyBrief }, step: "briefing" };
}

export function projectTitle(project: Project) {
  return (sameBrief(project.generated?.brief, project.brief) ? project.generated?.result.creative.title : undefined)
    || project.brief.business.trim() || project.brief.offer.trim() || project.video?.recording?.name || "Novo criativo";
}

export function projectStatus(project: Project) {
  if (project.video?.preview) return { label: "Vídeo pronto", kind: "done" } as const;
  if (project.video?.pendingJob) return { label: "Edição iniciada", kind: "working" } as const;
  if (project.video?.recording) return { label: "Vídeo importado", kind: "working" } as const;
  if (sameBrief(project.generated?.brief, project.brief)) return { label: "Aguardando gravação", kind: "working" } as const;
  return { label: "Rascunho", kind: "draft" } as const;
}
