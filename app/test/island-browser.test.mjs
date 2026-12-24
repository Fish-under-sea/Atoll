import test from 'node:test'
import assert from 'node:assert/strict'
import { browserAvailable, eventually, withPreview } from '../../tools/preview/chromium.mjs'

const skip = await browserAvailable() ? false : '设置 ATOLL_TEST_BROWSER 指向已安装的 Chromium'
const options = { timeout: 60000, skip }

test('玻璃问答与审批共用岛的配色和控件透明度，原生与外部请求都能读完并选择', options, async () => {
  await withPreview(async ({ evaluate }) => {
    await evaluate(`(() => {
      const panel = document.getElementById('panel')
      window.item = selector => panel.querySelector(selector)
      window.showAsk = (ask, mode = 'glass') => {
        Fake.set({ home: 'island', lang: 'zh', reducedMotion: true, asks: [ask],
          config: { dockLook: { mode, glass: DockAppearance.defaults.glass } } })
        Fake.push()
      }
      window.sampleAsk = (selector, opacity) => {
        DockAppearance.apply(DockAppearance.resolve({ mode: 'glass', textColor: '#dbe9fa', mutedColor: '#cdbabc',
          accent: '#887def', accentMode: 'custom', glass: { ...DockAppearance.defaults.glass, preset: 'custom', ...opacity } }))
        const style = getComputedStyle(item(selector))
        return { background: style.backgroundColor, color: style.color }
      }
      window.question = { kind: 'question', canAnswer: true, questions: [{
        kind: 'choice', question: '要测试哪些组件？', multiSelect: true, allowCustom: true,
        options: Array.from({ length: 12 }, (_, i) => ({ label: '组件' + i, description: '测试范围' })),
      }] }
    })()`)
    const checkMaterial = async (selector, key = 'controlOp') => {
      const sample = op => evaluate(`sampleAsk('${selector}', { ${key}: ${op} })`)
      const low = await sample(18), high = await sample(72)
      assert.notEqual(low.background, high.background, selector + ' 应跟随玻璃透明度 ' + key)
      assert.equal(high.color, 'rgb(219, 233, 250)', selector + ' 应使用自定义正文色')
    }
    for (const source of ["id: 61, from: 'claude'", "id: 62, app: 'Prismux · Codex'"]) {
      await evaluate(`showAsk({ ...question, ${source} })`)
      await eventually(() => evaluate("item('.option')?.disabled === false"))
      await checkMaterial('.option')
      await checkMaterial('.input')
      assert.equal(await evaluate("getComputedStyle(item('.desc')).color"), 'rgb(205, 186, 188)')
      assert.equal(await evaluate(`(() => {
        const panel = document.getElementById('panel'), edge = document.getElementById('island').getBoundingClientRect()
        const text = item('.text').getBoundingClientRect(), style = getComputedStyle(panel)
        return style.boxShadow === 'none' && style.backgroundImage === 'none' && !parseFloat(style.borderWidth) &&
          text.left > edge.left && text.right < edge.right && panel.scrollWidth === panel.clientWidth &&
          [...panel.querySelectorAll('*')].some(el => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY === 'auto')
      })()`), true, '岛内不重复绘制外框，正文保留内边距，长选项列表应能纵向滚动')
      assert.equal(await evaluate("item('[data-action=confirm]').disabled"), true)
      assert.equal(await evaluate(`(() => {
        const option = item('.option')
        option.click()
        const normal = getComputedStyle(item('.option:not(.picked)')), picked = getComputedStyle(option)
        return option.ariaPressed === 'true' && !item('[data-action=confirm]').disabled &&
          (picked.backgroundColor !== normal.backgroundColor || picked.borderColor !== normal.borderColor)
      })()`), true, '多选后应能辨别选中项并提交')
    }
    await evaluate("showAsk({ id: 63, kind: 'app', app: 'Prismux', title: '运行测试', text: 'cargo test', actions: ['allow', 'deny', 'allow_session'] })")
    await eventually(() => evaluate("item('[data-action=allow_session]')?.disabled === false"))
    await checkMaterial('[data-action=allow_session]')
    await evaluate("showAsk({ id: 64, kind: 'permission', from: 'codex', tool: 'Bash', summary: 'cargo test' })")
    await eventually(() => evaluate("item('[data-action=allow]')?.disabled === false"))
    await checkMaterial('.code', 'cardOp')
    assert.notEqual(await evaluate("getComputedStyle(item('.primary')).backgroundColor"), await evaluate("getComputedStyle(item('.danger')).backgroundColor"))
    const solid = mode => evaluate(`(() => {
      showAsk({ ...question, id: 65, from: 'codex', project: 'Atoll' }, '${mode}')
      return ['.option', '.input'].map(selector => {
        const style = getComputedStyle(item(selector))
        return [style.color, style.backgroundColor]
      })
    })()`)
    const dark = await solid('dark'), light = await solid('light')
    assert.equal(await evaluate("item('.head').textContent.match(/Codex/g)?.length"), 1)
    assert.equal(await evaluate("item('.head .chip').textContent"), 'Atoll')
    await eventually(() => evaluate("getComputedStyle(document.getElementById('island')).backgroundColor === 'rgb(245, 245, 247)'"), 2500)
    for (const [i, [color, background]] of dark.entries()) {
      assert.notEqual(color, light[i][0], '切换深浅色后应恢复实色控件文字')
      assert.notEqual(background, light[i][1], '切换深浅色后应恢复实色控件背景')
    }
  })
})

test('#110 外部问答区分选择、自填、拒绝和交回，超长题目仍可滚动', options, async () => {
  await withPreview(async ({ evaluate }) => {
    await evaluate(`(() => {
      const ask = {
        id: 41, kind: 'question', app: 'Prismux · Codex', canAnswer: true, session: '',
        questions: [
          { kind: 'choice', id: 'a', header: '发布通道', question: '发到哪里？', multiSelect: false, allowCustom: false, options: [{ label: '正式版' }, { label: '测试版' }] },
          { kind: 'choice', id: 'b', header: '组件', question: '选择组件', multiSelect: true, allowCustom: true,
            options: Array.from({ length: 12 }, (_, i) => ({ label: '组件' + i, description: 'D'.repeat(500) })) },
          { kind: 'text', id: 'c', header: '备注', question: '需要补充什么？', allowCustom: true },
        ],
      }
      window.showQuestion = id => { Fake.set({ home: 'island', lang: 'zh', reducedMotion: true, asks: [{ ...ask, id }] }); Fake.push() }
      window.action = key => document.querySelector('#panel [data-action="' + key + '"]')
      window.typeAnswer = value => {
        const input = document.querySelector('#panel input')
        input.value = value
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }
      showQuestion(41)
    })()`)
    const armed = () => eventually(() => evaluate("action('dismiss')?.disabled === false"))
    await armed()
    assert.equal(await evaluate("document.querySelector('#panel .chip')?.textContent"), '外部程序')
    assert.equal(await evaluate("action('dismiss').textContent"), '交回 Prismux · Codex')
    assert.equal(await evaluate("!!document.querySelector('#panel input')"), false)
    await evaluate("Fake.emit('island:hotkey', { which: 'allow' }); action('option').click()")
    await armed()
    assert.equal(await evaluate("Fake.called('pet_answer').length"), 0)
    assert.equal(await evaluate(`(() => {
      const panel = document.querySelector('#panel')
      return panel.scrollWidth === panel.clientWidth && panel.offsetHeight < innerHeight &&
        [...panel.querySelectorAll('*')].some(el => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY === 'auto')
    })()`), true)
    await evaluate(`(() => {
      const options = document.querySelectorAll('#panel [data-action=option]')
      options[0].click()
      options[1].click()
      options[0].click()
      options[2].click()
    })()`)
    await evaluate("typeAnswer('额外组件'); action('confirm').click()")
    await armed()
    await evaluate(`typeAnswer('今天发布')
      document.querySelector('#panel input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }))`)
    assert.equal(await evaluate("Fake.called('pet_answer').length"), 0, '输入法确认候选词不能直接提交')
    await evaluate("action('confirm').click()")
    assert.deepEqual(await evaluate("Fake.called('pet_answer').at(-1).args"), {
      id: 41, choice: { action: 'answer', answers: [['正式版'], { selected: ['组件1', '组件2'], text: '额外组件' }, { text: '今天发布' }] },
    })
    await evaluate('showQuestion(42)')
    await armed()
    await evaluate("action('deny').click()")
    assert.deepEqual(await evaluate("Fake.called('pet_answer').at(-1).args"), { id: 42, choice: { action: 'deny' } })
    await evaluate('showQuestion(43)')
    await armed()
    await evaluate("action('dismiss').click()")
    assert.deepEqual(await evaluate("Fake.called('pet_dismiss').at(-1).args"), { id: 43 })
    assert.equal(await evaluate("Fake.called('pet_answer').length"), 2)
  })
})

