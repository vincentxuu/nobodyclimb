'use client'

import { motion } from 'framer-motion'
import { BarChart, ChevronRight, Info, Loader2, MessageCircle, Users } from 'lucide-react'
import { useMessages, useTranslations } from 'next-intl'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { useBiographyQuestionText } from '@/lib/hooks/useBiographyQuestions'
import {
  calculatePromptProgress,
  convertToPromptQuestions,
  getUnfilledPromptQuestions,
  type PromptStoryQuestion,
  useQuestions,
} from '@/lib/hooks/useQuestions'
import { cn } from '@/lib/utils'

/**
 * 推題策略類型
 */
type PromptStrategy =
  | 'random'
  | 'category_rotate'
  | 'easy_first'
  | 'popular'
  | 'completion_priority'

/**
 * 推題選擇策略
 */
function selectNextPrompt(
  unfilledQuestions: PromptStoryQuestion[],
  strategy: PromptStrategy = 'random',
  lastPromptedField?: string
): PromptStoryQuestion | null {
  if (unfilledQuestions.length === 0) return null

  // 過濾掉最近推過的題目
  const available = lastPromptedField
    ? unfilledQuestions.filter((q) => q.field !== lastPromptedField)
    : unfilledQuestions

  const questions = available.length > 0 ? available : unfilledQuestions

  switch (strategy) {
    case 'random':
      return questions[Math.floor(Math.random() * questions.length)]

    case 'category_rotate': {
      // 按分類優先順序選擇（使用動態分類）
      const categorySet = new Set(questions.map((q) => q.category))
      for (const cat of categorySet) {
        const catQuestions = questions.filter((q) => q.category === cat)
        if (catQuestions.length > 0) {
          return catQuestions[Math.floor(Math.random() * catQuestions.length)]
        }
      }
      // 備用：隨機選擇
      return questions[Math.floor(Math.random() * questions.length)]
    }

    case 'easy_first': {
      // 先推簡單有趣的題目（基於 difficulty 或標題關鍵字）
      const easyQuestions = questions.filter(
        (q) => q.title.includes('搞笑') || q.title.includes('推薦') || q.title.includes('旅行')
      )
      if (easyQuestions.length > 0) {
        return easyQuestions[Math.floor(Math.random() * easyQuestions.length)]
      }
      return questions[Math.floor(Math.random() * questions.length)]
    }

    case 'completion_priority': {
      // 優先完成某個分類
      const categoryProgress: Record<string, number> = {}
      questions.forEach((q) => {
        categoryProgress[q.category] = (categoryProgress[q.category] || 0) + 1
      })

      // 找出最接近完成的分類
      let minRemaining = Infinity
      let targetCategory = ''
      for (const [cat, remaining] of Object.entries(categoryProgress)) {
        if (remaining > 0 && remaining < minRemaining) {
          minRemaining = remaining
          targetCategory = cat
        }
      }

      const targetQuestions = questions.filter((q) => q.category === targetCategory)
      if (targetQuestions.length > 0) {
        return targetQuestions[Math.floor(Math.random() * targetQuestions.length)]
      }
      // 備用：隨機選擇
      return questions[Math.floor(Math.random() * questions.length)]
    }

    default:
      return questions[Math.floor(Math.random() * questions.length)]
  }
}

interface StoryPromptModalProps {
  biography: Record<string, unknown>
  userName?: string
  isOpen: boolean
  onClose: () => void
  onSave: (_storyField: string, _storyValue: string) => Promise<void>
  onSkip?: (_skippedField: string) => void
  strategy?: PromptStrategy
  lastPromptedField?: string
  /** 從後端 API 獲取的推薦題目欄位名稱，優先使用此欄位以確保頻率控制生效 */
  initialField?: string | null
}

/**
 * 故事推薦彈窗
 * 用於引導用戶漸進式填寫人物誌故事
 */
