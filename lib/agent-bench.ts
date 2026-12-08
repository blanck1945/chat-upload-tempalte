import {
  buildHostedSystemPrompt,
  parseHostedJson,
  type ParsedHosted,
} from './agent-hosted.js'
import {
  createAgent,
  listAgentsByOwner,
  updateAgent,
  type ChatAgent,
} from './agents.js'
import {
  BENCH_SUITES,
  getBenchSuite,
  getBenchSuiteByAgentName,
  type BenchCase,
  type BenchSuite,
} from './bench-fixtures.js'
import { zaiChat, zaiConfig } from './zai.js'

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
}

function softEval(c: BenchCase, parsed: ParsedHosted | null): {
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
  if (c.notes) notes.push(c.notes)
  return { softPass: notes.filter((n) => n.startsWith('status=') || n.startsWith('falta')).length === 0, softNotes: notes }
}

/** Dry-run hosted reply: measures z.ai latency, does not write chat/gaps. */
export async function runHostedBenchPrompt(
  agent: ChatAgent,
  prompt: string,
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

  const messages: Array<{
    role: 'system' | 'user' | 'assistant'
    content: string
  }> = [
    { role: 'system', content: buildHostedSystemPrompt(agent) },
    {
      role: 'user',
      content: buildHostedUserMessageSolo(prompt),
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

function buildHostedUserMessageSolo(prompt: string): string {
  return prompt.slice(0, 2000)
}

export async function runBenchCase(
  agent: ChatAgent,
  c: BenchCase,
): Promise<BenchCaseResult> {
  const run = await runHostedBenchPrompt(agent, c.prompt)
  const { softPass, softNotes } = softEval(c, run.parsed)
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
  }
}

export async function runBenchSuiteCases(
  agent: ChatAgent,
  suite: BenchSuite,
  caseIds?: string[],
): Promise<BenchCaseResult[]> {
  const selected = caseIds?.length
    ? suite.cases.filter((c) => caseIds.includes(c.id))
    : suite.cases
  const out: BenchCaseResult[] = []
  for (const c of selected) {
    out.push(await runBenchCase(agent, c))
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
      notes: c.notes,
    })),
    knowledgeChars: s.knowledge.length,
  }))
}

export { getBenchSuite, getBenchSuiteByAgentName }
