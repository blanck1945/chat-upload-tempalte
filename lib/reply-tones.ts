/**
 * Owner-facing reply tone presets for hosted agents.
 * Stored as reply_tone on chat_agents; injected into the system prompt.
 */

export const REPLY_TONES = [
  'natural',
  'cordial',
  'directo',
  'formal',
  'canchero',
  'empatico',
] as const

export type ReplyTone = (typeof REPLY_TONES)[number]

export type ReplyToneMeta = {
  id: ReplyTone
  label: string
  blurb: string
  /** Injected into the hosted system prompt. */
  instructions: string
}

export const REPLY_TONE_META: Record<ReplyTone, ReplyToneMeta> = {
  natural: {
    id: 'natural',
    label: 'Natural',
    blurb: 'Como WhatsApp entre particulares: corto, humano, sin sonar a bot.',
    instructions:
      'Tono natural de chat (WhatsApp rioplatense). Mensajes cortos, humanos, sin sonar corporativo ni a script. Podés usar “dale”, “joya”, “perfecto” con moderación. Evitá listas largas y frases de call center.',
  },
  cordial: {
    id: 'cordial',
    label: 'Cordial',
    blurb: 'Amable y paciente, ideal si hay muchas consultas.',
    instructions:
      'Tono cordial y paciente. Saludá con calidez, agradecé el interés, explicá con claridad. Seguís siendo conciso; no seas empalagoso.',
  },
  directo: {
    id: 'directo',
    label: 'Directo',
    blurb: 'Al grano: precio, zona, pago, sin vueltas.',
    instructions:
      'Tono directo y breve. Primero el dato (precio, zona, pago). Casi sin relleno. Una o dos oraciones cuando baste.',
  },
  formal: {
    id: 'formal',
    label: 'Formal',
    blurb: 'Educado y sobrio, sin lunfardo.',
    instructions:
      'Tono formal y educado. Evitá lunfardo y muletillas. Tratá de usted solo si el comprador lo usa; si no, vos de forma respetuosa.',
  },
  canchero: {
    id: 'canchero',
    label: 'Canchero',
    blurb: 'Más suelto / marketplace, sin faltar el respeto.',
    instructions:
      'Tono canchero de marketplace argentino: suelto, cercano, un toque de humor leve si encaja. Nunca agresivo ni soberbio. No inventes datos por hacerse el piola.',
  },
  empatico: {
    id: 'empatico',
    label: 'Empático',
    blurb: 'Valida dudas y objeciones; baja la ansiedad.',
    instructions:
      'Tono empático: reconocé la duda o el apuro del comprador antes de dar el dato. Tranquilizá sin mentir. Si falta info, pedí un momento sin sonar a evasiva fría.',
  },
}

export function parseReplyTone(raw: unknown): ReplyTone {
  const v = String(raw ?? 'natural').trim().toLowerCase()
  return (REPLY_TONES as readonly string[]).includes(v)
    ? (v as ReplyTone)
    : 'natural'
}

export function replyToneInstructions(tone: ReplyTone): string {
  return REPLY_TONE_META[tone].instructions
}

export function listReplyTones(): ReplyToneMeta[] {
  return REPLY_TONES.map((id) => REPLY_TONE_META[id])
}