export function StoryPromptModal({
  biography,
  userName,
  isOpen,
  onClose,
  onSave,
  onSkip,
  strategy = 'random',
  lastPromptedField,
  initialField,
}: StoryPromptModalProps) {
  const t = useTranslations('BiographyEditor')
  const { getStoryTitle, getCategoryName } = useBiographyQuestionText()
  // 範例答案以題目 id 為 key，直接讀訊息物件（題目 id 來自 API，未必每題都有範例）
  const promptExamples = (
    (useMessages() as Record<string, unknown>).BiographyEditor as
      | { promptExamples?: Record<string, string> }
      | undefined
  )?.promptExamples
  const titleRef = useRef<HTMLHeadingElement>(null)
  const [currentQuestion, setCurrentQuestion] = useState<PromptStoryQuestion | null>(null)
  const [value, setValue] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showExamples, setShowExamples] = useState(false)

  // 從 API 取得問題
  const { data: questionsData, isLoading: isLoadingQuestions } = useQuestions()

  // 轉換問題格式
  const allQuestions = useMemo(() => {
    if (!questionsData) return []
    return convertToPromptQuestions(questionsData)
  }, [questionsData])

  // 建立分類名稱對照表
  const categoryNames = useMemo(() => {
    if (!questionsData) return {}
    const names: Record<string, string> = {}
    questionsData.categories.forEach((cat) => {
      names[cat.id] = getCategoryName(cat.id, cat.name)
    })
    return names
  }, [questionsData])

  // 計算進度
  const storyProgress = useMemo(
    () => calculatePromptProgress(allQuestions, biography),
    [allQuestions, biography]
  )

  // 取得未填寫的問題並選擇一個推薦
  useEffect(() => {
    if (isOpen && allQuestions.length > 0) {
      const unfilled = getUnfilledPromptQuestions(allQuestions, biography)
      let nextQuestion: PromptStoryQuestion | null = null

      // 優先使用後端 API 推薦的題目（確保頻率控制生效）
      // 從未填寫的問題中查找，避免顯示已填寫的題目
      if (initialField) {
        nextQuestion = unfilled.find((q) => q.field === initialField) || null
      }

      // 如果後端沒有推薦或找不到對應題目，使用本地策略選擇
      if (!nextQuestion) {
        nextQuestion = selectNextPrompt(unfilled, strategy, lastPromptedField)
      }

      setCurrentQuestion(nextQuestion)
      setValue('')
      setError(null)
    }
  }, [isOpen, allQuestions, biography, strategy, lastPromptedField, initialField])

  // 取得分類資訊
  const categoryInfo = useMemo(() => {
    if (!currentQuestion) return null
    return {
      name: categoryNames[currentQuestion.category] || currentQuestion.category,
      color: 'text-brand-dark',
    }
  }, [currentQuestion, categoryNames])

  // 計算當前分類進度
  const categoryProgress = useMemo(() => {
    if (!currentQuestion || !categoryInfo) return null
    const catProgress = storyProgress.byCategory[currentQuestion.category]
    if (!catProgress) return null
    const total = allQuestions.filter((q) => q.category === currentQuestion.category).length
    const filled = catProgress.completed
    return { filled, total }
  }, [currentQuestion, categoryInfo, storyProgress, allQuestions])

  // 儲存
  const handleSave = useCallback(async () => {
    if (!currentQuestion || !value.trim()) return

    setIsSaving(true)
    setError(null)
    try {
      await onSave(currentQuestion.field, value.trim())
      onClose()
    } catch (err) {
      console.error('Failed to save:', err)
      setError(t('storyPromptSaveError'))
    } finally {
      setIsSaving(false)
    }
  }, [currentQuestion, value, onSave, onClose])

  // 跳過
  const handleSkip = useCallback(() => {
    if (currentQuestion) {
      onSkip?.(currentQuestion.field)
    }
    onClose()
  }, [currentQuestion, onSkip, onClose])

  // 換一題
  const handleChangeQuestion = useCallback(() => {
    const unfilled = getUnfilledPromptQuestions(allQuestions, biography)
    const nextQuestion = selectNextPrompt(unfilled, 'random', currentQuestion?.field)
    setCurrentQuestion(nextQuestion)
    setValue('')
  }, [allQuestions, biography, currentQuestion])

  // 載入中或沒有問題
  if (isLoadingQuestions || !currentQuestion) return null

  const Icon = MessageCircle

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) handleSkip()
      }}
    >
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] flex-col gap-0 overflow-y-auto rounded-lg bg-white p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          titleRef.current?.focus()
        }}
      >
        <div className="shrink-0 border-b border-gray-100 py-4 pl-4 pr-12 sm:pl-6">
          <DialogTitle
            ref={titleRef}
            tabIndex={-1}
            className="break-words text-lg text-gray-900 outline-none"
          >
            {t('storyPromptWelcome', { name: userName ?? t('defaultUserName') })}
          </DialogTitle>
          <DialogDescription className="text-sm text-gray-500">
            {t('storyPromptSubtitle')}
          </DialogDescription>
        </div>

        {/* 內容 */}
        <div className="min-h-24 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6">
          {/* 問題卡片 */}
          <div className="mb-4 rounded-lg border border-gray-100 bg-gray-50 p-3">
            <div className="mb-2 flex items-start gap-2">
              <div
                className={cn(
                  'flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
                  'bg-white shadow-xs'
                )}
              >
                <Icon className={cn('h-4 w-4', categoryInfo?.color || 'text-gray-500')} />
              </div>
              <div className="flex-1">
                <h3 className="text-sm font-medium text-gray-900">
                  {getStoryTitle(currentQuestion.field, currentQuestion.title)}
                </h3>
                <p className="mt-0.5 text-xs text-gray-500">{currentQuestion.subtitle}</p>
              </div>
            </div>

            {/* 輸入區 */}
            <Textarea
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={currentQuestion.placeholder || t('storyPromptPlaceholder')}
              className="min-h-[100px] resize-none border-gray-200 bg-white text-sm"
              aria-label={getStoryTitle(currentQuestion.field, currentQuestion.title)}
            />

            {/* 字數 */}
            <div className="mt-2 text-right text-xs text-gray-400">
              {value.length} {t('advancedStoryCharCount')}
            </div>

            {/* 錯誤提示 */}
            {error && (
              <div className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">
                {error}
              </div>
            )}
          </div>

          {/* 進度資訊 */}
          <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
            {categoryInfo && categoryProgress && (
              <div className="flex items-center gap-1">
                <Info className="h-3.5 w-3.5" />
                <span>
                  {t('storyPromptCategoryProgress', {
                    category: categoryInfo.name,
                    current: categoryProgress.filled + 1,
                    total: categoryProgress.total,
                  })}
                </span>
              </div>
            )}
            <div className="flex items-center gap-1">
              <BarChart className="h-3.5 w-3.5" />
              <span>
                {t('storyPromptOverallProgress', {
                  completed: storyProgress.completed,
                  total: storyProgress.total,
                  percentage: storyProgress.percentage,
                })}
              </span>
            </div>
          </div>

          {/* 其他人分享（可選） */}
          <button
            className="mb-4 flex w-full items-center justify-between rounded-lg bg-gray-50 px-4 py-3 text-left text-sm text-gray-600 transition-colors hover:bg-gray-100"
            onClick={() => setShowExamples(!showExamples)}
          >
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4" />
              <span>{t('storyPromptShowExamples')}</span>
            </div>
            <ChevronRight
              className={cn('h-4 w-4 transition-transform', showExamples && 'rotate-90')}
            />
          </button>

          {showExamples && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="mb-4 rounded-lg bg-gray-50 p-4"
            >
              <p className="text-sm italic text-gray-500">
                「{promptExamples?.[currentQuestion.field] ?? t('promptExampleDefault')}」
              </p>
              <p className="mt-2 text-right text-xs text-gray-400">
                — {t('storyPromptExampleAuthor')}
              </p>
            </motion.div>
          )}
        </div>

        {/* 底部按鈕 */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-t border-gray-100 bg-gray-50 px-2 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-1">
            <Button variant="ghost" size="sm" onClick={handleSkip}>
              {t('storyPromptSkip')}
            </Button>
            <Button variant="ghost" size="sm" onClick={handleChangeQuestion}>
              {t('storyPromptShuffle')}
            </Button>
          </div>
          <Button className="ml-auto" onClick={handleSave} disabled={!value.trim() || isSaving}>
            {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t('storyPromptSave')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * 簡化版推題提示
 * 用於在頁面角落顯示小提示
 */
interface StoryPromptBadgeProps {
  biography: Record<string, unknown>
  onClick: () => void
  className?: string
}

export function StoryPromptBadge({ biography, onClick, className }: StoryPromptBadgeProps) {
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const t = useTranslations('BiographyEditor')
  const { data: questionsData } = useQuestions()

  const unfilledCount = useMemo(() => {
    if (!questionsData) return 0
    const allQuestions = convertToPromptQuestions(questionsData)
    const unfilled = getUnfilledPromptQuestions(allQuestions, biography)
    return unfilled.length
  }, [questionsData, biography])

  if (unfilledCount === 0) return null

  return (
    <motion.button
      className={cn(
        'flex items-center gap-2 rounded-full bg-white px-4 py-2 shadow-lg transition-shadow hover:shadow-xl',
        className
      )}
      onClick={onClick}
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ scale: 1.02 }}
      whileTap={{ scale: 0.98 }}
    >
      <MessageCircle className="h-5 w-5 text-blue-500" />
      <span className="text-sm font-medium text-gray-700">{t('storyPromptBadgeText')}</span>
      <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-600">
        {t('storyPromptBadgeCount', { count: unfilledCount })}
      </span>
    </motion.button>
  )
}

export default StoryPromptModal
