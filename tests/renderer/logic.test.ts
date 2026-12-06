import { describe, expect, it } from 'vitest'
import type { ChatMessage, StreamEvent } from '@shared/types'
import { buildTurns } from '@/features/conversation/turns'
import {
  actionBarPosition,
  boxFromPoints,
  clampPoint,
  isSelectable,
  physicalSize
} from '@/features/capture/selection'
import { parseWindowKind } from '@/app/router'
import { formatBytes, timeAgo } from '@/lib/format'
import {
  reduceStreamEvent,
  type ConversationData,
  type StreamState
} from '@/stores/conversationStore'

const session = { id: 's1', title: 'T', status: 'active' as const, createdAt: 1, updatedAt: 1 }
const base = (over: Partial<ConversationData> = {}): ConversationData => ({
  active: session,
  messages: [],
  streams: {},
  unsaved: {},
  ...over
})
const identity = (
  over: Partial<{ requestId: string; provider: 'openai' | 'gemini'; sessionId: string }> = {}
) => ({
  requestId: 'r1',
  sessionId: 's1',
  responseGroupId: 'g1',
  provider: 'openai' as const,
  model: 'm',
  ...over
})
const message = (over: Partial<ChatMessage>): ChatMessage => ({
  id: 'm1',
  sessionId: 's1',
  role: 'assistant',
  content: 'hi',
  provider: 'openai',
  model: 'm',
  responseGroupId: 'g1',
  inputTokens: null,
  outputTokens: null,
  createdAt: 1,
  ...over
})
const apply = (state: ConversationData, ...events: StreamEvent[]) =>
  events.reduce((s, e) => ({ ...s, ...reduceStreamEvent(s, e) }), state)

describe('reduceStreamEvent', () => {
  it('builds a live answer from start and chunk events', () => {
    const next = apply(
      base(),
      { type: 'start', ...identity() },
      { type: 'chunk', text: 'Hel', ...identity() },
      { type: 'chunk', text: 'lo', ...identity() }
    )
    expect(next.streams['r1']).toMatchObject({
      text: 'Hello',
      status: 'streaming',
      provider: 'openai'
    })
  })

  it('handles a chunk that arrives before its start event', () => {
    const next = apply(base(), { type: 'chunk', text: 'Hi', ...identity() })
    expect(next.streams['r1']?.text).toBe('Hi')
  })

  it('turns a finished answer into a message and drops the stream', () => {
    const done: StreamEvent = {
      type: 'done',
      message: message({ id: 'a1', content: 'Hello' }),
      saved: true,
      ...identity()
    }
    const next = apply(base(), { type: 'chunk', text: 'Hello', ...identity() }, done)
    expect(next.streams).toEqual({})
    expect(next.messages.map((m) => m.id)).toEqual(['a1'])
    expect(next.unsaved).toEqual({})
  })

  it('remembers answers that could not be saved', () => {
    const next = apply(base(), {
      type: 'done',
      message: message({ id: 'a1' }),
      saved: false,
      ...identity()
    })
    expect(next.unsaved).toEqual({ a1: true })
  })

  it('does not duplicate a message that was already loaded', () => {
    const existing = message({ id: 'a1' })
    const next = apply(base({ messages: [existing] }), {
      type: 'done',
      message: existing,
      saved: true,
      ...identity()
    })
    expect(next.messages).toHaveLength(1)
  })

  it('keeps a failed answer visible so the user can read why', () => {
    const next = apply(base(), {
      type: 'error',
      error: { code: 'RATE_LIMIT', message: 'Slow down' },
      ...identity()
    })
    expect(next.streams['r1']).toMatchObject({ status: 'error', error: { code: 'RATE_LIMIT' } })
  })

  it('keeps what had arrived when a request is stopped, or nothing when there is none', () => {
    const stopped = apply(
      base(),
      { type: 'chunk', text: 'part', ...identity() },
      { type: 'cancelled', message: message({ id: 'p1', content: 'part' }), ...identity() }
    )
    expect(stopped.streams).toEqual({})
    expect(stopped.messages[0]?.content).toBe('part')
    expect(apply(base(), { type: 'cancelled', message: null, ...identity() }).messages).toEqual([])
  })

  it('ignores events for a conversation that is not open', () => {
    const next = apply(base(), { type: 'chunk', text: 'x', ...identity({ sessionId: 'other' }) })
    expect(next.streams).toEqual({})
  })

  it('tracks two providers independently in Compare mode', () => {
    const next = apply(
      base(),
      { type: 'chunk', text: 'A', ...identity({ requestId: 'r1', provider: 'openai' }) },
      { type: 'chunk', text: 'B', ...identity({ requestId: 'r2', provider: 'gemini' }) },
      {
        type: 'error',
        error: { code: 'NETWORK', message: 'offline' },
        ...identity({ requestId: 'r1', provider: 'openai' })
      }
    )
    expect(next.streams['r1']?.status).toBe('error')
    expect(next.streams['r2']).toMatchObject({ status: 'streaming', text: 'B' })
  })
})

