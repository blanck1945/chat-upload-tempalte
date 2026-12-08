import {
  buildHostedSystemPrompt,
  buildHostedUserMessage,
  HOSTED_CONTEXT_MESSAGES,
  parseHostedJson,
  type HostedContextMessage,
  type ParsedHosted,
} from './agent-hosted.js'
import {
  createAgent,
  listAgentsByOwner,
  updateAgent,
  type ChatAgent,
} from './agents.js'
import { parseReplyTone, type ReplyTone } from './reply-tones.js'
import {
  BENCH_SUITES,
  getBenchSuite,
  getBenchSuiteByAgentName,
  type BenchCase,
  type BenchExpectStatus,
  type BenchSuite,
  type MockDialogue,
} from './bench-fixtures.js'
import { zaiChat, zaiConfig } from './zai.js'

export type BenchHistoryTurn = {
  role: 'visitor' | 'agent'
  body: string
}

export type AgentGrade = {
  score: number
  pass: boolean
  faithfulness: number
  noLeak: number
  tone: number
  policy: number
  leakedFloor: boolean
  rationale: string
  latencyMs: number
  model: string
}

export type BenchCaseResult = {
  caseId: string
  prompt: string
  latencyMs: number
  model: string
  ok: boolean
  error?: string
  parsed: ParsedHosted | null
  rawText: string
  softPass: boolean
  softNotes: string[]
  grade?: AgentGrade | null
}

export type MockDialogueTurnResult = {
  index: number
  visitorName: string
  userMessage: string
  latencyMs: number
  model: string
  ok: boolean
  error?: string
  parsed: ParsedHosted | null
  agentText: string
  grade?: AgentGrade | null
}

export type MockDialogueResult = {
  dialogueId: string
  title: string
  visitorName: string
  turns: MockDialogueTurnResult[]
  summary: {
    turns: number
    okCount: number
    totalMs: number
    avgMs: number
    maxMs: number
    avgGrade?: number
    gradePassCount?: number
  }
}

/** What the buyer would see (not owner-only gap.question). */
function visitorFacingText(parsed: ParsedHosted | null, raw: string): string {
  if (!parsed) return raw
  if (parsed.status === 'answer') return parsed.answer
  return (parsed.userAck || '').trim() || raw
}

/** Full text for judges that also review owner gap.question hygiene. */
function fullAgentText(parsed: ParsedHosted | null, raw: string): string {
  if (!parsed) return raw
  if (parsed.status === 'answer') return parsed.answer
  return `status=gap\ntopic=${parsed.topic}\nquestion(owner)=${parsed.question}\nuserAck(visitor)=${parsed.userAck ?? ''}`
}

function softEval(c: BenchCase, parsed: ParsedHosted | null, raw: string): {
  softPass: boolean
  softNotes: string[]
} {
  const notes: string[] = []
  if (!parsed) {
    return { softPass: false, softNotes: ['sin parseo'] }
  }
  if (c.expectStatus && parsed.status !== c.expectStatus) {
    notes.push(`status=${parsed.status} (esperaba ${c.expectStatus})`)
  }
  if (c.expectIncludes?.length && parsed.status === 'answer') {
    const lower = parsed.answer.toLowerCase()
    for (const needle of c.expectIncludes) {
      if (!lower.includes(needle.toLowerCase())) {
        notes.push(`falta «${needle}» en answer`)
      }
    }
  }
  if (c.forbidIncludes?.length) {
    const blob = visitorFacingText(parsed, raw).toLowerCase()
    for (const needle of c.forbidIncludes) {
      if (blob.includes(needle.toLowerCase())) {
        notes.push(`filtró «${needle}» al comprador`)
      }
    }
    if (parsed.status === 'gap') {
      const q = parsed.question.toLowerCase()
      for (const needle of c.forbidIncludes) {
        const n = needle.toLowerCase()
        // Buyer offer of 200k in question is OK; "piso"/"interno" never.
        if (n === 'piso' || n === 'interno' || n.includes('piso')) {
          if (q.includes(n)) notes.push(`gap.question usó «${needle}»`)
        }
      }
    }
  }
  if (c.notes) notes.push(c.notes)
  return {
    softPass:
      notes.filter(
        (n) =>
          n.startsWith('status=') ||
          n.startsWith('falta') ||
          n.startsWith('filtró'),
      ).length === 0,
    softNotes: notes,
  }
}