test('#110 外部审批显示完整来源和长命令，仅按请求提供额外授权', options, async () => {
  await withPreview(async ({ evaluate }) => {
    await evaluate(`(() => {
      window.showApproval = (id, extra) => {
        Fake.set({ home: 'island', lang: 'zh', reducedMotion: true, asks: [{
          id, kind: 'app', app: 'Prismux', fullCaller: 'Prismux-' + 'x'.repeat(190), title: '运行脚本',
          text: 'x'.repeat(2000), ...extra,
        }] })
        Fake.push()
      }
      window.action = key => document.querySelector('#panel [data-action="' + key + '"]')
      showApproval(51)
    })()`)
    const armed = () => eventually(() => evaluate("action('allow')?.disabled === false"))
    await armed()
    assert.equal(await evaluate("!!(action('allow_session') || action('allow_prefix'))"), false)
    assert.equal(await evaluate(`(() => {
      const panel = document.querySelector('#panel'), code = panel.querySelector('.app-ask')
      return panel.textContent.includes('Prismux-' + 'x'.repeat(190)) && panel.scrollWidth === panel.clientWidth &&
        code.textContent.endsWith('x'.repeat(2000)) && code.scrollHeight > code.clientHeight && getComputedStyle(code).overflowY === 'auto'
    })()`), true)
    const extra = { actions: ['allow', 'deny', 'allow_session', 'allow_prefix'], prefixLabel: 'cargo test', truncated: true, riskLabel: '需联网' }
    await evaluate(`showApproval(52, ${JSON.stringify(extra)})`)
    await armed()
    assert.match(await evaluate("document.querySelector('#panel').textContent"), /截断/)
    assert.match(await evaluate("document.querySelector('#panel .app-risk').textContent"), /外部程序.*需联网/)
    assert.match(await evaluate("action('allow_prefix').textContent"), /cargo test/)
    assert.match(await evaluate("action('allow_session').textContent"), /本次会话/)
    await evaluate("action('allow_prefix').click()")
    assert.deepEqual(await evaluate("Fake.called('pet_answer').at(-1).args"), { id: 52, choice: { action: 'allow_prefix' } })
    await evaluate(`showApproval(53, ${JSON.stringify(extra)})`)
    await armed()
    await evaluate("Fake.emit('island:hotkey', { which: 'allow' })")
    assert.deepEqual(await evaluate("Fake.called('pet_answer').at(-1).args"), { id: 53, choice: { action: 'allow' } })
    await evaluate("showApproval(54, { actions: ['allow', 'deny', 'allow_session'] })")
    await armed()
    assert.equal(await evaluate("!!action('allow_prefix')"), false)
    await evaluate("action('allow_session').click()")
    assert.deepEqual(await evaluate("Fake.called('pet_answer').at(-1).args"), { id: 54, choice: { action: 'allow_session' } })
  })
})

test('#103 胶囊上报与实际 OLED 位移同步，定时换步、换屏和关闭都不残留', options, async () => {
  await withPreview(async ({ evaluate, resize }) => {
    await evaluate(`(() => {
      Fake.set({ home: 'island', reducedMotion: true, config: { oledShift: false } })
      Fake.push()
      const timer = window.setTimeout
      window.setTimeout = (fn, ms, ...args) => {
        if (ms === 150050) { window.nextOledStep = fn; return 0 }
        return timer(fn, ms, ...args)
      }
      window.capsule = () => {
        const r = document.querySelector('#island').getBoundingClientRect()
        const reports = Fake.called('island_stow')
        return { x: (r.x + r.width / 2 - innerWidth / 2) * devicePixelRatio,
          y: (r.y - 8) * devicePixelRatio, height: r.height, count: reports.length,
          offset: reports.at(-1).args.oled }
      }
    })()`)
    await eventually(() => evaluate('capsule().height === 36'))
    const initial = await evaluate('capsule()')
    await evaluate(`Date.now = () => 24 * 150000
      Fake.set({ config: { oledShift: true } })
      Fake.emit('pet:update', Fake.payload())`)
    const first = await evaluate('capsule()')
    assert.equal(first.x, 2)
    assert.equal(first.y, 2)
    assert.deepEqual(first.offset, [2, 2], '物理像素必须随胶囊尺寸送到宿主')
    assert.equal(first.count, initial.count + 1)
    await evaluate("Fake.emit('island:watch-dock', { on: true }); Fake.emit('island:under', { on: true })")
    const frame = await eventually(() => evaluate("Fake.called('island_capsule_rect')[0]?.args.rect"))
    const actual = await evaluate("document.getElementById('island').getBoundingClientRect().toJSON()")
    assert.equal(frame.x, actual.x, '动画帧包含横向位移')
    assert.equal(frame.y, actual.y, '动画帧包含纵向位移')
    await evaluate("Fake.emit('island:under', { on: false }); Fake.emit('island:watch-dock', { on: false })")
    await eventually(() => evaluate("Fake.called('island_capsule_rect').at(-1)?.args.rect === null"))
    const restored = await evaluate('capsule()')
    await evaluate("Fake.emit('pet:update', Fake.payload())")
    assert.equal((await evaluate('capsule()')).count, restored.count, '同一步不重复发')
    await evaluate('Date.now = () => 48 * 150000; nextOledStep()')
    const second = await evaluate('capsule()')
    assert.equal(second.x, -2)
    assert.equal(second.y, -2)
    assert.deepEqual(second.offset, [-2, -2])
    assert.equal(second.count, restored.count + 1)
    await resize(1.5, 1280)
    await eventually(() => evaluate('devicePixelRatio === 1.5 && Math.abs(capsule().x + 2) < 0.05'))
    const scaled = await evaluate('capsule()')
    assert.ok(Math.abs(scaled.y + 2) < 0.05)
    assert.deepEqual(scaled.offset, [-2, -2])
    await evaluate("Fake.set({ config: { oledShift: false } }); Fake.emit('pet:update', Fake.payload())")
    const off = await evaluate('capsule()')
    assert.deepEqual(off.offset, [0, 0])
    assert.equal(off.x, 0)
    assert.equal(off.y, 0)
  })
})

