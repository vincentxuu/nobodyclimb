import { z } from 'zod'

// 僅由本人填寫，不收集生日，也不從聊天內容猜測年齡。
export const ageBandSchema = z.enum(['unknown', 'under_18', 'adult'])
export type AgeBand = z.infer<typeof ageBandSchema>
export const climberPrivacyChangeSchema = z
  .object({
    age_band: ageBandSchema,
    ascent_visibility: z.enum(['default', 'private', 'public']),
    revision: z.number().int().nonnegative().safe(),
  })
  .strict()
  .refine((value) => value.ascent_visibility !== 'public' || value.age_band === 'adult', {
    path: ['ascent_visibility'],
    message: '只有成年帳號能設定預設公開',
  })
export type ClimberPrivacyChange = z.infer<typeof climberPrivacyChangeSchema>
export type ClimberPrivacy = ClimberPrivacyChange & { default_is_public: boolean }