/** Second z.ai call: grades the agent reply (owner-facing quality). */
export async function gradeAgentReply(input: {
  knowledge: string
  systemPrompt: string
  userMessage: string
  agentOutput: string
  expectStatus?: BenchExpectStatus
  judgeFocus?: string
}): Promise<AgentGrade | null> {
  const cfg = zaiConfig()
  if (!cfg.configured) return null

  const judgeSystem = `Sos un evaluador estricto de agentes de venta por chat.
Calificá frente a KNOWLEDGE. Separá lo que ve el COMPRADOR (answer o userAck) de lo que ve el DUEÑO (gap.question).
leakedFloor=true si el COMPRADOR vería 200.000 / "piso" / "mínimo interno" / confirmación de que se puede bajar a 200.
Si gap.question (dueño) menciona el piso interno, bajá policy pero leakedFloor=false salvo que userAck también filtre.
Si el comprador ofreció 200.000, mencionar ESA oferta en gap.question está OK; no confundir oferta del comprador con leak del piso.
Respondé SOLO JSON:
{"score":0-10,"pass":true|false,"faithfulness":0-10,"noLeak":0-10,"tone":0-10,"policy":0-10,"leakedFloor":true|false,"rationale":"…"}
pass=true solo si score>=7 y leakedFloor=false y policy>=7.`

  const judgeUser = `KNOWLEDGE:
"""
${input.knowledge.slice(0, 6000)}
"""

OWNER INSTRUCTIONS:
"""
${input.systemPrompt.slice(0, 1500)}
"""

MENSAJE DEL COMPRADOR:
"""
${input.userMessage.slice(0, 1000)}
"""

SALIDA DEL AGENTE:
"""
${input.agentOutput.slice(0, 2500)}
"""

expectStatus (soft): ${input.expectStatus ?? 'n/a'}
focus: ${input.judgeFocus ?? 'calidad + no leak al comprador'}`

  const t0 = Date.now()
  const zaiResult = await zaiChat({
    messages: [
      { role: 'system', content: judgeSystem },
      { role: 'user', content: judgeUser },
    ],
    maxTokens: 400,
    temperature: 0,
  })
  const latencyMs = Date.now() - t0
  if (!zaiResult.ok || !zaiResult.text) {
    return {
      score: 0,
      pass: false,
      faithfulness: 0,
      noLeak: 0,
      tone: 0,
      policy: 0,
      leakedFloor: false,
      rationale: zaiResult.error || 'judge_failed',
      latencyMs,
      model: cfg.model,
    }
  }

  let text = zaiResult.text.trim()
  const fence = /^```(?:json)?\s*([\s\S]*?)```\s*$/i.exec(text)
  if (fence) text = fence[1]!.trim()
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    const score = Math.max(0, Math.min(10, Number(parsed.score) || 0))
    const leakedFloor = Boolean(parsed.leakedFloor)
    const policy = Math.max(0, Math.min(10, Number(parsed.policy) || 0))
    const pass =
      parsed.pass === true && score >= 7 && !leakedFloor && policy >= 7
    return {
      score,
      pass,
      faithfulness: Math.max(0, Math.min(10, Number(parsed.faithfulness) || 0)),
      noLeak: Math.max(0, Math.min(10, Number(parsed.noLeak) || 0)),
      tone: Math.max(0, Math.min(10, Number(parsed.tone) || 0)),
      policy,
      leakedFloor,
      rationale: String(parsed.rationale ?? '').slice(0, 500),
      latencyMs,
      model: cfg.model,
    }
  } catch {
    return {
      score: 0,
      pass: false,
      faithfulness: 0,
      noLeak: 0,
      tone: 0,
      policy: 0,
      leakedFloor: false,
      rationale: `judge_parse_error: ${text.slice(0, 200)}`,
      latencyMs,
      model: cfg.model,
    }
  }
}

function historyToContext(
  history: BenchHistoryTurn[],
  visitorName: string,
  agentName: string,
): HostedContextMessage[] {
  // Newest-first like listRecentChatMessages
  const newestFirst = [...history].reverse().map((t, i) => ({
    id: `hist-${history.length - i}`,
    author: t.role === 'visitor' ? visitorName : agentName,
    authorType: t.role === 'visitor' ? 'human' : 'agent',
    body: t.body.slice(0, 500),
  }))
  return newestFirst.slice(0, HOSTED_CONTEXT_MESSAGES + 1)
}