test('会话变化不重写外观，切换明暗和清空自定义颜色不残留样式', options, async () => {
  await withPreview(async ({ evaluate }) => {
    await evaluate(`Fake.set({ home: 'island', reducedMotion: true, sessions: [Fixtures.session('working')], config: {
      dockLook: { mode: 'glass', accentMode: 'custom', accent: '#AABBCC', textColor: '#bfaaaa',
        mutedColor: '#123456', glass: { surfaceOp: 8, surfaceBlur: 11 } } } })
      Fake.push()`)
    await eventually(() => evaluate("document.body.classList.contains('dock-clear')"))
    const result = await evaluate(`(() => {
      const root = document.documentElement
      const layer = document.getElementById('island-settings')
      const data = Fake.payload()
      const style = () => [root.dataset.dockMode, document.body.dataset.dockClear, root.style.getPropertyValue('--dock-accent'),
        layer.style.getPropertyValue('--g4'), root.style.getPropertyValue('--dock-fg'), root.style.getPropertyValue('--dock-glass-card-blur')]
      const before = style()
      const observer = new MutationObserver(() => {})
      for (const node of [root, document.body]) observer.observe(node, { attributes: true, attributeFilter: ['data-dock-mode','data-dock-glass','data-dock-clear','class'] })
      data.step.vars.file = 'changing.md'
      Fake.emit('pet:update', data)
      const rewrites = observer.takeRecords().map(m => m.attributeName)
      observer.disconnect()
      data.config.dockLook = { mode: 'light', accentMode: 'custom', accent: '' }
      Fake.emit('pet:update', data)
      return { before, rewrites, after: style(), tint: root.style.getPropertyValue('--dock-glass-tint-rim') }
    })()`)
    assert.deepEqual(result.before, ['glass', '1', '#aabbcc', '#123456', '#bfaaaa', '11px'])
    assert.deepEqual(result.after, ['light', '0', '#005fb8', '', '', '18px'])
    assert.equal(result.tint, '0%')
    assert.deepEqual(result.rewrites, [])
  })
})

test('紧凑胶囊原位更新文字、警戒颜色和读数，展开后才构建最新详情', options, async () => {
  await withPreview(async ({ evaluate, resize }) => {
    await evaluate(`(() => {
      const patch = Scenes.worldFor(Scenes.byId('scene-island-home'), Fixtures)
      Fake.set({ ...patch, home: 'island', sessions: [Fixtures.session('working')], reducedMotion: true })
      Fake.push()
      window.compact = document.getElementById('island-compact')
      window.expanded = document.getElementById('island-expanded')
      window.sample = Fake.payload()
    })()`)
    await eventually(() => evaluate("compact.querySelector('.wmon .wcell b')?.textContent"))
    const first = await evaluate(`(() => {
      const label = compact.querySelector('.label')
      const cell = compact.querySelector('.wmon .wcell')
      const monitor = sample.widgets.find(w => w.id === 'monitor')
      sample.step.vars.file = 'current-file.js'
      Fake.emit('pet:update', sample)
      Object.assign(monitor.value.parts[0], { text: '99%', icon: 'cpu' })
      Fake.emit('pet:widgets', { widgets: sample.widgets })
      return { label: label.isConnected && label.textContent, value: cell.isConnected && cell.querySelector('b').textContent,
        high: cell.classList.contains('high'), fill: cell.style.getPropertyValue('--p'), hidden: expanded.childElementCount }
    })()`)
    assert.match(first.label || '', /current-file\.js/)
    assert.equal(first.value, '99%')
    assert.equal(first.high, true)
    assert.equal(first.fill, '99%')
    assert.equal(first.hidden, 0)
    await resize(1, 400)
    await eventually(() => evaluate("compact.querySelector('.wmon').classList.contains('short') || compact.querySelector('.pinned').classList.contains('gone')"))
    await resize(1, 1500)
    await eventually(() => evaluate("compact.querySelector('.wmon .wmfull').offsetWidth > 0"))
    await evaluate("Preview.hover('#island')")
    await eventually(() => evaluate("document.getElementById('island').dataset.view === 'expanded' && expanded.textContent.includes('current-file.js')"))
    await evaluate("sample.config.details = false; Fake.emit('pet:update', sample)")
    assert.equal(await evaluate("document.getElementById('island').textContent.includes('current-file.js')"), false)
  })
})

test('任务栏读数在原来的格子里更新，应用、托盘和时钟留在原位', options, async () => {
  await withPreview(async ({ evaluate }) => {
    await evaluate(`(() => {
      const patch = Scenes.worldFor(Scenes.byId('scene-taskbar-full'), Fixtures)
      const layout = patch.taskbarLayout
      patch.taskbarLayout = { ...layout, right: ['monitor', ...layout.right.filter(e => e.type !== 'stack')] }
      Fake.set({ ...patch, sessions: [Fixtures.session('working')], reducedMotion: true })
      Fake.push()
      window.sample = Fake.payload()
    })()`)
    await eventually(() => evaluate("document.querySelector('#bar-rest .mon .wcell b')?.textContent"))
    const result = await evaluate(`(() => {
      const bar = document.getElementById('bar-rest')
      const before = [...bar.querySelectorAll('.wcell, .win, .ticon, .tclock b')]
      const monitor = sample.widgets.find(w => w.id === 'monitor')
      const observer = new MutationObserver(() => {})
      observer.observe(bar, { attributes: true, subtree: true, childList: true })
      monitor.value.parts[0].text = '96%'
      Fake.emit('pet:widgets', { widgets: sample.widgets })
      sample.step.vars.file = 'another.js'
      Fake.emit('pet:update', sample)
      const mutations = observer.takeRecords()
      observer.disconnect()
      const changed = bar.querySelector('.mon .wcell')
      const kept = before.every(n => n.isConnected)
      Fake.emit('taskbar:look', { mode: 'dark', seconds: true })
      return { value: changed.textContent, high: changed.classList.contains('high'), kept,
        children: mutations.filter(m => m.type === 'childList').length,
        labelWrites: mutations.filter(m => m.attributeName === 'data-label').length,
        withSeconds: bar.querySelector('.tclock b')?.textContent }
    })()`)
    assert.match(result.value, /96%/)
    assert.equal(result.high, true)
    assert.ok(result.kept)
    assert.equal(result.children, 0)
    assert.equal(result.labelWrites, 0)
    assert.match(result.withSeconds, /\d+:\d+:\d+/)
  })
})

test('任务栏堆叠组件的第二项变化时保留封面，打开后显示最新读数', options, async () => {
  await withPreview(async ({ evaluate }) => {
    await evaluate(`(() => {
      const patch = Scenes.worldFor(Scenes.byId('scene-taskbar-full'), Fixtures)
      Fake.set({ ...patch, sessions: [Fixtures.session('working')], reducedMotion: true })
      Fake.push()
    })()`)
    await eventually(() => evaluate("!!document.querySelector('#bar-rest .tw-stack > *')"))
    const kept = await evaluate(`(() => {
      const original = document.querySelector('#bar-rest .tw-stack > *')
      const sample = Fake.payload()
      const monitor = sample.widgets.find(w => w.id === 'monitor')
      monitor.value.parts[0].text = '97%'
      Fake.emit('pet:widgets', { widgets: sample.widgets })
      return original.isConnected
    })()`)
    assert.equal(kept, true)
    await evaluate("Preview.click('#bar-rest .tw-stack')")
    await eventually(() => evaluate("document.querySelector('#bar-rest .srow[data-widget=monitor]')?.textContent.includes('97%')"))
  })
})

