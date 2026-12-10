import { z } from "zod";

export const channels = ["Instagram Reels", "TikTok", "Facebook Reels"] as const;
export const goals = ["Receber mensagens", "Gerar vendas", "Divulgar a marca"] as const;
export const tones = ["Conversacional", "Energético", "Informativo"] as const;
const line = (max: number) => z.string().trim().min(1).max(max);

export const briefSchema = z.object({
  business: line(100),
  offer: line(280),
  audience: line(180),
  detail: z.string().trim().max(280),
  channel: z.enum(channels),
  goal: z.enum(goals),
  tone: z.enum(tones),
  duration: z.union([z.literal(15), z.literal(30), z.literal(45)]),
});

export const sceneTextLimits = { visual: 300, speech: 500, overlay: 160 } as const;
export const sceneTextSchema = z.object({
  visual: line(sceneTextLimits.visual),
  speech: line(sceneTextLimits.speech),
  overlay: line(sceneTextLimits.overlay),
});
export const sceneSchema = sceneTextSchema.extend({
  seconds: z.number().int().positive().max(45),
});

export const creativeSchema = z.object({
  title: line(140),
  scenes: z.array(sceneSchema).min(3).max(6),
  caption: line(850),
  cta: line(160),
});

export const sceneRequestSchema = z.object({
  brief: briefSchema,
  creative: creativeSchema,
  sceneIndex: z.number().int().nonnegative(),
}).refine(({ brief, creative, sceneIndex }) =>
  sceneIndex < creative.scenes.length
  && creative.scenes.reduce((sum, scene) => sum + scene.seconds, 0) === brief.duration,
);

export type Brief = z.infer<typeof briefSchema>;
export type Creative = z.infer<typeof creativeSchema>;
export type Scene = z.infer<typeof sceneSchema>;
export type SceneText = z.infer<typeof sceneTextSchema>;
export type SceneRequest = z.infer<typeof sceneRequestSchema>;
export type Generation = { mode: "demo" | "nvidia"; creative: Creative };

export const emptyBrief: Brief = {
  business: "", offer: "", audience: "", detail: "",
  channel: channels[0], goal: goals[0], tone: tones[0], duration: 30,
};

export const exampleBrief: Brief = {
  ...emptyBrief,
  business: "Café da Vila",
  offer: "Combo de cappuccino e pão de queijo",
  audience: "Pessoas que trabalham perto do café",
  detail: "O combo é servido de segunda a sexta, até as 11h.",
};

export function demoCreative(brief: Brief): Creative {
  const { business, offer, audience, detail, goal, tone, duration, channel } = brief;
  const cta = {
    "Receber mensagens": "Mande uma mensagem para saber mais!",
    "Gerar vendas": "Fale com a gente e faça seu pedido!",
    "Divulgar a marca": "Siga nosso perfil para conhecer mais!",
  }[goal];
  const hook = {
    Conversacional: "Já conhece essa opção?",
    Energético: "Olha só o que a gente preparou!",
    Informativo: "Veja o que você encontra por aqui.",
  }[tone];
  const introduction = `Aqui é da ${business}. Temos uma oferta para você: ${offer}`;
  const extendedSpeech = detail && introduction.length + detail.length < 500
    ? `${introduction}\n${detail}`
    : introduction;
  const scenes = [{
    seconds: duration / 5,
    visual: `Abra com um close do produto ou uma demonstração do serviço. Pense neste público: ${audience}`,
    speech: hook,
    overlay: "Conheça nossa oferta",
  }, {
    seconds: duration * 3 / 5,
    visual: channel === "TikTok"
      ? "Em vídeo vertical, alterne entre uma demonstração e um detalhe da oferta."
      : "Em vídeo vertical, mostre a oferta em uso ou sendo preparada.",
    speech: duration === 15 ? offer : extendedSpeech,
    overlay: offer.length <= 65 ? offer : business,
  }, {
    seconds: duration / 5,
    visual: "Finalize falando para a câmera. Mostre o nome do negócio na tela.",
    speech: cta,
    overlay: cta,
  }];
  return {
    title: `${business} · ${duration}s`,
    scenes,
    caption: [`${offer} | ${business}`, detail, cta]
      .filter(Boolean).join("\n\n"),
    cta,
  };
}

export function demoScene({ brief, creative, sceneIndex }: SceneRequest): SceneText {
  const last = sceneIndex === creative.scenes.length - 1;
  const options: [SceneText, SceneText] = last ? [{
    visual: "Mostre a marca no encerramento enquanto o áudio convida o público a agir.",
    speech: `Quer continuar? ${creative.cta}`,
    overlay: brief.business,
  }, {
    visual: "Feche com um plano fixo do produto ou serviço e fale por cima da imagem.",
    speech: creative.cta,
    overlay: "Veja como participar",
  }] : sceneIndex === 0 ? [{
    visual: "Comece com a pessoa responsável pelo negócio olhando direto para a câmera.",
    speech: `Deixa eu te apresentar a ${brief.business}.`,
    overlay: brief.business,
  }, {
    visual: "Mostre a oferta logo no primeiro segundo e depois abra o plano para revelar o negócio.",
    speech: "Olha o que a gente preparou para você.",
    overlay: "Veja de perto",
  }] : [{
    visual: "Mostre um detalhe da oferta em primeiro plano e grave a fala em narração.",
    speech: brief.offer,
    overlay: brief.offer.length <= 65 ? brief.offer : brief.business,
  }, {
    visual: "Mostre a preparação ou a demonstração da oferta em dois planos curtos.",
    speech: brief.detail || `É isso que você encontra na ${brief.business}.`,
    overlay: "Por dentro da oferta",
  }];
  return options[creative.scenes[sceneIndex].visual === options[0].visual ? 1 : 0];
}