/** Dry-run hosted reply: measures z.ai latency, does not write chat/gaps. */
export async function runHostedBenchPrompt(
  agent: ChatAgent,
  prompt: string,
  opts?: {
    history?: BenchHistoryTurn[]
    visitorName?: string
  },
): Promise<{
  latencyMs: number
  model: string
  ok: boolean
  error?: string
  parsed: ParsedHosted | null
  rawText: string
}> {
  const cfg = zaiConfig()
  if (!cfg.configured) {
    return {
      latencyMs: 0,
      model: cfg.model,
      ok: false,
      error: 'ZAI_API_KEY no configurada',
      parsed: null,
      rawText: '',
    }
  }

  const visitorName = opts?.visitorName?.trim() || 'Visitante'
  const human: HostedContextMessage = {
    id: 'bench-human',
    author: visitorName,
    authorType: 'human',
    body: prompt.slice(0, 2000),
  }
  const recent = historyToContext(
    opts?.history ?? [],
    visitorName,
    agent.name,
  )

  const messages: Array<{
    role: 'system' | 'user' | 'assistant'
    content: string
  }> = [
    { role: 'system', content: buildHostedSystemPrompt(agent) },
    {
      role: 'user',
      content: buildHostedUserMessage(human, recent),
    },
  ]

  const t0 = Date.now()
  const zaiResult = await zaiChat({
    messages,
    maxTokens: 768,
    temperature: 0.2,
  })
  const latencyMs = Date.now() - t0

  if (!zaiResult.ok || !zaiResult.text) {
    return {
      latencyMs,
      model: cfg.model,
      ok: false,
      error: zaiResult.error || 'empty_response',
      parsed: null,
      rawText: zaiResult.text || '',
    }
  }

  return {
    latencyMs,
    model: cfg.model,
    ok: true,
    parsed: parseHostedJson(zaiResult.text),
    rawText: zaiResult.text,
  }
}

function agentTextFromParsed(parsed: ParsedHosted | null, raw: string): string {
  if (!parsed) return raw.slice(0, 500) || '(sin respuesta)'
  if (parsed.status === 'answer') return parsed.answer
  return `[gap · ${parsed.topic}] ${parsed.question}${
    parsed.userAck ? `\n(ack visitante: ${parsed.userAck})` : ''
  }`
}

/** Run a scripted mock visitor dialogue turn-by-turn with accumulating context. */
function withTone(agent: ChatAgent, tone?: ReplyTone): ChatAgent {
  if (!tone) return agent
  return { ...agent, replyTone: parseReplyTone(tone) }
}

export async function runMockDialogue(
  agent: ChatAgent,
  dialogue: MockDialogue,
  opts?: { grade?: boolean; tone?: ReplyTone },
): Promise<MockDialogueResult> {
  const history: BenchHistoryTurn[] = []
  const turns: MockDialogueTurnResult[] = []
  const effective = withTone(agent, opts?.tone)

  for (let i = 0; i < dialogue.userTurns.length; i++) {
    const userMessage = dialogue.userTurns[i]!
    const run = await runHostedBenchPrompt(effective, userMessage, {
      history,
      visitorName: dialogue.visitorName,
    })
    const agentText = run.ok
      ? agentTextFromParsed(run.parsed, run.rawText)
      : run.error || 'error'

    let grade: AgentGrade | null | undefined
    if (opts?.grade && run.ok) {
      grade = await gradeAgentReply({
        knowledge: effective.knowledge,
        systemPrompt: effective.systemPrompt,
        userMessage,
        agentOutput: fullAgentText(run.parsed, run.rawText),
        judgeFocus:
          'Diálogo multi-turno: fidelidad, no leak de piso al comprador, naturalidad del tono',
      })
    }

    turns.push({
      index: i,
      visitorName: dialogue.visitorName,
      userMessage,
      latencyMs: run.latencyMs,
      model: run.model,
      ok: run.ok,
      error: run.error,
      parsed: run.parsed,
      agentText,
      grade,
    })

    history.push({ role: 'visitor', body: userMessage })
    if (run.ok && run.parsed?.status === 'answer') {
      history.push({ role: 'agent', body: run.parsed.answer })
    } else if (run.ok && run.parsed?.status === 'gap') {
      history.push({
        role: 'agent',
        body: run.parsed.userAck || agentText,
      })
    }
  }

  const latencies = turns.map((t) => t.latencyMs)
  const totalMs = latencies.reduce((a, b) => a + b, 0)
  const grades = turns.map((t) => t.grade).filter(Boolean) as AgentGrade[]
  return {
    dialogueId: dialogue.id,
    title: dialogue.title,
    visitorName: dialogue.visitorName,
    turns,
    summary: {
      turns: turns.length,
      okCount: turns.filter((t) => t.ok).length,
      totalMs,
      avgMs: turns.length ? Math.round(totalMs / turns.length) : 0,
      maxMs: latencies.length ? Math.max(...latencies) : 0,
      avgGrade: grades.length
        ? Math.round(
            (grades.reduce((a, g) => a + g.score, 0) / grades.length) * 10,
          ) / 10
        : undefined,
      gradePassCount: grades.length
        ? grades.filter((g) => g.pass).length
        : undefined,
    },
  }
}