describe('buildTurns', () => {
  const user = (id: string, content: string): ChatMessage =>
    message({ id, role: 'user', content, provider: null, model: null, responseGroupId: null })
  const stream = (over: Partial<StreamState>): StreamState => ({
    requestId: 'r',
    sessionId: 's1',
    responseGroupId: 'g',
    provider: 'openai',
    model: 'm',
    text: '',
    status: 'streaming',
    ...over
  })

  it('alternates questions and answers', () => {
    const turns = buildTurns([user('u1', 'q'), message({ id: 'a1' })], {})
    expect(turns.map((t) => t.kind)).toEqual(['user', 'answers'])
  })

  it('puts both Compare answers in one block, OpenAI first', () => {
    const turns = buildTurns(
      [
        user('u1', 'q'),
        message({ id: 'g', provider: 'gemini', responseGroupId: 'grp' }),
        message({ id: 'o', provider: 'openai', responseGroupId: 'grp' })
      ],
      {}
    )
    const block = turns[1]
    expect(block?.kind === 'answers' && block.answers.map((a) => a.provider)).toEqual([
      'openai',
      'gemini'
    ])
  })

  it('merges live streams into the block of their group, including failed ones', () => {
    const turns = buildTurns(
      [user('u1', 'q'), message({ id: 'g', provider: 'gemini', responseGroupId: 'grp' })],
      {
        r: stream({
          responseGroupId: 'grp',
          provider: 'openai',
          status: 'error',
          error: { code: 'RATE_LIMIT', message: 'x' }
        })
      }
    )
    expect(turns).toHaveLength(2)
    const block = turns[1]
    expect(
      block?.kind === 'answers' && block.answers.map((a) => `${a.provider}:${a.status}`)
    ).toEqual(['openai:error', 'gemini:done'])
  })

  it('shows a streaming answer under the latest question before anything is saved', () => {
    const turns = buildTurns([user('u1', 'q')], {
      r: stream({ responseGroupId: 'new', text: 'par' })
    })
    expect(turns.map((t) => t.kind)).toEqual(['user', 'answers'])
  })

  it('marks unsaved answers', () => {
    const turns = buildTurns([user('u1', 'q'), message({ id: 'a1' })], {}, { a1: true })
    const block = turns[1]
    expect(block?.kind === 'answers' && block.answers[0]?.unsaved).toBe(true)
  })
})

describe('selection geometry', () => {
  it('builds a box from any drag direction', () => {
    expect(boxFromPoints({ x: 50, y: 40 }, { x: 10, y: 90 })).toEqual({
      x: 10,
      y: 40,
      width: 40,
      height: 50
    })
  })
  it('keeps points on screen', () => {
    expect(clampPoint({ x: -5, y: 2000 }, 1920, 1080)).toEqual({ x: 0, y: 1080 })
  })
  it('reports size in real screen pixels', () => {
    expect(physicalSize({ x: 0, y: 0, width: 300, height: 200 }, 1.5, 1.5)).toEqual({
      width: 450,
      height: 300
    })
  })
  it('treats tiny drags and accidental clicks as no selection', () => {
    expect(isSelectable({ x: 0, y: 0, width: 4, height: 4 }, 1, 1, 8)).toBe(false)
    expect(isSelectable({ x: 0, y: 0, width: 6, height: 40 }, 1.5, 1.5, 8)).toBe(true)
    expect(isSelectable(null, 1, 1, 8)).toBe(false)
  })
  it('places the action bar below, above, or inside, and always on screen', () => {
    const viewport = { width: 1000, height: 800 }
    const bar = { width: 200, height: 36 }
    expect(actionBarPosition({ x: 100, y: 100, width: 300, height: 200 }, viewport, bar).top).toBe(
      310
    )
    expect(actionBarPosition({ x: 100, y: 600, width: 300, height: 190 }, viewport, bar).top).toBe(
      554
    )
    const full = actionBarPosition({ x: 0, y: 0, width: 1000, height: 800 }, viewport, bar)
    expect(full.top).toBeLessThanOrEqual(800 - 36)
    expect(full.left).toBeGreaterThanOrEqual(8)
    expect(
      actionBarPosition({ x: 0, y: 100, width: 50, height: 50 }, viewport, bar).left
    ).toBeGreaterThanOrEqual(8)
  })
})

describe('small helpers', () => {
  it('routes by hash and defaults to the assistant', () => {
    expect(parseWindowKind('#/capture')).toBe('capture')
    expect(parseWindowKind('#/settings')).toBe('settings')
    expect(parseWindowKind('#/floating')).toBe('floating')
    expect(parseWindowKind('')).toBe('floating')
    expect(parseWindowKind('#/../etc/passwd')).toBe('floating')
  })
  it('formats sizes and times', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB')
    const now = 1_700_000_000_000
    expect(timeAgo(now - 10_000, now)).toBe('just now')
    expect(timeAgo(now - 5 * 60_000, now)).toBe('5 min ago')
    expect(timeAgo(now - 3 * 3_600_000, now)).toBe('3 h ago')
    expect(timeAgo(now - 26 * 3_600_000, now)).toBe('yesterday')
  })
})