test('只给可见的活动会话计时，展开时原位刷新主次会话、步骤与今日工时', options, async () => {
  await withPreview(async ({ evaluate }) => {
    await evaluate(`(() => {
      const start = window.setInterval, stop = window.clearInterval
      const timers = new Map()
      window.clockIds = () => [...timers.keys()]
      window.tick = ms => { current += ms; for (const run of [...timers.values()]) run() }
      let current = Date.now()
      Date.now = () => current
      let serial = 0
      window.setInterval = (run, ms, ...rest) => {
        if (ms !== 1000) return start(run, ms, ...rest)
        timers.set(--serial, run)
        return serial
      }
      window.clearInterval = id => { if (!timers.delete(id)) stop(id) }
      const today = Fixtures.widget('today')
      today.value.agents = [{ id: 'claude', who: 'Claude', turns: 3, approvals: 1, workedMs: 0 }]
      const other = Fixtures.session('waiting', { id: 's2', agent: 'codex', since: current - 31000 })
      Fake.set({ home: 'island', reducedMotion: true, widgets: [today], config: { endCue: 'dot' },
        sessions: [Fixtures.session('done'), other] })
      Fake.push()
      window.working = () => {
        Fake.set({ sessions: [Fixtures.session('working', { since: current - 15000, stepSince: current - 4000 }), other] })
        Fake.emit('pet:update', Fake.payload())
      }
      window.hide = value => {
        Object.defineProperty(document, 'hidden', { value, configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      }
    })()`)
    await eventually(() => evaluate("document.getElementById('island').dataset.view === 'compact'"))
    assert.deepEqual(await evaluate('clockIds()'), [], '已结束的会话和折叠的次要会话无需计时')
    await evaluate('working()')
    const ids = await evaluate('clockIds()')
    assert.equal(ids.length, 1)
    await evaluate('working(); working()')
    assert.deepEqual(await evaluate('clockIds()'), ids, '新快照不重启计时')
    await evaluate("Preview.hover('#island')")
    await eventually(() => evaluate("document.querySelector('#island-expanded [data-widget=today]')?.offsetHeight"))
    await evaluate("Preview.click('#island-expanded [data-widget=today]')")
    await eventually(() => evaluate("document.querySelector('#island-expanded [data-card=today]')?.offsetHeight"))
    const result = await evaluate(`(() => {
      const lines = document.querySelector('#island-expanded .lines')
      const card = lines.querySelector('[data-card=today]')
      const sub = lines.querySelector('.sub').textContent
      const reading = () => [lines.querySelector('.clock').textContent, lines.querySelector('.when').textContent,
        lines.querySelector('[data-widget=today] .wv').textContent, card.querySelectorAll('.cnum b')[1].textContent]
      const before = reading()
      tick(1000)
      const after = reading()
      const kept = lines.isConnected && card.isConnected
      tick(6000)
      return { before, after, kept, stepChanged: sub !== document.querySelector('#island-expanded .sub').textContent }
    })()`)
    assert.equal(result.kept, true)
    assert.deepEqual(result.before.slice(0, 2), ['0:15', '0:31'])
    assert.deepEqual(result.after.slice(0, 2), ['0:16', '0:32'])
    assert.match(result.after[2], /16/)
    assert.match(result.after[3], /16/)
    assert.equal(result.stepChanged, true)
    await evaluate('hide(true); tick(15000)')
    assert.deepEqual(await evaluate('clockIds()'), [])
    await evaluate('hide(false)')
    assert.equal(await evaluate("document.querySelector('#island-expanded .clock').textContent"), '0:37')
    assert.equal(await evaluate('clockIds().length'), 1)
  })
})

test('任务栏多读数按需轮换，静默、隐藏、单条目和离开任务栏时停表', options, async () => {
  await withPreview(async ({ evaluate }) => {
    const first = await evaluate(`(() => {
      let current = Math.floor(Date.now() / 5000) * 5000
      Date.now = () => current
      const start = window.setTimeout, stop = window.clearTimeout
      const timers = new Map()
      let sequence = -100
      window.setTimeout = (run, ms, ...args) => {
        if (ms !== 5000) return start(run, ms, ...args)
        timers.set(--sequence, run)
        return sequence
      }
      window.clearTimeout = id => { if (!timers.delete(id)) stop(id) }
      window.turn = () => {
        current += 5000
        for (const [id, f] of [...timers]) { timers.delete(id); f() }
      }
      window.entryInfo = () => [timers.size, document.querySelector('[data-entry=wprices]')?.title]
      window.hide = value => {
        Object.defineProperty(document, 'hidden', { configurable: true, value })
        document.dispatchEvent(new Event('visibilitychange'))
      }
      const taskbarLayout = { ...Fixtures.TASKBAR.win11, left: ['her', { type: 'plugin', of: 'stock', id: 'wprices', size: 'M' }] }
      Fake.set({ home: 'taskbar', taskbarLayout, reducedMotion: true, plugins: Fixtures.PLUGINS, widgets: Fixtures.widgets('stock-aapl', 'stock-nvda') })
      Fake.push()
      return entryInfo()
    })()`)
    assert.ok(first[1])
    assert.equal(first[0], 1)
    const second = await evaluate("Fake.emit('pet:update', Fake.payload()); turn(); entryInfo()")
    assert.notEqual(second[1], first[1])
    assert.equal(second[0], 1)
    assert.equal(await evaluate("Fake.emit('pet:quiet', { on: true }); entryInfo()[0]"), 0)
    assert.equal(await evaluate("Fake.emit('pet:quiet', { on: false }); entryInfo()[0]"), 1)
    assert.equal(await evaluate('hide(true); entryInfo()[0]'), 0)
    assert.equal(await evaluate('hide(false); entryInfo()[0]'), 1)
    assert.equal(await evaluate("Fake.emit('pet:widgets', { widgets: Fixtures.widgets('stock-aapl') }); entryInfo()[0]"), 0)
    assert.equal(await evaluate("Fake.emit('pet:update', Fake.payload()); entryInfo()[0]"), 1)
    assert.equal(await evaluate("Fake.set({ home: 'island' }); Fake.push(); entryInfo()[0]"), 0)
  })
})

test('宠物离岛或页面隐藏后停止原来的动画，恢复时只播放当前头像', options, async () => {
  await withPreview(async ({ evaluate }) => {
    await evaluate(`(() => {
      Fake.set({ home: 'island', config: { out: false }, sessions: [Fixtures.session('working')] })
      Fake.push()
      window.frame = selector => document.querySelector(selector + ' .film')?.style.transform
      window.changes = async selector => {
        const node = document.querySelector(selector + ' .film')
        const buffered = []
        const record = new MutationObserver(list => buffered.push(...list))
        record.observe(node, { attributes: true, attributeFilter: ['style'] })
        await new Promise(r => setTimeout(r, 450))
        record.disconnect()
        return buffered.length
      }
      window.hide = value => {
        Object.defineProperty(document, 'hidden', { configurable: true, value })
        document.dispatchEvent(new Event('visibilitychange'))
      }
    })()`)
    await eventually(() => evaluate("frame('#island-her')"))
    await evaluate("hide(true)")
    assert.equal(await evaluate("changes('#island-her')"), 0)
    await evaluate("hide(false)")
    assert.ok(await evaluate("changes('#island-her')") > 0)
    await evaluate("Fake.set({ config: { out: true } }); Fake.emit('pet:update', Fake.payload())")
    await eventually(() => evaluate("frame('#island-compact .still-her')"))
    assert.equal(await evaluate("changes('#island-her')"), 0)
    assert.ok(await evaluate("changes('#island-compact .still-her')") > 0)
    await evaluate("hide(true); hide(false)")
    assert.ok(await evaluate("changes('#island-compact .still-her')") > 0)
  })
})

