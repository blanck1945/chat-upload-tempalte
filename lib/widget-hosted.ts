import {
  agentReplyPolicyMatches,
  checkRateLimit,
  idempotencyMessageId,
  insertAgentGap,
  type ChatAgent,
} from './agents.js'
import {
  buildHostedSystemPrompt,
  buildHostedUserMessage,
  parseHostedJson,
  type HostedContextMessage,
} from './agent-hosted.js'
import { insertChatMessage, MAX_BODY_LEN } from './turso.js'
import { zaiChat, zaiConfig } from './zai.js'
import {
  insertWidgetMessage,
  listWidgetMessages,
  type AuthenticatedWidgetSite,
  type WidgetMessage,
} from './widget.js'
import {
  gapOwnerBody,
  publicOwnerHandle,
} from './agent-hosted.js'

const DEFAULT_PUBLIC_DEFERRAL =
  'Gracias por su consulta. Voy a verificar la información con el equipo y le responderé a la brevedad.'

function syntheticGapReason(
  zaiResult: Awaited<ReturnType<typeof zaiChat>>,
): string {
  // Never paste upstream error bodies; never claim "Z.ai missing" here
  // (missing key is handled by early return).
  if (zaiResult.error) {
    return 'El proveedor de IA no respondió. Reintentá más tarde o revisá la configuración del servidor.'
  }
  return 'No se pudo obtener respuesta del modelo.'
}

function toHostedContext(m: WidgetMessage): HostedContextMessage {
  return {
    id: m.id,
    author: m.author,
    authorType: m.authorType,
    body: m.body,
  }
}

async function notifyOwnerOnBridgeTimeline(
  agent: ChatAgent,
  human: WidgetMessage,
  topic: string,
  question: string,
): Promise<void> {
  const owner = await publicOwnerHandle(agent)
  await insertAgentGap({
    agentId: agent.id,
    questionMessageId: `widget:${human.id}`,
    askerAuthor: human.author,
    askerAuthorId: null,
    questionBody: human.body,
    gapTopic: topic,
    gapDetail: question,
  })
  const gapBody = gapOwnerBody(
    owner,
    agent.name,
    topic,
    question,
    human.author,
    human.body,
  )
  await insertChatMessage({
    id: idempotencyMessageId(agent.id, `widget-gap:${human.id}`),
    author: agent.name,
    body: gapBody,
    authorType: 'agent',
    authorId: agent.id,
    replyToId: null,
  })
}

export async function postVisitorWidgetMessage(
  auth: AuthenticatedWidgetSite,
  threadId: string,
  body: string,
): Promise<WidgetMessage> {
  const visitor = await insertWidgetMessage({
    siteId: auth.site.id,
    threadId,
    authorType: 'visitor',
    author: 'Visitante',
    body,
  })

  const { agent } = auth
  if (agent.mode === 'hosted' && agent.enabled) {
    try {
      const { waitUntil } = await import('@vercel/functions')
      waitUntil(dispatchWidgetHostedReply(auth, visitor))
    } catch {
      void dispatchWidgetHostedReply(auth, visitor)
    }
  }

  return visitor
}

export async function dispatchWidgetHostedReply(
  auth: AuthenticatedWidgetSite,
  visitorMsg: WidgetMessage,
): Promise<void> {
  const { agent, site } = auth
  if (!agentReplyPolicyMatches(agent, visitorMsg.body)) return

  // Sin ZAI_API_KEY: no responder ni avisar en el widget / timeline.
  if (!zaiConfig().configured) return

  const perAgent = await checkRateLimit(agent.id, 'hosted')
  if (!perAgent.ok) return
  const global = await checkRateLimit('__global__', 'hosted')
  if (!global.ok) return

  const { messages: threadMsgsAsc } = await listWidgetMessages(
    site.id,
    visitorMsg.threadId,
    20,
  )
  // listWidgetMessages returns chronological ASC of the newest N.
  const recentNewestFirst = [...threadMsgsAsc].reverse()

  const messages: Array<{
    role: 'system' | 'user' | 'assistant'
    content: string
  }> = [
    { role: 'system', content: buildHostedSystemPrompt(agent) },
    {
      role: 'user',
      content: buildHostedUserMessage(
        toHostedContext(visitorMsg),
        recentNewestFirst.map(toHostedContext),
      ),
    },
  ]

  const zaiResult = await zaiChat({ messages, maxTokens: 768, temperature: 0.2 })

  let parsed
  if (!zaiResult.ok || !zaiResult.text) {
    // Solo silencio si falta la key (también cubierto por early return arriba).
    if (zaiResult.simulated && zaiResult.error === 'missing_key') return
    parsed = {
      status: 'gap' as const,
      topic: 'hosted_error',
      question: syntheticGapReason(zaiResult),
    }
  } else {
    parsed = parseHostedJson(zaiResult.text)
  }

  if (parsed.status === 'answer') {
    await insertWidgetMessage({
      siteId: site.id,
      threadId: visitorMsg.threadId,
      authorType: 'agent',
      author: agent.name,
      body: parsed.answer,
      replyToId: visitorMsg.id,
      id: idempotencyMessageId(agent.id, `widget:${visitorMsg.id}:answer`),
    })
    return
  }

  const topic = parsed.topic
  const question = parsed.question
  await notifyOwnerOnBridgeTimeline(agent, visitorMsg, topic, question)

  const policy = agent.followupPolicy
  if (policy === 'ask_me' || policy === 'auto') {
    const ack =
      parsed.status === 'gap' && parsed.userAck?.trim()
        ? parsed.userAck.trim().slice(0, MAX_BODY_LEN)
        : DEFAULT_PUBLIC_DEFERRAL
    await insertWidgetMessage({
      siteId: site.id,
      threadId: visitorMsg.threadId,
      authorType: 'agent',
      author: agent.name,
      body: ack,
      replyToId: visitorMsg.id,
      id: idempotencyMessageId(agent.id, `widget:${visitorMsg.id}:ack`),
    })
  }
}