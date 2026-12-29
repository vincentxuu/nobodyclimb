// PRD §10。未推出的模組先連到對應的既有內容，說明文字描述目前可用的功能。
export const ASSISTANT_SCENARIOS = [
  {
    id: 'climbing',
    label: '我的攀岩',
    description: '查看與新增攀登紀錄',
    href: '/profile/ascents',
  },
  { id: 'crags', label: '岩場與路線', description: '找岩場、查路線', href: '/crag' },
  {
    id: 'trips',
    label: '出攀規劃',
    description: '閱讀攀岩旅遊經驗',
    href: '/blog?category=travel',
  },
  {
    id: 'training',
    label: '訓練與恢復',
    description: '瀏覽訓練計畫文章',
    href: '/blog?category=training',
  },
  { id: 'gear', label: '裝備', description: '看岩友的裝備分享', href: '/blog?category=gear' },
  {
    id: 'learning',
    label: '學習',
    description: '從新手入門文章開始',
    href: '/blog?category=beginner',
  },
  {
    id: 'community',
    label: '社群與活動',
    description: '瀏覽攀岩活動介紹',
    href: '/blog?category=events',
  },
] as const

// M4 分流未上線前，清楚標示這是文章入口。
export const ASSISTANT_INJURY_SHORTCUT = {
  label: '受傷了',
  description: '閱讀傷害防護文章',
  href: '/blog?category=injury',
} as const
