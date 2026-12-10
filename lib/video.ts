export const videoStyles = [
  { id: "natural", label: "Natural", description: "Cortes suaves, legendas e uma abertura discreta." },
  { id: "dynamic", label: "Dinâmico", description: "Cortes mais curtos, zooms leves e destaque para números na fala." },
  { id: "uncut", label: "Sem cortes", description: "Mantém a gravação inteira e ajusta o áudio e o formato." },
] as const;

export type VideoStyle = typeof videoStyles[number]["id"];
export const maxVideoBytes = 200 * 1024 * 1024;
export const maxVideoSeconds = 300;
export const videoWidth = 1080;
export const videoHeight = 1920;

export type ImportedVideo = { id: string; duration: number; hasAudio: boolean };
export type EditedVideo = { adjustedAudio: boolean; cutPauses: boolean; captions: boolean; motion: boolean };
export type VideoJob =
  | { status: "processing"; startedAt: number }
  | { status: "ready"; result: EditedVideo }
  | { status: "failed"; error: string };