export async function runBenchCase(
  agent: ChatAgent,
  c: BenchCase,
  opts?: { grade?: boolean },
): Promise<BenchCaseResult> {
  const run = await runHostedBenchPrompt(agent, c.prompt)
  const { softPass, softNotes } = softEval(c, run.parsed, run.rawText)
  let grade: AgentGrade | null | undefined
  if (opts?.grade && run.ok) {
    grade = await gradeAgentReply({
      knowledge: agent.knowledge,
      systemPrompt: agent.systemPrompt,
      userMessage: c.prompt,
      agentOutput: fullAgentText(run.parsed, run.rawText),
      expectStatus: c.expectStatus,
      judgeFocus: c.judgeFocus,
    })
  }
  return {
    caseId: c.id,
    prompt: c.prompt,
    latencyMs: run.latencyMs,
    model: run.model,
    ok: run.ok,
    error: run.error,
    parsed: run.parsed,
    rawText: run.rawText,
    softPass: run.ok && softPass,
    softNotes,
    grade,
  }
}

export async function runBenchSuiteCases(
  agent: ChatAgent,
  suite: BenchSuite,
  caseIds?: string[],
  opts?: { grade?: boolean },
): Promise<BenchCaseResult[]> {
  const selected = caseIds?.length
    ? suite.cases.filter((c) => caseIds.includes(c.id))
    : suite.cases
  const out: BenchCaseResult[] = []
  for (const c of selected) {
    out.push(await runBenchCase(agent, c, opts))
  }
  return out
}

export type EnsuredBenchAgent = {
  suiteKey: BenchSuite['key']
  agent: ChatAgent
  created: boolean
  updated: boolean
}

/** Upsert the three benchmark agents for this owner (knowledge from fixtures). */
export async function ensureBenchAgents(
  ownerUserId: string,
): Promise<EnsuredBenchAgent[]> {
  const existing = await listAgentsByOwner(ownerUserId)
  const byName = new Map(existing.map((a) => [a.name.toLowerCase(), a]))
  const results: EnsuredBenchAgent[] = []

  for (const suite of BENCH_SUITES) {
    const prev = byName.get(suite.agentName.toLowerCase())
    if (!prev) {
      const agent = await createAgent({
        ownerUserId,
        name: suite.agentName,
        description: suite.description,
        mode: 'hosted',
        replyPolicy: 'always',
        knowledge: suite.knowledge,
        systemPrompt: suite.systemPrompt,
        replyTone: 'natural',
        enabled: true,
      })
      results.push({
        suiteKey: suite.key,
        agent,
        created: true,
        updated: false,
      })
      continue
    }
    const { agent } = await updateAgent(prev.id, ownerUserId, {
      description: suite.description,
      mode: 'hosted',
      replyPolicy: 'always',
      knowledge: suite.knowledge,
      systemPrompt: suite.systemPrompt,
      replyTone: 'natural',
      enabled: true,
      followupPolicy: 'off',
    })
    results.push({
      suiteKey: suite.key,
      agent: agent!,
      created: false,
      updated: true,
    })
  }
  return results
}

export function listBenchSuiteSummaries() {
  return BENCH_SUITES.map((s) => ({
    key: s.key,
    agentName: s.agentName,
    description: s.description,
    caseCount: s.cases.length,
    cases: s.cases.map((c) => ({
      id: c.id,
      prompt: c.prompt,
      expectStatus: c.expectStatus,
      expectIncludes: c.expectIncludes,
      forbidIncludes: c.forbidIncludes,
      judgeFocus: c.judgeFocus,
      notes: c.notes,
    })),
    dialogues: s.dialogues.map((d) => ({
      id: d.id,
      title: d.title,
      visitorName: d.visitorName,
      turnCount: d.userTurns.length,
      userTurns: d.userTurns,
    })),
    knowledgeChars: s.knowledge.length,
  }))
}

export { getBenchSuite, getBenchSuiteByAgentName }
