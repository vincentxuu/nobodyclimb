import { z } from 'zod'

export const CONSENT_SCOPES = ['health', 'pt', 'location', 'reflection'] as const
export const consentScopeSchema = z.enum(CONSENT_SCOPES)
export type ConsentScope = z.infer<typeof consentScopeSchema>
export const PT_RESOURCES = ['injury_summary', 'pain_log', 'rehab_log', 'ascent'] as const
export type PtResource = (typeof PT_RESOURCES)[number]
export const consentChangeSchema = z
  .object({
    granted: z.boolean(),
    pt_resources: z
      .array(z.enum(PT_RESOURCES))
      .max(PT_RESOURCES.length)
      .refine((values) => new Set(values).size === values.length)
      .optional(),
    revision: z.number().int().nonnegative().safe(),
  })
  .strict()
export type ConsentChange = z.infer<typeof consentChangeSchema>
export type ConsentRecord = ConsentChange & {
  scope: ConsentScope
  updated_at: string | null
}

export type ConsentShare = {
  id: string
  scope: ConsentScope
  expires_at: string
  recipient_id: string
  resource_type: 'injury_summary' | 'pain_log' | 'rehab_log' | 'ascent' | 'trip' | 'reflection'
}
export type ConsentCenter = { consents: ConsentRecord[]; shares: ConsentShare[] }
