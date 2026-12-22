// 展开区只负责可见节点、滚动和卡片进场。会话文案、提醒优先级和小工具内容由主岛提供。
;(function (root) {
  'use strict'

  function text(node, value) {
    if (node.textContent === value) return
    if (node.firstChild) node.firstChild.data = value
    else node.textContent = value
  }

  // 保留没动过的行和指针目标。顺序变化时，只把对应的节点移到前面。
  function arrange(parent, nodes) {
    nodes.forEach((node, i) => {
      const old = parent.children[i]
      if (old !== node) parent.insertBefore(node, old || null)
    })
    while (parent.childElementCount > nodes.length) parent.lastElementChild.remove()
  }

  function jump(node, id, hint) {
    if (id) {
      if (node.dataset.jump !== id) node.dataset.jump = id
      if (node.title !== hint) node.title = hint
    } else if (node.hasAttribute('data-jump')) {
      delete node.dataset.jump
      node.removeAttribute('title')
    }
  }

  function mount(expanded, { el, stillHer, fillHer }) {
    const span = cls => el('span', cls)
    let lines, portrait, primary, others, widgets, clearTimer
    const sessions = new Map()
    const tiles = new Map()

    function clear() {
      clearTimeout(clearTimer)
      clearTimer = 0
      lines = portrait = primary = others = widgets = null
      sessions.clear()
      tiles.clear()
      expanded.replaceChildren()
    }

    // 只为收起动画保留旧行。关闭详情时立即释放，重新展开时取消未完成的清理。
    function hide(immediate) {
      if (!lines) return
      if (immediate) clear()
      else if (!clearTimer) clearTimer = setTimeout(clear, 180)
    }

    function mainLine(data, hint, live) {
      if (!primary) {
        const head = span('head')
        const title = span('title')
        const clock = span('clock')
        head.append(title, clock)
        primary = { node: span('me'), head, title, clock, sub: span('sub'), reply: span('reply') }
      }
      const { node, head, title, clock, sub, reply } = primary
      const children = [head]
      jump(node, data.jump, hint)
      text(title, data.title)
      text(clock, data.time)
      clock.style.color = data.color
      if (data.clock) live.push(put => put(clock, data.clock()))
      const subtitle = data.subtitle()
      text(sub, subtitle)
      if (subtitle) children.push(sub)
      if (data.step) live.push(put => {
        const value = data.subtitle()
        if (value && !sub.parentNode) head.after(sub)
        put(sub, value)
      })
      text(reply, data.reply)
      if (data.reply) children.push(reply)
      if (data.todo) {
        if (!primary.progress) {
          const node = span('progress')
          const bar = span('bar')
          const fill = el('i')
          bar.append(fill)
          node.append(bar)
          primary.progress = { node, fill, item: span('item') }
        }
        const progress = primary.progress
        progress.fill.style.width = data.todo.width
        progress.fill.style.background = data.color
        if (data.todo.active) {
          text(progress.item, data.todo.active)
          if (!progress.item.parentNode) progress.node.append(progress.item)
        } else progress.item.remove()
        children.push(progress.node)
      } else primary.progress = null
      arrange(node, children)
      return node
    }

    function otherLines(rows, more, hint, live) {
      if (!rows.length) {
        sessions.clear()
        others = null
        return null
      }
      others ||= { node: span('others'), rest: span('other rest') }
      const keep = new Set()
      const nodes = rows.map(data => {
        keep.add(data.id)
        let row = sessions.get(data.id)
        if (!row) {
          row = { node: span('other'), dot: el('i', 'dot'), who: span('who'), what: span('what'), when: span('when') }
          row.node.append(row.dot, row.who, row.what, row.when)
          sessions.set(data.id, row)
        }
        jump(row.node, data.jump, hint)
        row.dot.style.background = row.when.style.color = data.color
        text(row.who, data.who)
        text(row.what, data.what)
        text(row.when, data.time)
        if (data.clock) live.push(put => put(row.when, data.clock()))
        return row.node
      })
      for (const id of sessions.keys()) if (!keep.has(id)) sessions.delete(id)
      if (more) {
        text(others.rest, more)
        nodes.push(others.rest)
      }
      arrange(others.node, nodes)
      return others.node
    }

    function widgetLines(rows, sprite, live) {
      if (!rows.length) {
        tiles.clear()
        widgets = null
        return null
      }
      widgets ||= span('wlist')
      const keep = new Set()
      const nodes = []
      for (const data of rows) {
        keep.add(data.id)
        let tile = tiles.get(data.id)
        if (!tile) {
          tile = { row: span(data.className) }
          tile.row.dataset.widget = data.id
          tiles.set(data.id, tile)
        }
        const row = tile.row
        if (row.className !== data.className) row.className = data.className
        // 只比较 WCards 已转义的实际输出。插件附带的历史点或详情未显示时无需拆掉节点。
        if (tile.html !== data.html || tile.sprite !== sprite) {
          tile.html = data.html
          row.innerHTML = data.html
          fillHer(row, 14)
          tile.value = row.querySelector('.wv')
        }
        text(tile.value, data.value)
        nodes.push(row)
        if (data.card) {
          if (!tile.card) {
            tile.card = span('icard')
            tile.card.dataset.card = data.id
            if (data.delay == null) tile.card.classList.add('still')
            else tile.card.style.animationDelay = `-${data.delay}ms`
          }
          if (tile.content !== data.card || tile.sprite !== sprite) {
            tile.content = data.card
            tile.card.innerHTML = data.card
            fillHer(tile.card, 22)
          }
          tile.card.style.setProperty('--c', data.color)
          nodes.push(tile.card)
        } else {
          tile.card = null
          tile.content = null
        }
        tile.sprite = sprite
        if (data.read) {
          const value = tile.value
          const worked = tile.card?.querySelector('[data-worked]')
          live.push(put => {
            const reading = data.read()
            put(value, reading.value)
            if (worked) put(worked, reading.time || '—')
          })
        }
      }
      for (const id of tiles.keys()) if (!keep.has(id)) tiles.delete(id)
      arrange(widgets, nodes)
      return widgets
    }

    function draw(data, live) {
      if (clearTimer) {
        clearTimeout(clearTimer)
        clearTimer = 0
        lines.scrollTop = 0
      }
      lines ||= span('lines')
      if (data.photo == null) portrait = null
      else if (portrait?.key !== data.photo) portrait = { key: data.photo, node: stillHer(48) }
      const nodes = []
      if (data.main) nodes.push(mainLine(data.main, data.jumpHint, live))
      else {
        primary = null
        nodes.push(...data.header)
      }
      const other = otherLines(data.others, data.more, data.jumpHint, live)
      const list = widgetLines(data.widgets, data.sprite, live)
      if (other) nodes.push(other)
      if (list) nodes.push(list)
      if (data.footer) nodes.push(data.footer)
      arrange(lines, nodes)
      lines.style.maxHeight = data.maxHeight
      arrange(expanded, portrait ? [portrait.node, lines] : [lines])
      expanded.classList.toggle('has-card', data.widgets.some(w => w.card))
      expanded.style.minHeight = data.minHeight
      expanded.classList.toggle('scrolls', lines.scrollHeight > lines.clientHeight + 1)
    }

    // 只有主动展开时才把卡片滚进视野。后续读数变化沿用用户当前的滚动位置。
    function revealCard() {
      const list = lines
      requestAnimationFrame(() => {
        if (list !== lines || clearTimer) return
        const card = list?.querySelector('.icard')
        if (!card || list.scrollHeight <= list.clientHeight + 1) return
        const below = card.getBoundingClientRect().top + card.offsetHeight + 4 - list.getBoundingClientRect().bottom
        if (below > 1) list.scrollTop += below
      })
    }

    return { draw, hide, revealCard }
  }

  root.ExpandedView = { mount }
})(window)