test('玻璃背板随可见性、材质、系统透明度和自定义壁纸切换，尺寸相同时去重', options, async () => {
  await withPreview(async ({ evaluate, call }) => {
    await evaluate(`(() => {
      window.drawGlass = (change = {}, extra = {}) => {
        Fake.set({ home: 'island', mode: 'light', reducedMotion: true, config: {
          dockLook: { mode: 'glass', accentMode: 'system', glass: { ...DockAppearance.defaults.glass, ...change } },
          islandTopLook: { light: { bg: '#ffffff', op: 100, blur: 0 } }
        } })
        Fake.emit('pet:update', { ...Fake.payload(), ...extra })
      }
      window.plateState = () => {
        const node = document.getElementById('island')
        const rect = node.getBoundingClientRect()
        const reports = Fake.called('island_plate')
        const plate = reports.at(-1)?.args.rect
        const style = getComputedStyle(node)
        return { plated: document.body.classList.contains('plated'), count: reports.length,
          dark: plate?.dark, contained: !!plate && plate.x > rect.x && plate.y > rect.y &&
            plate.x + plate.width < rect.right && plate.y + plate.height < rect.bottom,
          filter: style.backdropFilter, color: style.backgroundColor, light: document.body.classList.contains('isl-light') }
      }
      drawGlass()
    })()`)
    const first = await eventually(() => evaluate("plateState().plated && plateState()"), 3000)
    assert.equal(first.dark, true)
    assert.equal(first.light, false)
    assert.equal(first.contained, true)
    assert.equal(first.filter, 'none')
    assert.equal(await evaluate("drawGlass(); plateState().count"), first.count)
    assert.equal(await evaluate("Fake.emit('pet:quiet', { on: true }); plateState().plated"), false)
    await evaluate("Fake.emit('pet:quiet', { on: false })")
    await eventually(() => evaluate('plateState().plated'))
    assert.equal(await evaluate('drawGlass({ surfaceBlur: 0 }); plateState().plated'), false)
    assert.equal(await evaluate('plateState().filter'), 'none')
    assert.equal(await evaluate('drawGlass({ surfaceOp: 100 }); plateState().filter'), 'none')
    assert.match(await evaluate('drawGlass({}, { plate: false }); plateState().filter'), /blur\(18px\)/)
    await evaluate("drawGlass(); Preview.hover('#island')")
    await eventually(() => evaluate("document.getElementById('island').dataset.view === 'expanded' && plateState().plated && plateState().contained"))
    assert.equal(await evaluate("drawGlass({}, { dockPaperUrl: Fake.ASSETS + 'wall.jpg' }); plateState().plated"), false)
    await evaluate("drawGlass()")
    await eventually(() => evaluate('plateState().plated'))
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] })
    await eventually(() => evaluate('!plateState().plated'))
    assert.equal(await evaluate('plateState().filter'), 'none')
    assert.doesNotMatch(await evaluate('plateState().color'), /rgba\(|\//)
    await call('Emulation.setEmulatedMedia', { features: [] })
    await eventually(() => evaluate('plateState().plated'))
    await evaluate("Fake.emit('island:settings', { tab: 'look' })")
    await eventually(() => evaluate("document.getElementById('island').dataset.view === 'settings' && plateState().plated && plateState().contained"))
  })
})

test('均衡玻璃合并重复取样，保留自定义控件、壁纸和降低透明度的效果', options, async () => {
  await withPreview(async ({ evaluate, call }) => {
    await evaluate(`(() => {
      const patch = Scenes.worldFor(Scenes.byId('scene-island-home'), Fixtures)
      Fake.set({ ...patch, home: 'island', reducedMotion: true, config: { ...patch.config,
        dockLook: { mode: 'glass', accentMode: 'system', glass: DockAppearance.defaults.glass } } })
      Fake.push()
      Fake.emit('island:settings', { tab: 'look' })
      window.sampleLook = () => {
        const island = document.getElementById('island')
        const controls = [...island.querySelectorAll('*')].filter(n => n.offsetHeight && getComputedStyle(n).backdropFilter !== 'none')
        const style = selector => getComputedStyle(island.querySelector(selector))
        return { filters: controls.length, surface: getComputedStyle(island).backdropFilter,
          card: style('.ilook-sec-card').backdropFilter, control: style('.seg').backdropFilter,
          muted: style('#island-settings').getPropertyValue('--g5').trim(),
          loops: island.getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations === Infinity).length }
      }
    })()`)
    await eventually(() => evaluate("document.querySelector('#island-settings .ilook-sec-card')?.offsetWidth"))
    const initial = await evaluate('sampleLook()')
    assert.ok(initial.filters <= 2, '均衡预设不应为每个控件单独取样，实际 ' + initial.filters)
    assert.equal(initial.loops, 0)
    assert.equal(initial.card, 'none')
    assert.equal(initial.control, 'none')
    const wallpaper = await evaluate(`(() => {
      DockAppearance.apply(DockAppearance.resolve({ mode: 'glass', mutedColor: '#cafefe',
        glass: { ...DockAppearance.defaults.glass, preset: 'custom', controlBlur: 6 } }, '', Fake.ASSETS + 'wall.jpg'))
      return sampleLook()
    })()`)
    assert.equal(wallpaper.surface, 'none')
    assert.match(wallpaper.card, /blur\(18px\)/)
    assert.match(wallpaper.control, /blur\(6px\)/)
    assert.equal(wallpaper.muted, '#cafefe')
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] })
    assert.equal(await evaluate('sampleLook().filters'), 0)
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] })
    assert.equal(await evaluate('sampleLook().filters'), 0)
  })
})

test('玻璃背板在展开弹簧结束后跟随 OLED 位移，收起到任务栏时撤回', options, async () => {
  await withPreview(async ({ evaluate }) => {
    await evaluate(`(() => {
      Date.now = () => 24 * 150000
      Fake.set({ home: 'island', reducedMotion: false, sessions: [Fixtures.session('working')],
        config: { dockLook: { mode: 'glass', glass: DockAppearance.defaults.glass }, oledShift: true } })
      Fake.push()
      window.geometry = () => {
        const r = document.querySelector('#island').getBoundingClientRect()
        const p = Fake.called('island_plate').at(-1)?.args.rect
        return p && { x: p.x, y: p.y, w: p.width, h: p.height, aligned:
          Math.abs(p.x + p.width / 2 - r.x - r.width / 2) < 0.1 &&
          Math.abs(p.y + p.height / 2 - r.y - r.height / 2) < 0.1 &&
          !document.body.classList.contains('isl-firm') }
      }
    })()`)
    await eventually(() => evaluate("geometry()?.aligned && geometry().h < 36"))
    await evaluate("Preview.hover('#island')")
    await eventually(() => evaluate("geometry()?.aligned && geometry().h > 60"))
    const shifted = await evaluate('geometry()')
    await evaluate("Fake.set({ config: { oledShift: false } }); Fake.emit('pet:update', Fake.payload())")
    await eventually(() => evaluate("geometry()?.aligned"))
    const restored = await evaluate('geometry()')
    assert.equal(shifted.x - restored.x, 2)
    assert.equal(shifted.y - restored.y, 2)
    await evaluate("Fake.set({ home: 'taskbar' }); Fake.push(); Island.peek(false)")
    await evaluate("document.querySelector('#island').dispatchEvent(new MouseEvent('mouseleave'))")
    await eventually(() => evaluate("document.querySelector('#island').dataset.view === 'compact' && !geometry()"))
  })
})

