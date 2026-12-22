// 主任务栏和副屏任务栏共用时钟节奏与信号强度规则。时钟的读取、绘制和定时器可独立测试。
(function (global) {
  // HH:mm, or HH:mm:ss while Windows' "Show seconds in system clock" is on
  // (taskbar.rs show_seconds_in_system_clock, sent with the look as seconds;
  // island.js / bar.js draw it).
  function clockTime(date, lang, seconds) {
    const locale = lang === 'zh' ? 'zh-CN' : undefined
    const options = seconds
      ? { hour: '2-digit', minute: '2-digit', second: '2-digit' }
      : { hour: '2-digit', minute: '2-digit' }
    return date.toLocaleTimeString(locale, options)
  }

  // 主屏和副屏各自只有一个对齐整秒或整分的定时器。读取函数返回空值时暂停。
  function clockTicker(read, paint, { now = () => Date.now(), set = setTimeout, clear = clearTimeout } = {}) {
    let timer = null
    let due, lastTick, minute, lastLang, lastSide, lastSeconds, date
    function tick() {
      const state = read()
      if (!state) {
        if (timer !== null) clear(timer)
        timer = null
        lastTick = minute = undefined
        return
      }
      const { lang, seconds, side } = state
      const at = now()
      const step = seconds ? 1000 : 60000
      const current = at - (at % step)
      const next = current + step
      if (timer !== null && due !== next) {
        clear(timer)
        timer = null
      }
      if (timer === null) {
        due = next
        timer = set(() => { timer = null; tick() }, next - at)
      }
      if (lastTick === current && lastLang === lang && lastSide === side && lastSeconds === seconds) return
      const d = new Date(at)
      const nextMinute = Math.floor(at / 60000)
      const tip = minute !== nextMinute || lastLang !== lang
      if (tip || side !== lastSide) {
        date = d.toLocaleDateString(lang === 'zh' ? 'zh-CN' : undefined,
          side ? { month: 'numeric', day: 'numeric' } : { year: 'numeric', month: 'numeric', day: 'numeric' })
      }
      lastTick = current
      minute = nextMinute
      lastLang = lang
      lastSide = side
      lastSeconds = seconds
      paint(clockTime(d, lang, seconds), date, tip)
    }
    return tick
  }

  // Windows' Wi-Fi bars: 0 to 5, or null when the strength is unknown (the
  // host keeps null for "not Wi-Fi / not connected / not readable", so the
  // page never draws a full signal it was not told about).
  function signalBars(value) {
    return Number.isInteger(value) && value >= 0 && value <= 5 ? value : null
  }

  global.FishIndicators = { clockTime, clockTicker, signalBars }
})(globalThis)