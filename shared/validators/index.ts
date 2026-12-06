import { z } from 'zod'
import { isValidAccelerator } from '../accelerator'
import { LIMITS } from '../constants'

export const providerSchema = z.enum(['openai', 'gemini'])
export const providerModeSchema = z.enum(['openai', 'gemini', 'compare'])
export const themeSchema = z.enum(['dark', 'light', 'system'])

const modelIdSchema = z
  .string()
  .trim()
  .min(1, 'Enter a model ID')
  .max(120)
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/,
    'Model IDs may only contain letters, numbers and . _ : / -'
  )

const acceleratorSchema = z
  .string()
  .refine(isValidAccelerator, 'Use at least one modifier key and one other key')

/** Shape of the persisted settings file. Unknown fields are dropped, missing ones get defaults. */
export const settingsSchema = z.object({
  theme: themeSchema,
  defaultMode: providerModeSchema,
  openaiModel: modelIdSchema,
  geminiModel: modelIdSchema,
  captureShortcut: acceleratorSchema,
  toggleShortcut: acceleratorSchema,
  launchAtLogin: z.boolean(),
  saveScreenshotHistory: z.boolean(),
  syncScreenshotsToCloud: z.boolean(),
  retentionDays: z.number().int().min(0).max(3650)
})

export const settingsPatchSchema = settingsSchema.partial().strict()

export const idSchema = z.uuid()

export const sendRequestSchema = z.object({
  sessionId: idSchema,
  prompt: z.string().trim().min(1, 'Type a question first').max(LIMITS.promptMaxChars),
  attachmentId: idSchema.optional(),
  mode: providerModeSchema
})

export const cancelRequestSchema = z
  .object({ requestId: idSchema.optional(), sessionId: idSchema.optional() })
  .refine((v) => v.requestId || v.sessionId, 'requestId or sessionId is required')

export const selectionSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite(),
  height: z.number().finite(),
  overlayWidth: z.number().finite().positive().max(32_000),
  overlayHeight: z.number().finite().positive().max(32_000)
})

export const captureStartSchema = z.object({ sessionId: idSchema.optional() }).optional()

export const saveKeySchema = z.object({
  provider: providerSchema,
  apiKey: z
    .string()
    .trim()
    .min(8, 'That key looks too short')
    .max(400)
    .regex(/^[\x21-\x7e]+$/, 'API keys cannot contain spaces or special characters')
})

export const imageRequestSchema = z.object({
  attachmentId: idSchema,
  variant: z.enum(['preview', 'full'])
})

export const providerOnlySchema = z.object({ provider: providerSchema })

export const testKeySchema = z.object({ provider: providerSchema, model: modelIdSchema.optional() })

export const signInSchema = z.object({
  email: z.email('Enter a valid email address').max(254),
  password: z.string().min(1, 'Enter your password').max(128)
})

export const signUpSchema = z.object({
  email: z.email('Enter a valid email address').max(254),
  password: z.string().min(8, 'Use at least 8 characters').max(128)
})

export const idOnlySchema = z.object({ id: idSchema })

export const emptySchema = z.undefined()