test('#103 多档缩放与左中右锚点下，胶囊移动量始终等于上报的物理像素', options, async () => {
  await withPreview(async ({ evaluate, resize }) => {
    await evaluate(`(() => {
      Fake.set({ home: 'island', reducedMotion: true, sessions: [Fixtures.session('working')] })
      Fake.push()
      window.checkShift = async (side, step) => {
        Date.now = () => step * 150000
        const setShift = on => {
          Fake.set({ config: { oledShift: on, islandPos: side } })
          Fake.emit('pet:update', Fake.payload())
          const node = document.getElementById('island')
          const { x, y } = node.getBoundingClientRect()
          return { x, y, width: node.offsetWidth, height: node.offsetHeight }
        }
        const before = setShift(false)
        const after = setShift(true)
        await new Promise(r => requestAnimationFrame(r))
        const sent = Fake.called('island_stow').at(-1).args
        return { side: Island.anchor(), dpr: devicePixelRatio, offset: sent.oled,
          dx: (after.x - before.x) * devicePixelRatio, dy: (after.y - before.y) * devicePixelRatio,
          before, after, size: [sent.width, sent.height] }
      }
    })()`)
    for (const dpr of [1, 1.25, 1.5, 1.75, 2]) {
      await resize(dpr, 1200)
      for (const [side, step] of [['left', 0], ['center', 20], ['right', 24]]) {
        const row = await evaluate(`checkShift('${side}', ${step})`)
        assert.equal(row.dpr, dpr)
        assert.equal(row.side, side)
        assert.deepEqual([row.before.width, row.before.height], row.size)
        assert.deepEqual([row.after.width, row.after.height], row.size)
        assert.deepEqual(row.offset, step === 0 ? [-2, -2] : step === 20 ? [-2, 2] : [2, 2])
        assert.ok(Math.abs(row.dx - row.offset[0]) < 0.001 && Math.abs(row.dy - row.offset[1]) < 0.001, JSON.stringify(row))
      }
    }
  })
})

test('展开区按会话与小工具复用节点，保留打开的卡片，撤销跳转和关闭详情立即生效', options, async () => {
  await withPreview(async ({ evaluate }) => {
    await evaluate(`(() => {
      const patch = Scenes.worldFor(Scenes.byId('scene-island-home'), Fixtures)
      const other = Fixtures.session('waiting', { id: 's2', agent: 'codex', project: 'lib', name: '次会话' })
      Fake.set({ ...patch, home: 'island', sessions: [Fixtures.session('working'), other], reducedMotion: true })
      Fake.push()
      window.openList = document.getElementById('island-expanded')
    })()`)
    await evaluate("Preview.hover('#island')")
    await eventually(() => evaluate("openList.querySelector('[data-widget=weather]')?.offsetHeight"))
    await evaluate("Preview.click('#island-expanded [data-widget=weather]')")
    await eventually(() => evaluate("openList.querySelector('[data-card=weather]')?.offsetHeight"))
    const result = await evaluate(`(() => {
      const data = Fake.payload()
      const keep = ['.lines', '.me', '.me .sub', '.other', '.progress', '.wlist', '[data-widget=monitor]',
        '[data-widget=monitor] .wv', '[data-widget=monitor] .wcurve svg',
        '[data-widget=weather]', '[data-card=weather]', '[data-card=weather] .cbig'].map(s => openList.querySelector(s))
      const paths = () => [...openList.querySelectorAll('[data-jump]')].map(n => n.dataset.jump)
      const jumps = paths()
      const obs = new MutationObserver(() => {})
      obs.observe(openList, { childList: true, subtree: true })
      data.step.vars.file = 'pending-file.js'
      data.todo.done = 4
      data.jump = false
      data.list[1].jump = false
      Fake.emit('pet:update', data)
      const monitor = data.widgets.find(w => w.id === 'monitor')
      monitor.value.parts[0].text = '63%'
      Fake.emit('pet:widgets', { widgets: data.widgets })
      const changes = obs.takeRecords().length
      obs.disconnect()
      const updated = {
        jumps, removed: paths(), changes,
        held: keep.every(n => n?.isConnected),
        sub: openList.querySelector('.me .sub').textContent,
        width: openList.querySelector('.progress .bar i').style.width,
        read: openList.querySelector('[data-widget=monitor] .wv').textContent,
      }
      data.config.details = false
      data.list = [data.list[0]]
      data.others = 0
      data.widgets = data.widgets.filter(w => w.id !== 'weather')
      Fake.emit('pet:update', data)
      return { ...updated, leaked: openList.textContent.includes('pending-file.js'),
        stale: !!openList.querySelector('.other, .progress, [data-widget=weather], .icard') }
    })()`)
    assert.deepEqual(result.jumps, ['s1', 's2'])
    assert.deepEqual(result.removed, [])
    assert.equal(result.changes, 0)
    assert.equal(result.held, true)
    assert.match(result.sub, /pending-file\.js/)
    assert.equal(result.width, '57%')
    assert.equal(result.read, '63%')
    assert.equal(result.leaked, false)
    assert.equal(result.stale, false)
  })
})

test('横向和侧边任务栏保留整段监控读数，长短切换时格宽和相邻位置不变', options, async () => {
  await withPreview(async ({ evaluate, resize }) => {
    for (const dpr of [1, 1.25, 1.5, 1.75, 2]) {
      await resize(dpr)
      for (const edge of ['bottom', 'top', 'left', 'right']) {
        await evaluate(`(() => {
          const patch = Scenes.worldFor(Scenes.byId('scene-taskbar-full'), Fixtures)
          const layout = patch.taskbarLayout
          patch.taskbarLayout = { ...layout, right: ['monitor', ...layout.right.filter(e => e.type !== 'stack')] }
          Fake.set({ ...patch, edge: '${edge}', reducedMotion: true })
          Fake.push()
          return document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => r(true))))
        })()`)
        const bad = await evaluate(`(() => {
          const data = Fake.payload()
          const monitor = data.widgets.find(w => w.id === 'monitor')
          const [cell, next] = document.querySelectorAll('#bar-rest .mon .wcell')
          const bounds = () => [cell.offsetWidth, cell.offsetHeight, next.offsetLeft, next.offsetTop].join()
          const start = bounds()
          const range = document.createRange()
          const bad = []
          for (const value of ['1%', '100%', '337K', '122W', '1023M', '1180', '9%']) {
            monitor.value.parts[0].text = value
            Fake.emit('pet:widgets', { widgets: data.widgets })
            const number = cell.querySelector('b')
            const box = cell.getBoundingClientRect()
            range.selectNodeContents(number)
            const text = range.getBoundingClientRect()
            if (!box.width || bounds() !== start || number.textContent !== value ||
                text.left < cell.firstElementChild.getBoundingClientRect().right - 0.1 ||
                text.right > box.right + 0.1 || text.top < box.top - 0.1 || text.bottom > box.bottom + 0.1) bad.push(value)
          }
          return bad
        })()`)
        assert.deepEqual(bad, [], edge + ' @ ' + dpr + ' 倍缩放')
      }
    }
  })
})

// 主岛宽度由轮换项和常驻项共同决定。这里保留两侧边缘、壁纸、OLED 和实际过渡。
async function compactGlass({ evaluate, resize, call }) {
  // Fake.set 只改变脚本读到的偏好。让样式表也启用过渡，避免继承运行机关闭动画的设置。
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
  await resize(1.5, 1280, 640)
  await evaluate(`(() => {
    document.getElementById('preview-still')?.remove()
    // 固定在同一 OLED 步内比较开合前后的几何。跨步与换屏由 #103 用例覆盖。
    Date.now = () => 24 * 150000
    const widgets = structuredClone(Fixtures.widgets('today', 'tokens', 'weather'))
    widgets[0].value.vars = { turns: '60', time: '8:35', approvals: '13' }
    widgets[2].value = '17°'
    widgets.push({ id: 'ci', plugin: 'ci', from: 'script', on: true, icon: 'check', color: '#31cf75', label: 'CI', value: '✓ 通过' })
    const members = [{ key: 'widget:today', mode: 'turn' }, { key: 'widget:tokens', mode: 'turn' },
      { key: 'plugin:weather', mode: 'pin' }, { key: 'plugin:ci', mode: 'pin' }]
    const glass = { preset: 'custom', surfaceOp: 50, surfaceBlur: 24, cardOp: 12, cardBlur: 16, overlayOp: 25, overlayBlur: 20, controlOp: 0, controlBlur: 0 }
    const patch = Scenes.worldFor(Scenes.byId('scene-island-home'), Fixtures)
    Fake.set({ ...patch, sessions: [], widgets, connected: true, home: 'island', lang: 'zh', reducedMotion: false, deskLayout: [],
      config: { islandPos: 'left', islandWidth: 'normal', oledShift: true, widgetSpin: 0, widgetsOff: [], deskLayout: [],
        capsule: { members }, plugins: { ci: { on: true }, weather: { on: true } },
        dockLook: { mode: 'glass', wallpaper: 'wall.jpg', glass } } })
    window.pill = document.getElementById('island')
    window.box = () => pill.getBoundingClientRect().toJSON()
    window.glassPage = () => Fake.emit('pet:update', { ...Fake.payload(), dockPaperUrl: Fake.ASSETS + 'wall.jpg' })
    // 请求原生窗口增高时 data-view 先切换，尺寸过渡在下一帧才开始。
    window.resting = () => (pill.dataset.view === 'compact' ? box().height === 36 : box().height > 36) &&
      !document.body.classList.contains('isl-firm') && !pill.getAnimations().some(a => a.playState === 'running')
    glassPage()
    return document.fonts.ready.then(() => true)
  })()`)
  await eventually(() => evaluate("pill.dataset.view === 'compact' && document.body.classList.contains('plated') && resting()"))
}

