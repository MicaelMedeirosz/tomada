export const videoStyles = [
  { id: "natural", label: "Natural", description: "Cortes naturais, voz limpa e cards de abertura e encerramento." },
  { id: "dynamic", label: "Dinâmico", description: "Ritmo de Reels: cortes precisos, punch-ins, cards animados e efeitos sonoros." },
  { id: "uncut", label: "Sem cortes", description: "Preserva todos os trechos e converte para vídeo vertical com volume equilibrado." },
] as const;

export type VideoStyle = typeof videoStyles[number]["id"];
export const maxVideoBytes = 200 * 1024 * 1024;
export const maxVideoSeconds = 300;
export const videoWidth = 1080;
export const videoHeight = 1920;

export type ImportedVideo = { id: string; duration: number; hasAudio: boolean };
export type EditedVideo = {
  adjustedAudio: boolean; cutPauses: boolean; captions: boolean; motion: boolean;
  cards?: number; soundEffects?: boolean; removedSeconds?: number; director?: "local" | "nvidia" | "fallback";
};
export type VideoJob =
  | { status: "processing"; startedAt: number }
  | { status: "ready"; result: EditedVideo }
  | { status: "failed"; error: string };

export type VideoDraft = {
  recording?: ImportedVideo & { name: string };
  style: VideoStyle;
  customText?: Partial<Record<"business" | "headline" | "highlights" | "cta", string>>;
  aiDirection?: boolean;
  preview?: EditedVideo & { url: string };
  timelinePending?: boolean;
  pendingJob?: { id: string; signature: string };
};
