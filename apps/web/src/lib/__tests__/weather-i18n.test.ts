import { getComfortKeys, getWeatherCondition } from '@/lib/weather-i18n'

describe('天氣狀況依 CWA 天氣代碼歸類', () => {
  it('有代碼時依代碼歸類，不看描述文字', () => {
    expect(getWeatherCondition(1, '晴天')).toBe('clear')
    expect(getWeatherCondition(2, '晴時多雲')).toBe('partlyCloudy')
    expect(getWeatherCondition(7, '陰天')).toBe('overcast')
    expect(getWeatherCondition(11, '陰短暫陣雨')).toBe('showers')
    expect(getWeatherCondition(14, '陰有雨')).toBe('rain')
    expect(getWeatherCondition(18, '雷陣雨')).toBe('thunderstorm')
    expect(getWeatherCondition(27, '晨霧')).toBe('fog')
    expect(getWeatherCondition(23, '陰有雨或雪')).toBe('rainOrSnow')
    expect(getWeatherCondition(42, '下雪')).toBe('snow')
  })

  it('01–42 每個代碼都有歸類（40 是 CWA 未使用的代碼）', () => {
    for (let code = 1; code <= 42; code++) {
      if (code === 40) continue
      expect(getWeatherCondition(code, null)).not.toBeNull()
    }
  })

  it('沒有代碼時從描述文字推斷', () => {
    expect(getWeatherCondition(null, '陰短暫陣雨')).toBe('showers')
    expect(getWeatherCondition(null, '多雲時陰')).toBe('cloudy')
    expect(getWeatherCondition(null, '陰天')).toBe('overcast')
    expect(getWeatherCondition(null, '晴時多雲')).toBe('partlyCloudy')
    expect(getWeatherCondition(null, '晴天')).toBe('clear')
    expect(getWeatherCondition(null, '午後短暫雷陣雨')).toBe('thunderstorm')
    expect(getWeatherCondition(undefined, null)).toBeNull()
  })
})

describe('舒適度描述轉成翻譯 key', () => {
  it('單一等級', () => {
    expect(getComfortKeys('稍有寒意')).toEqual(['comfortCool'])
    expect(getComfortKeys('易中暑')).toEqual(['comfortHeatRisk'])
  })

  it('區間', () => {
    expect(getComfortKeys('舒適至悶熱')).toEqual(['comfortComfortable', 'comfortMuggy'])
  })

  it('無法辨識時回傳 null', () => {
    expect(getComfortKeys('有點冷')).toBeNull()
    expect(getComfortKeys('')).toBeNull()
    expect(getComfortKeys(null)).toBeNull()
  })
})