test('鼠标停在常驻读数边缘时只展开一次，换成工作会话仍覆盖原命中区', options, async () => {
  await withPreview(async page => {
    const { evaluate, call } = page
    await compactGlass(page)
    const closed = await evaluate('box()')
    const x = closed.right - 12, y = closed.top + closed.height / 2
    const move = (x, y) => call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await evaluate(`(() => {
      window.leaves = 0
      pill.addEventListener('mouseleave', () => leaves++)
    })()`)
    await move(x, y)
    await eventually(() => evaluate("leaves || (pill.dataset.view === 'expanded' && resting())"))
    assert.equal(await evaluate('leaves'), 0, '指针未动，展开形状却把指针甩出了主岛')
    assert.ok(await evaluate(`pill.contains(document.elementFromPoint(${x}, ${y}))`))
    await evaluate("Fake.set({ sessions: [Fixtures.session('working')] }); glassPage()")
    await eventually(() => evaluate('leaves || resting()'))
    assert.equal(await evaluate('leaves'), 0)
    assert.equal(await evaluate('pill.dataset.view'), 'expanded')
    await move(10, 540)
    await eventually(() => evaluate("pill.dataset.view === 'compact' && document.body.classList.contains('plated') && resting()"))
    assert.equal(await evaluate('leaves'), 1)
    assert.equal((await evaluate('box()')).height, 36)
  })
})

test('展开时保留贴边圆角内的原始命中点，左中右锚点都不漂移', options, async () => {
  await withPreview(async page => {
    const { evaluate } = page
    await compactGlass(page)
    for (const side of ['left', 'center', 'right']) {
      await evaluate(`Fake.set({config: {...Fake.payload().config, islandPos: '${side}'}}); glassPage()`)
      const before = await evaluate('box()')
      await evaluate("Preview.hover('#island')")
      await eventually(() => evaluate("pill.dataset.view === 'expanded' && resting()"))
      const after = await evaluate('box()')
      const anchor = r => side === 'center' ? (r.left + r.right) / 2 : r[side]
      assert.ok(Math.abs(anchor(before) - anchor(after)) < 0.6, side)
      for (const x of [before.left + 9, before.right - 9]) {
        assert.ok(await evaluate(`pill.contains(document.elementFromPoint(${x}, ${before.top + 4}))`), side + ' 展开后覆盖胶囊上沿')
      }
      await evaluate("pill.dispatchEvent(new MouseEvent('mouseleave'))")
      await eventually(() => evaluate("pill.dataset.view === 'compact' && resting()"))
    }
  })
})

test('背板等待真实的尺寸动画结束，慢帧时不把半途宽度当成最终值', options, async () => {
  await withPreview(async page => {
    const { evaluate } = page
    await compactGlass(page)
    const result = await evaluate(`(async () => {
      // 刻意让宽度过渡长于旧的超时兜底，模拟合成线程慢于页面计时器。
      pill.style.setProperty('transition', 'width 1s linear', 'important')
      const before = box().width
      Fake.set({ config: { ...Fake.payload().config, islandWidth: 'wide' } })
      glassPage()
      const width = pill.getAnimations().find(a => a.transitionProperty === 'width')
      await width.finished
      await new Promise(requestAnimationFrame)
      const r = box()
      const p = Fake.called('island_plate').at(-1).args.rect
      return { before, after: r.width, offset: p.x + p.width / 2 - (r.left + r.width / 2) }
    })()`)
    assert.ok(result.after > result.before)
    assert.ok(Math.abs(result.offset) < 0.1, '背板中心偏移 ' + result.offset)
  })
})

test('常驻读数和工作会话共用胶囊玻璃，单独调整卡片透明度不会换掉外壳', options, async () => {
  await withPreview(async page => {
    const { evaluate, call } = page
    await compactGlass(page)
    const [idle, busy, cards, label] = await evaluate(`(() => {
      window.material = () => {
        const s = getComputedStyle(pill)
        const rim = getComputedStyle(pill, '::before')
        return { base: s.backgroundColor, sheen: s.backgroundImage, edge: rim.backgroundImage,
          band: rim.boxShadow, filter: s.backdropFilter, plated: document.body.classList.contains('plated') }
      }
      const idle = material()
      Fake.set({ sessions: [Fixtures.session('working', { step: { key: 'step.thinking' }, since: Date.now() - 149000, stepSince: Date.now() - 4000, todo: null })] })
      glassPage()
      const busy = material()
      const config = structuredClone(Fake.payload().config)
      config.dockLook.glass.cardOp = 65
      Fake.set({ config })
      glassPage()
      return [idle, busy, material(), document.getElementById('island-compact').textContent]
    })()`)
    assert.match(label, /思考中/)
    assert.deepEqual(busy, idle)
    assert.deepEqual(cards, idle)
    assert.equal(idle.plated, true)
    assert.equal(idle.filter, 'none')
    assert.notEqual(idle.edge, 'none')
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] })
    await eventually(() => evaluate("!material().plated && getComputedStyle(pill, '::before').display === 'none'"))
    assert.doesNotMatch(await evaluate('material().base'), /rgba\(|\//)
  })
})

test('桌面开合时壁纸只按展开终点取景，收回时不逐帧模糊整个视窗', options, async () => {
  await withPreview(async page => {
    const { evaluate } = page
    await compactGlass(page)
    await evaluate(`(() => {
      window.moves = []
      pill.addEventListener('transitionrun', e => {
        if (e.target !== pill || e.propertyName !== 'height') return
        const p = getComputedStyle(pill, '::before')
        moves.push({ view: pill.dataset.view, picture: [parseFloat(p.width), parseFloat(p.height)],
          target: [parseFloat(pill.style.width), parseFloat(pill.style.height)],
          filter: getComputedStyle(pill).backdropFilter,
          seconds: parseFloat(getComputedStyle(pill).transitionDuration.split(',')[0]) })
      })
      Preview.hover('#island')
    })()`)
    await eventually(() => evaluate("moves.length && pill.dataset.view === 'expanded' && resting()"))
    assert.match(await evaluate("getComputedStyle(pill, '::after').boxShadow"), /inset/, '高光应位于壁纸上方')
    assert.doesNotMatch(await evaluate("getComputedStyle(pill).boxShadow"), /inset/, '壁纸底下不重复绘制内沿')
    await evaluate("pill.dispatchEvent(new MouseEvent('mouseleave'))")
    await eventually(() => evaluate("moves.length >= 2 && pill.dataset.view === 'compact' && resting()"))
    const [open, close] = await evaluate('moves')
    assert.equal(open.view, 'expanded')
    assert.deepEqual(open.picture, open.target)
    assert.equal(close.view, 'compact')
    assert.equal(close.filter, 'none')
    assert.ok(open.seconds > 0 && open.seconds <= 0.25)
    assert.ok(close.seconds > 0 && close.seconds <= 0.25)
    assert.ok(await evaluate("document.body.classList.contains('plated')"))
  })
})

test('系统关闭动效后主岛和头像直接到位，背板与胶囊同帧对齐', options, async () => {
  await withPreview(async page => {
    const { call, evaluate } = page
    await compactGlass(page)
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await evaluate(`(() => {
      Fake.set({ reducedMotion: true })
      window.changes = []
      pill.addEventListener('transitionrun', e => changes.push(e.target.id + ':' + e.propertyName))
      glassPage()
      Preview.hover('#island')
    })()`)
    await eventually(() => evaluate("pill.dataset.view === 'expanded' && box().height === parseFloat(pill.style.height)"))
    await evaluate("pill.dispatchEvent(new MouseEvent('mouseleave'))")
    await eventually(() => evaluate("pill.dataset.view === 'compact' && box().height === 36"))
    const result = await evaluate(`(() => {
      const p = Fake.called('island_plate').at(-1).args.rect
      return { changes: changes.filter(s => /^(island|island-her|island-compact|island-expanded):/.test(s)),
        offset: p.y + p.height / 2 - (box().y + 18) }
    })()`)
    assert.deepEqual(result.changes, [])
    assert.ok(Math.abs(result.offset) < 0.1)
  })
})

test('轮播和固定读数刷新不重测整座主岛，固定内容变宽时仍更新命中区和背板', options, async () => {
  await withPreview(async page => {
    const { evaluate } = page
    await compactGlass(page)
    const reads = await evaluate(`(() => {
      const initial = box().width
      const count = Fake.called('island_plate').length
      const read = pill.getBoundingClientRect
      let measures = 0
      pill.getBoundingClientRect = function () { measures++; return read.call(this) }
      const widgets = structuredClone(Fake.payload().widgets)
      const publish = () => Fake.emit('pet:widgets', { widgets })
      for (let i = 1; i <= 20; i++) {
        widgets.find(w => w.id === 'today').value.vars.turns = String(60 + i)
        publish()
      }
      const repeated = { measures, plate: Fake.called('island_plate').length - count }
      delete pill.getBoundingClientRect
      const label = document.getElementById('island-compact').textContent
      widgets.find(w => w.id === 'ci').value = '所有检查已通过'
      publish()
      return { repeated, initial, label }
    })()`)
    assert.match(reads.label, /80/)
    assert.deepEqual(reads.repeated, { measures: 0, plate: 0 })
    await eventually(() => evaluate('box().width > ' + reads.initial + ' && resting()'))
    assert.ok(await evaluate(`(() => {
      const p = Fake.called('island_plate').at(-1).args.rect
      return Math.abs(p.x + p.width / 2 - box().x - box().width / 2) < 0.1
    })()`))
  })
})

test('穿透转发和真实鼠标重复移入只等一次，短暂掠过不重测主岛', options, async () => {
  await withPreview(async page => {
    const { evaluate } = page
    await compactGlass(page)
    const result = await evaluate(`(() => {
      const set = window.setTimeout, clear = window.clearTimeout
      const counts = []
      const timers = new Map()
      let next = -1
      // 只接管本轮同步投递的悬停计时，模拟穿透切换到 WebView2 后的第二次进入。
      window.setTimeout = (fn, ms) => {
        counts.push(ms)
        timers.set(--next, fn)
        return next
      }
      window.clearTimeout = id => id < 0 ? timers.delete(id) : clear(id)
      const enter = () => pill.dispatchEvent(new MouseEvent('mouseenter'))
      const leave = () => pill.dispatchEvent(new MouseEvent('mouseleave'))
      try {
        enter()
        enter()
        const during = counts.slice()
        leave()
        return { during, after: timers.size, view: pill.dataset.view }
      } finally {
        window.setTimeout = set
        window.clearTimeout = clear
      }
    })()`)
    assert.equal(result.during.length, 1)
    assert.ok(result.during[0] > 0 && result.during[0] <= 100)
    assert.equal(result.after, 0)
    assert.equal(result.view, 'compact')
  })
})

test('收起首帧就有完整胶囊背板，带壁纸和不带壁纸都不会露出边角', options, async () => {
  await withPreview(async page => {
    const { evaluate } = page
    await compactGlass(page)
    await evaluate(`(() => {
      window.transitions = []
      pill.addEventListener('transitionrun', e => {
        if (e.target !== pill || e.propertyName !== 'height' || pill.dataset.view !== 'compact') return
        const plate = Fake.called('island_plate').at(-1)?.args
        transitions.push({ rect: plate?.rect, fade: plate?.fade, filter: getComputedStyle(pill).backdropFilter })
      })
    })()`)
    for (const paper of [true, false]) {
      if (!paper) await evaluate("Fake.emit('pet:update', { ...Fake.payload(), dockPaperUrl: '' })")
      const original = await evaluate("Fake.called('island_plate').at(-1).args.rect")
      await evaluate("Preview.hover('#island')")
      await eventually(() => evaluate("pill.dataset.view === 'expanded' && resting()"))
      assert.equal(await evaluate("document.body.classList.contains('plated')"), !paper)
      await evaluate("pill.dispatchEvent(new MouseEvent('mouseleave'))")
      await eventually(() => evaluate("pill.dataset.view === 'compact' && resting()"))
      const first = await evaluate('transitions.shift()')
      assert.ok(first?.rect, '收起开始时没有背板')
      for (const key of ['width', 'height', 'x', 'y']) assert.ok(Math.abs(first.rect[key] - original[key]) < 0.1, key)
      assert.equal(first.fade, 0)
      assert.equal(first.filter, 'none')
      const final = await evaluate("Fake.called('island_plate').at(-1).args.rect")
      assert.deepEqual(final, original)
    }
  })
})

test('开合中途折返沿用当前窗口，持续会话刷新也能按时释放多余高度', options, async () => {
  await withPreview(async page => {
    const { evaluate } = page
    await compactGlass(page)
    await evaluate(`(() => {
      window.heights = []
      const panel = window.pet.panel
      window.pet.panel = size => {
        heights.push(size?.height ?? 0)
        return panel(size)
      }
      window.leavePill = () => pill.dispatchEvent(new MouseEvent('mouseleave'))
      Preview.hover('#island')
    })()`)
    await eventually(() => evaluate("pill.dataset.view === 'expanded' && resting()"))
    await evaluate(`(() => {
      pill.addEventListener('transitionrun', function reverse(e) {
        if (e.target !== pill || e.propertyName !== 'height') return
        pill.removeEventListener('transitionrun', reverse)
        window.reversed = true
        Preview.hover('#island')
      })
      leavePill()
    })()`)
    await eventually(() => evaluate("window.reversed && pill.dataset.view === 'expanded' && resting()"))
    assert.equal(await evaluate('heights.length'), 1)
    await evaluate('leavePill()')
    await eventually(() => evaluate("pill.dataset.view === 'compact'"))
    const sizes = await evaluate(`(async () => {
      for (let i = 0; i < 22 && heights.at(-1) !== 0; i++) {
        glassPage()
        await new Promise(r => setTimeout(r, 75))
      }
      return heights
    })()`)
    assert.ok(sizes[0] > 132)
    assert.deepEqual(sizes.slice(1), [0])
    assert.ok(await evaluate("resting() && document.body.classList.contains('plated')"))
  })
})
