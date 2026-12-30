const { AbstractInputSuggest, MarkdownRenderChild, MarkdownView, Notice, Plugin } = require('obsidian')

const EFFORTS = ['easy', 'steady', 'deep']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const AUDIO = ['mp3', 'm4a', 'wav', 'ogg', 'flac', 'opus', '3gp']
const VIDEO = ['mp4', 'webm', 'ogv', 'mov', 'mkv']
// The triangle is centered by its weight, not its box, so it looks centered in the circle.
const ICONS = { play: 'M8.5 5.5v13L19 12z', pause: 'M7 6h3.5v12H7zM13.5 6H17v12h-3.5z', open: 'M7 17L17 7M9 7h8v8', remove: 'M6 6l12 12M18 6L6 18' }
const PAGE = '```meditation\nMeditation Log\n```\n'
const LOG = '## Library\n\n## Log\n'

function parseMinutes(text) {
  const minutes = /^\d+$/.test(text) ? Number(text) : 0
  return minutes >= 1 && minutes <= 1440 ? minutes : null
}

function isRealDate(text) {
  const [, y, m, d] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text) ?? []
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === Number(d)
}

function isHttps(text) {
  try { return new URL(text).protocol === 'https:' } catch { return false }
}

function parseItem(raw, line) {
  const [, link, , length] = /^\s*[-*+]\s+(.+?)(\s*\|\s*(\S*)\s*min)?\s*$/.exec(raw)
  const minutes = length === undefined ? null : parseMinutes(length)
  if (length !== undefined && !minutes) return null

  const file = /^\[\[([^\]|]+)(?:\|([^\]]*))?\]\]$/.exec(link)
  if (file) {
    const target = file[1].trim()
    const name = file[2]?.trim() || target.split('/').pop().replace(/\.\w+$/, '')
    return { raw, line, name, target, kind: 'vault', minutes }
  }
  const web = /^\[([^\]]*)\]\((\S+)\)$/.exec(link)
  if (!web || !isHttps(web[2])) return null
  return { raw, line, name: web[1].trim() || web[2], target: web[2], kind: 'link', minutes }
}

function parseSession(cells) {
  if (cells.length !== 4) return null
  const [date, min, effortText, name] = cells
  const minutes = parseMinutes(min), effort = effortText.toLowerCase()
  return isRealDate(date) && minutes && EFFORTS.includes(effort) ? { date, minutes, effort, name } : null
}

function splitRow(row) {
  // Hide escaped pipes while splitting; lookbehind would break older iPhones.
  return row.trim().replaceAll('\\|', '\0').replace(/^\|/, '').replace(/\|$/, '')
    .split('|').map(cell => cell.replaceAll('\0', '|').trim())
}

function headingName(line) {
  return /^#{1,6}\s+(.*?)[\s#]*$/.exec(line)?.[1].toLowerCase()
}

const isListItem = line => /^\s*[-*+]\s+\S/.test(line)
const isTableRow = line => line.trim().startsWith('|')

function parseNote(text) {
  const note = { library: [], sessions: [], skipped: 0 }
  let section = ''
  text.split(/\r?\n/).forEach((raw, line) => {
    const heading = headingName(raw)
    if (heading !== undefined) {
      section = heading
    } else if (section === 'library' && isListItem(raw)) {
      const item = parseItem(raw, line)
      item ? note.library.push(item) : note.skipped++
    } else if (section === 'log' && isTableRow(raw)) {
      const cells = splitRow(raw)
      if (cells[0].toLowerCase() === 'date' || cells.every(cell => /^:?-+:?$/.test(cell))) return
      const session = parseSession(cells)
      session ? note.sessions.push(session) : note.skipped++
    }
  })
  return note
}

// Lines keep their own endings, so joining them gives back the exact note.
const splitLines = text => text.match(/[^\n]*\n|[^\n]+$/g) ?? []

function insertLines(lines, at, added) {
  const eol = lines[0]?.endsWith('\r\n') ? '\r\n' : '\n'
  const endings = added.map(() => eol)
  if (at > 0 && !lines[at - 1].endsWith('\n')) {
    lines[at - 1] += eol
    endings[endings.length - 1] = ''
  } else if (!lines.length) {
    endings[endings.length - 1] = ''
  }
  lines.splice(at, 0, ...added.map((line, i) => line + endings[i]))
  return lines.join('')
}

// The section runs from its heading up to, not including, the next heading.
function findSection(lines, name) {
  const start = lines.findIndex(line => headingName(line) === name)
  if (start < 0) return null
  const next = lines.findIndex((line, i) => i > start && headingName(line) !== undefined)
  return { start, end: next < 0 ? lines.length : next }
}

function addSection(lines, at, added) {
  const gap = at > 0 && lines[at - 1].trim() ? [''] : []
  return insertLines(lines, at, [...gap, ...added])
}

function addSession(text, { date, minutes, effort, name }) {
  const lines = splitLines(text)
  const row = `| ${date} | ${minutes} | ${effort} | ${name.replace(/\s+/g, ' ').trim().replaceAll('|', '\\|')} |`
  const table = ['| Date | Minutes | Effort | Session |', '|---|---|---|---|', row]
  const log = findSection(lines, 'log')
  if (!log) return addSection(lines, lines.length, ['## Log', '', ...table])

  let at = lines.findIndex((line, i) => i > log.start && i < log.end && isTableRow(line))
  if (at >= 0) {
    while (at < log.end && isTableRow(lines[at])) at++
    return insertLines(lines, at, [row])
  }
  at = log.end
  while (!lines[at - 1].trim()) at--
  return addSection(lines, at, table)
}

function libraryLine({ kind, target, name, minutes }) {
  const label = name.replace(/[[\]|\\\s]+/g, ' ').trim()
  const link = kind === 'vault' ? `[[${target}|${label}]]` : `[${label}](${target})`
  return `- ${link}${minutes ? ` | ${minutes} min` : ''}`
}

function addLibraryLine(text, raw, line) {
  const lines = splitLines(text)
  const library = findSection(lines, 'library')
  if (!library) {
    const log = findSection(lines, 'log')
    return log ? addSection(lines, log.start, ['## Library', raw, '']) : addSection(lines, lines.length, ['## Library', raw])
  }
  if (line <= lines.length) {
    const above = lines.slice(0, line).findLast(other => headingName(other) !== undefined)
    if (above && headingName(above) === 'library') return insertLines(lines, line, [raw])
  }
  let at = library.end
  while (at > library.start + 1 && !isListItem(lines[at - 1])) at--
  return insertLines(lines, at, [raw])
}

function removeLibraryLine(text, item) {
  const same = parseNote(text).library.filter(other => other.raw === item.raw)
  const found = same.find(other => other.line === item.line) ?? (same.length === 1 ? same[0] : null)
  if (!found) return null
  const lines = splitLines(text)
  lines.splice(found.line, 1)
  return lines.join('')
}

const dateText = (year, month, day) =>
  `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`

const isoDate = date => dateText(date.getFullYear(), date.getMonth(), date.getDate())

function dayTotals(sessions) {
  const days = new Map()
  for (const { date, minutes, effort } of sessions) {
    const day = days.get(date) ?? { minutes: 0, effort }
    const deeper = EFFORTS.indexOf(effort) > EFFORTS.indexOf(day.effort)
    days.set(date, { minutes: day.minutes + minutes, effort: deeper ? effort : day.effort })
  }
  return days
}

function periodStats(days, prefix) {
  const found = [...days].filter(([date]) => date.startsWith(prefix))
  const minutes = found.reduce((sum, [, day]) => sum + day.minutes, 0)
  return { minutes, days: found.length, average: found.length ? Math.round(minutes / found.length) : 0 }
}

// Percent of the ring's width.
function circleSize(minutes) {
  if (!minutes) return 0
  return minutes < 10 ? 38 : minutes < 20 ? 58 : minutes < 30 ? 78 : 100
}

function monthDays(year, month) {
  const count = new Date(year, month + 1, 0).getDate()
  return {
    offset: (new Date(year, month, 1).getDay() + 6) % 7,
    dates: Array.from({ length: count }, (_, i) => dateText(year, month, i + 1)),
  }
}

// The clock rules out skipping ahead; the media position rules out pauses and sleep.
function playedMs(prev, next) {
  const advanced = (next.pos - prev.pos) * 1000 / next.rate
  return Math.max(0, Math.min(next.at - prev.at, advanced)) || 0
}

const capital = word => word[0].toUpperCase() + word.slice(1)

function drawCircle(parent, minutes, effort) {
  const fill = parent.createSpan({ cls: 'mc-ring' }).createSpan({ cls: `mc-fill mc-${effort}` })
  fill.style.width = fill.style.height = `${circleSize(minutes)}%`
}

const isMedia = file => AUDIO.includes(file?.extension) || VIDEO.includes(file?.extension)

function drawIcon(button, name) {
  const svg = button.createSvg('svg', { cls: `mc-icon-${name}`, attr: { viewBox: '0 0 24 24', 'aria-hidden': 'true' } })
  svg.createSvg('path', { attr: { d: ICONS[name] } })
}

class MediaSuggest extends AbstractInputSuggest {
  constructor(app, input, onChoose) {
    super(app, input)
    this.input = input
    this.onChoose = onChoose
  }

  getSuggestions(query) {
    const text = query.trim().toLowerCase()
    return this.app.vault.getFiles()
      .filter(file => isMedia(file) && file.path.toLowerCase().includes(text) && file.path.toLowerCase() !== text)
      .sort((a, b) => a.path.localeCompare(b.path))
  }

  renderSuggestion(file, el) {
    el.setText(file.name)
    if (file.parent.path !== '/') el.createSpan({ cls: 'mc-soft', text: ` in ${file.parent.path}` })
  }

  selectSuggestion(file) {
    this.input.value = file.path
    this.close()
    this.onChoose(file)
  }
}

class Tracker extends MarkdownRenderChild {
  constructor(containerEl, plugin, file) {
    super(containerEl)
    this.plugin = plugin
    this.app = plugin.app
    // The note with the library and log. The file object keeps its path up to date when the note is renamed.
    this.file = file
    this.days = new Map()
    this.rows = []
    this.row = null // the library row whose session is playing or waiting to be saved
    this.active = null // what is playing now
    this.live = null // today's minutes that are not saved yet
    this.draft = null // reads the open session form
    this.view = 'year'
    this.year = new Date().getFullYear()
    this.month = new Date().getMonth()
    this.today = this.focusDate = isoDate(new Date())
  }

  onload() {
    const root = this.containerEl
    root.addClass('mc')
    const record = root.createEl('button', { cls: 'mc-button mc-main', text: 'Record meditation' })
    this.manualEl = root.createDiv()
    record.onclick = () => {
      if (this.active) new Notice('Finish the session that is playing first.')
      else this.openForm({ name: 'Own practice', minutes: 10, date: isoDate(new Date()) }, this.manualEl, record)
    }

    const head = root.createDiv({ cls: 'mc-bar mc-split' })
    head.createEl('h2', { text: 'Library' })
    this.addEl = head.createEl('button', { cls: 'mc-button', text: 'Add audio or video' })
    const adding = root.createDiv()
    this.addEl.onclick = () => this.openLibraryForm(adding)
    this.libraryEl = root.createDiv()
    this.emptyEl = root.createDiv({ cls: 'mc-soft' })
    this.noticeEl = root.createDiv({ cls: 'mc-bar mc-notice mc-soft', attr: { 'aria-live': 'polite' } })

    const bar = root.createDiv({ cls: 'mc-bar mc-split' })
    this.totalsEl = bar.createDiv({ cls: 'mc-totals' })
    const views = bar.createDiv({ cls: 'mc-bar' })
    this.viewButtons = ['year', 'month'].map(view => {
      const button = views.createEl('button', { cls: 'mc-button', text: capital(view) })
      button.onclick = () => { this.view = view; this.drawCharts() }
      return [view, button]
    })

    const nav = root.createDiv({ cls: 'mc-bar' })
    this.backEl = nav.createEl('button', { cls: 'mc-button', text: '‹' })
    this.periodEl = nav.createSpan({ cls: 'mc-period' })
    this.forwardEl = nav.createEl('button', { cls: 'mc-button', text: '›' })
    this.backEl.onclick = () => this.move(-1)
    this.forwardEl.onclick = () => this.move(1)

    this.detailEl = root.createDiv({ cls: 'mc-detail mc-soft', text: 'Hover over a day to see its session.', attr: { 'aria-live': 'polite' } })
    this.plotEl = root.createDiv()
    const showDay = event => {
      const day = event.target.closest('.mc-day')
      if (day) this.detailEl.setText(day.ariaLabel)
    }
    this.plotEl.addEventListener('mouseover', showDay)
    this.plotEl.addEventListener('focusin', showDay)
    this.plotEl.addEventListener('keydown', event => this.moveFocus(event))
    this.drawLegend(root.createDiv({ cls: 'mc-bar mc-legend mc-soft' }))
    this.skippedEl = root.createDiv({ cls: 'mc-skipped mc-soft' })

    this.registerEvent(this.app.vault.on('modify', file => { if (file === this.file) this.refresh() }))
    for (const event of ['create', 'delete', 'rename']) {
      this.registerEvent(this.app.vault.on(event, file => { if (isMedia(file)) this.refresh() }))
    }
    this.registerInterval(window.setInterval(() => this.checkDay(), 60000))
    this.refresh()

    this.plugin.trackers.add(this)
    const observer = new IntersectionObserver(entries => {
      this.visible = entries[entries.length - 1].isIntersecting
      if (this.visible) this.offerPending()
      else if (this.isOtherMode()) this.suspend()
    })
    observer.observe(root)
    this.register(() => observer.disconnect())
  }

  onunload() {
    this.plugin.trackers.delete(this)
    this.suspend()
  }

  // Obsidian keeps a hidden copy of the page when a note switches between reading and editing.
  isOtherMode() {
    return !this.containerEl.isShown() && !!this.containerEl.closest('.workspace-leaf-content')?.isShown()
  }

  // A note left open overnight moves on to the new day, unless an older period is shown.
  checkDay() {
    const now = new Date(), today = isoDate(now)
    if (today === this.today) return
    const [year, month] = this.today.split('-').map(Number)
    if (this.year === year && (this.view === 'year' || this.month === month - 1)) {
      this.year = now.getFullYear()
      this.month = now.getMonth()
      this.focusDate = today
    }
    this.today = today
    this.drawCharts()
  }

  async refresh() {
    const { library, sessions, skipped } = parseNote(await this.app.vault.cachedRead(this.file))
    this.drawLibrary(library)
    this.days = dayTotals(sessions)
    this.skippedEl.setText(skipped ? `${skipped} ${skipped === 1 ? 'line' : 'lines'} in ${this.file.basename} could not be read.` : '')
    this.drawCharts()
  }

  // Every change to the note goes through here. Open editors are saved first,
  // so words typed a moment ago are not overwritten.
  async change(edit) {
    for (const { view } of this.app.workspace.getLeavesOfType('markdown')) {
      if (view instanceof MarkdownView && view.file === this.file) await view.save()
    }
    await this.app.vault.process(this.file, edit)
    await this.refresh()
  }

  findFile(target) {
    return this.app.metadataCache.getFirstLinkpathDest(target, this.file.path)
  }

  // Rows that have not changed stay where they are: moving a playing video restarts it.
  drawLibrary(items) {
    const old = this.rows
    this.rows = items.map(item => {
      const file = item.kind === 'vault' ? this.findFile(item.target) : null
      const key = `${item.raw}\n${file?.path}`
      const at = old.findIndex(row => row.key === key)
      if (at < 0) return this.drawItem(item, file, key)
      const [row] = old.splice(at, 1)
      row.item.line = item.line
      return row
    })
    // The row in use stays until its session is saved or discarded, even if its line is gone.
    const held = old.find(row => row === this.row)
    old.forEach(row => { if (row !== held) row.el.remove() })
    this.rows.forEach(({ el }, i) => {
      if (this.libraryEl.children[i] !== el) this.libraryEl.insertBefore(el, this.libraryEl.children[i] ?? null)
    })
    if (held) this.rows.push(held)
    this.emptyEl.setText(items.length ? '' : 'Nothing here yet. Add a file from your vault, or a link.')
  }

  drawItem(item, file, key) {
    const outer = createDiv()
    const el = outer.createDiv({ cls: 'mc-item' })
    const row = { key, item, file, el: outer, slotEl: outer.createDiv() }
    const link = item.kind === 'link'
    if (link || isMedia(file)) {
      row.playEl = el.createEl('button', { cls: 'mc-play' })
      row.playEl.onclick = () => this.start(row)
      this.setPlayButton(row, link ? 'open' : 'play')
    }
    const source = link ? new URL(item.target).hostname.replace(/^www\./, '')
      : !file ? 'File not found'
        : AUDIO.includes(file.extension) ? 'Audio' : VIDEO.includes(file.extension) ? 'Video' : 'Not an audio or video file'
    const name = el.createDiv({ cls: 'mc-name', text: item.name })
    row.about = item.minutes ? `${source}, ${item.minutes} min` : source
    row.aboutEl = name.createDiv({ cls: 'mc-soft', text: row.about })
    row.finishEl = el.createEl('button', { cls: 'mc-button', text: 'Finish' })
    row.finishEl.onclick = () => this.finish()
    row.finishEl.hide()
    const remove = row.removeEl = el.createEl('button', { cls: 'mc-remove', attr: { 'aria-label': `Remove ${item.name}` } })
    drawIcon(remove, 'remove')
    remove.onclick = () => this.removeItem(item, remove)
    return row
  }

  setPlayButton({ playEl, item }, action) {
    playEl.empty()
    drawIcon(playEl, action)
    playEl.ariaLabel = `${capital(action)} ${item.name}`
  }

  start(row) {
    const { item, file } = row
    if (this.formEl) {
      new Notice('Save or discard the open session first.')
      return this.formEl.querySelector('input').focus()
    }
    if (this.active) {
      const { media } = this.active
      if (this.row === row) return media.paused ? this.resume(media) : media.pause()
      this.finish()
      if (this.formEl) return
    }
    const date = isoDate(new Date())
    this.row = row
    row.removeEl.hide()
    if (item.kind === 'link') {
      window.open(item.target, '_blank', 'noopener')
      return this.openForm({ name: item.name, minutes: item.minutes ?? 10, date }, row.slotEl, row.playEl, 'Opened outside Obsidian. Save when you come back.')
    }

    const media = row.slotEl.createEl(VIDEO.includes(file.extension) ? 'video' : 'audio', { cls: 'mc-player', attr: { controls: '' } })
    const active = this.active = { media, date, ms: 0, last: { at: Date.now(), pos: 0, rate: 1 } }
    active.timer = window.setInterval(() => this.sample(), 1000)
    row.finishEl.show()
    // Media events arrive late, sometimes after this session has already ended.
    const on = (event, handle) => media.addEventListener(event, () => { if (this.active === active) handle() })
    on('playing', () => { this.sample(); this.setPlayButton(row, 'pause') })
    on('timeupdate', () => this.sample())
    on('pause', () => { this.sample(); this.setPlayButton(row, 'play') })
    on('ended', () => this.finish())
    on('error', () => { new Notice(`Could not play ${file.name}.`); this.finish() })
    media.src = this.app.vault.getResourcePath(file)
    this.resume(media)
  }

  // A file that cannot play also fires an error event, which is where it is reported.
  resume(media) {
    media.play().catch(() => {})
  }

  // Adds the time played since the last look.
  sample() {
    const { media, date, last } = this.active
    const next = { at: Date.now(), pos: media.currentTime, rate: media.playbackRate }
    this.active.ms += playedMs(last, next)
    this.active.last = next
    if (!this.active.ms) return
    const minutes = Math.max(1, Math.round(this.active.ms / 60000))
    if (this.live?.minutes === minutes) return
    this.live = { date, minutes }
    const { item, aboutEl } = this.row
    aboutEl.setText(item.minutes ? `${minutes} of ${item.minutes} min` : `${minutes} min`)
    this.drawCharts()
  }

  // Closes the player and returns the session to save, or null if nothing was played.
  stop() {
    this.sample()
    const { media, date, timer } = this.active
    this.active = null
    window.clearInterval(timer)
    media.pause()
    media.removeAttribute('src')
    media.load()
    media.remove()
    this.row.finishEl.hide()
    this.setPlayButton(this.row, 'play')
    return this.live && { name: this.row.item.name, minutes: this.live.minutes, date }
  }

  finish() {
    // Only take the keyboard if it is already here: the user may be typing elsewhere.
    const here = this.containerEl.contains(this.containerEl.ownerDocument.activeElement)
    const session = this.stop()
    if (session) this.openForm(session, this.row.slotEl, here ? this.row.playEl : null)
    else this.clearSession()
  }

  clearSession() {
    this.formEl?.remove()
    this.formEl = this.draft = this.live = null
    if (this.row) {
      this.row.aboutEl.setText(this.row.about)
      this.row.removeEl.show()
      this.row = null
    }
    this.refresh()
  }

  // Keeps an unsaved session for when the note is shown again.
  suspend() {
    const session = this.active ? this.stop() : this.draft?.()
    if (!session && !this.row) return
    this.clearSession()
    if (!session) return
    this.plugin.pending.set(this.file, session)
    for (const other of this.plugin.trackers) if (other !== this) other.offerPending()
  }

  offerPending() {
    const session = this.plugin.pending.get(this.file)
    if (!session || !this.visible || this.active || this.formEl) return
    this.plugin.pending.delete(this.file)
    this.openForm(session, this.manualEl, null, `Not saved yet: ${session.name}`)
  }

  async removeItem(item, button) {
    button.disabled = true
    let line = null
    try {
      await this.change(text => {
        const next = removeLibraryLine(text, item)
        line = next === null ? null : item.line
        return next ?? text
      })
    } catch (error) {
      button.disabled = false
      return this.noticeEl.setText(`Could not remove: ${error.message}`)
    }
    if (line === null) {
      button.disabled = false
      return this.noticeEl.setText('That line has changed, so nothing was removed.')
    }
    this.noticeEl.setText(`Removed ${item.name} from the library.`)
    const undo = this.noticeEl.createEl('button', { cls: 'mc-button', text: 'Undo' })
    undo.onclick = async () => {
      undo.disabled = true
      try {
        await this.change(text => addLibraryLine(text, item.raw, line))
        this.noticeEl.empty()
        this.addEl.focus()
      } catch (error) {
        this.noticeEl.setText(`Could not undo: ${error.message}`)
        this.noticeEl.append(undo)
        undo.disabled = false
      }
    }
    undo.focus()
  }

  openLibraryForm(parent) {
    if (this.libraryForm) return void this.libraryForm.querySelector('input').focus()
    const form = this.libraryForm = parent.createEl('form', { cls: 'mc-form mc-library-form' })
    form.noValidate = true
    const field = (text, attr) => form.createEl('label', { text }).createEl('input', { attr })
    const source = field('Link or file in your vault', { type: 'text', autocomplete: 'off', placeholder: 'Paste a link or choose a file' })
    const name = field('Name', { type: 'text', autocomplete: 'off' })
    const length = field('Length in minutes', { type: 'number', min: 1, max: 1440, step: 1, placeholder: 'Optional' })
    const problem = form.createDiv({ cls: 'mc-problem', attr: { 'aria-live': 'polite' } })
    const actions = form.createDiv({ cls: 'mc-bar' })
    const save = actions.createEl('button', { cls: 'mc-button mc-main', text: 'Add to library', attr: { type: 'submit' } })
    const cancel = actions.createEl('button', { cls: 'mc-button', text: 'Cancel', attr: { type: 'button' } })

    const suggest = new MediaSuggest(this.app, source, file => {
      name.value = file.basename
      length.value = ''
      this.readLength(file, minutes => {
        if (source.value === file.path && !length.value) length.value = String(minutes)
      })
      name.focus()
    })
    const close = () => {
      suggest.close()
      form.remove()
      this.libraryForm = null
      this.addEl.focus()
    }
    const refuse = (message, input) => { problem.setText(message); input.focus() }
    this.register(() => suggest.close())
    cancel.onclick = close
    form.onsubmit = async event => {
      event.preventDefault()
      const address = source.value.trim(), label = name.value.trim(), minutes = parseMinutes(length.value.trim())
      const link = isHttps(address)
      const file = link || !address ? null : this.app.vault.getAbstractFileByPath(address) ?? this.findFile(address)
      if (!link && !isMedia(file)) return refuse('Use an https link, or an audio or video file from your vault.', source)
      if (file && /[[\]|#^]/.test(file.path)) return refuse('Rename this file first: links cannot contain [ ] | # or ^.', source)
      if (!label) return refuse('Enter a name.', name)
      if (!minutes && (length.value || length.validity.badInput)) return refuse('Enter whole minutes from 1 to 1440, or leave the length empty.', length)
      const target = link ? new URL(address).href : this.app.metadataCache.fileToLinktext(file, this.file.path)
      save.disabled = true
      try {
        await this.change(text => addLibraryLine(text, libraryLine({ kind: link ? 'link' : 'vault', target, name: label, minutes })))
        this.noticeEl.empty()
        close()
      } catch (error) {
        problem.setText(`Could not save: ${error.message}`)
        save.disabled = false
      }
    }
    source.focus()
  }

  // A file that cannot be read just leaves the length for the user to type.
  readLength(file, done) {
    const media = createEl('video')
    media.preload = 'metadata'
    media.onloadedmetadata = () => {
      if (Number.isFinite(media.duration)) done(Math.max(1, Math.round(media.duration / 60)))
      media.removeAttribute('src')
      media.load()
    }
    media.src = this.app.vault.getResourcePath(file)
  }

  openForm({ name, minutes, date, effort = 'steady' }, parent, returnFocus, note) {
    if (this.formEl) return void this.formEl.querySelector('input').focus()
    const form = this.formEl = parent.createEl('form', { cls: 'mc-form' })
    if (note) form.createDiv({ cls: 'mc-soft', text: note })
    form.createDiv({ text: 'How did it feel?' })
    const choices = form.createDiv({ cls: 'mc-bar' })
    const buttons = EFFORTS.map(value => {
      const button = choices.createEl('button', { cls: 'mc-button', attr: { type: 'button' } })
      button.createSpan({ cls: `mc-dot mc-${value}` })
      button.appendText(capital(value))
      button.onclick = () => { effort = value; mark() }
      return button
    })
    const mark = () => buttons.forEach((button, i) => { button.ariaPressed = String(EFFORTS[i] === effort) })
    mark()
    const label = choices.createEl('label')
    const input = label.createEl('input', { type: 'number', attr: { min: 1, max: 1440, step: 1 } })
    input.value = String(minutes)
    label.appendText(' min')
    const draft = this.draft = () => ({ name, minutes: parseMinutes(input.value.trim()) ?? minutes, date, effort })
    const problem = form.createDiv({ cls: 'mc-problem', attr: { 'aria-live': 'polite' } })
    const actions = form.createDiv({ cls: 'mc-bar' })
    const save = actions.createEl('button', { cls: 'mc-button mc-main', text: 'Save session', attr: { type: 'submit' } })
    const discard = actions.createEl('button', { cls: 'mc-button', text: 'Discard', attr: { type: 'button' } })

    const close = message => {
      this.clearSession()
      this.detailEl.setText(message)
      returnFocus?.focus()
    }
    form.noValidate = true
    discard.onclick = () => close('Session discarded.')
    form.onsubmit = async event => {
      event.preventDefault()
      const played = parseMinutes(input.value.trim())
      if (!played) {
        problem.setText('Enter whole minutes from 1 to 1440.')
        return input.focus()
      }
      save.disabled = true
      // From here the session is in the note, so it must not be counted or offered twice.
      const { live } = this
      this.draft = this.live = null
      try {
        await this.change(text => addSession(text, { date, minutes: played, effort, name }))
        close(`Saved ${played} min, ${effort}.`)
      } catch (error) {
        problem.setText(`Could not save: ${error.message}`)
        save.disabled = false
        this.draft = draft
        this.live = live
        this.drawCharts()
      }
    }
    if (returnFocus) buttons[EFFORTS.indexOf(effort)].focus()
  }

  // The earliest and latest period the arrows can reach, as a count of months.
  limits() {
    const now = new Date()
    const first = Math.min(now.getFullYear(), ...[...this.days.keys()].map(date => Number(date.slice(0, 4))))
    return [first * 12, now.getFullYear() * 12 + now.getMonth()]
  }

  canMove(step) {
    const [first, last] = this.limits()
    if (this.view === 'year') return this.year + step >= first / 12 && this.year + step <= Math.floor(last / 12)
    const next = this.year * 12 + this.month + step
    return next >= first && next <= last
  }

  move(step) {
    if (!this.canMove(step)) return
    const next = this.view === 'year' ? (this.year + step) * 12 + this.month : this.year * 12 + this.month + step
    this.year = Math.floor(next / 12)
    this.month = Math.min(next, this.limits()[1]) % 12
    this.drawCharts()
  }

  moveFocus(event) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key]
    if (!step) return
    event.preventDefault()
    const days = [...this.plotEl.querySelectorAll('.mc-day')]
    const next = days[days.indexOf(event.target) + step]
    if (!next) return
    event.target.tabIndex = -1
    next.tabIndex = 0
    this.focusDate = next.dataset.date
    next.focus()
    this.detailEl.setText(next.ariaLabel)
  }

  drawCharts() {
    const inYear = this.view === 'year'
    const prefix = inYear ? String(this.year) : dateText(this.year, this.month, 1).slice(0, 7)
    const { minutes, days, average } = periodStats(this.days, prefix)
    this.totalsEl.empty()
    this.totalsEl.createEl('strong', { text: `${Math.floor(minutes / 60)} h ${minutes % 60} min` })
    this.totalsEl.createSpan({ cls: 'mc-soft', text: `${days} ${days === 1 ? 'day' : 'days'}, ${average} min on average` })
    for (const [view, button] of this.viewButtons) button.ariaPressed = String(view === this.view)
    this.periodEl.setText(inYear ? prefix : `${MONTHS[this.month]} ${this.year}`)
    this.backEl.ariaLabel = `Previous ${this.view}`
    this.forwardEl.ariaLabel = `Next ${this.view}`
    this.backEl.ariaDisabled = String(!this.canMove(-1))
    this.forwardEl.ariaDisabled = String(!this.canMove(1))

    const hadFocus = this.plotEl.contains(this.plotEl.ownerDocument.activeElement)
    if (!this.focusDate.startsWith(prefix)) this.focusDate = dateText(this.year, inYear ? 0 : this.month, 1)
    this.plotEl.empty()
    this.plotEl.className = inYear ? 'mc-year' : 'mc-single'
    if (inYear) {
      MONTHS.forEach((name, month) => {
        const box = this.plotEl.createDiv({ cls: 'mc-month' })
        box.createDiv({ cls: 'mc-soft', text: name })
        this.drawMonth(box, month)
      })
    } else this.drawMonth(this.plotEl, this.month)
    if (hadFocus) this.plotEl.querySelector('[tabindex="0"]').focus()
  }

  drawMonth(parent, month) {
    const large = this.view === 'month'
    const today = isoDate(new Date())
    const grid = parent.createDiv({ cls: 'mc-days' })
    if (large) WEEKDAYS.forEach(name => grid.createSpan({ cls: 'mc-soft', text: name }))
    const { offset, dates } = monthDays(this.year, month)
    for (let i = 0; i < offset; i++) grid.createSpan()
    dates.forEach((date, i) => {
      const saved = this.days.get(date) ?? { minutes: 0, effort: 'steady' }
      const minutes = saved.minutes + (this.live?.date === date ? this.live.minutes : 0), { effort } = saved
      const day = grid.createEl('button', { cls: 'mc-day', attr: { 'data-date': date, tabindex: date === this.focusDate ? 0 : -1 } })
      day.toggleClass('mc-today', date === today)
      day.ariaLabel = `${i + 1} ${MONTHS[month]} ${this.year}: ${minutes ? `${minutes} min, ${effort}` : 'no session'}`
      if (large) day.createSpan({ cls: 'mc-soft', text: String(i + 1) })
      drawCircle(day, minutes, effort)
      if (large && minutes) day.createSpan({ text: `${minutes} min` })
    })
  }

  drawLegend(parent) {
    for (const [minutes, text] of [[5, 'under 10 min'], [10, '10 to 19'], [20, '20 to 29'], [30, '30 or more']]) {
      const key = parent.createSpan()
      drawCircle(key, minutes, 'steady')
      key.appendText(text)
    }
    for (const effort of EFFORTS) {
      const key = parent.createSpan()
      key.createSpan({ cls: `mc-dot mc-${effort}` })
      key.appendText(effort)
    }
  }
}

class MeditationCircles extends Plugin {
  onload() {
    this.trackers = new Set()
    this.pending = new Map() // unsaved sessions by note, until Obsidian closes
    this.register(() => [...this.trackers].forEach(tracker => tracker.unload()))
    this.registerMarkdownCodeBlockProcessor('meditation', (source, el, context) => this.draw(source, el, context))
    this.addCommand({ id: 'create-note', name: 'Create meditation note', callback: () => this.createNote() })
    this.addRibbonIcon('circle-dot', 'Open Meditation Circles', () => this.createNote())
  }

  // The block can name the note that holds the library and log. Without a name, it is the note it sits in.
  draw(source, el, context) {
    const name = source.trim()
    const findNote = () => {
      const file = name ? this.app.metadataCache.getFirstLinkpathDest(name, context.sourcePath) : this.app.vault.getAbstractFileByPath(context.sourcePath)
      // In a canvas card the source is the canvas file itself, and writing note text there would damage it.
      return file?.extension === 'md' ? file : null
    }
    const file = findNote()
    if (file) return context.addChild(new Tracker(el, this, file))
    if (!name) return el.setText('Put this block in a note to use it.')

    el.setText(`Could not find the note "${name}". Create it, or correct the name in this block.`)
    const waiting = new MarkdownRenderChild(el)
    const retry = () => {
      const found = !waiting.found && findNote()
      if (!found) return
      waiting.found = true
      el.empty()
      waiting.addChild(new Tracker(el, this, found))
    }
    for (const event of ['create', 'rename']) waiting.registerEvent(this.app.vault.on(event, retry))
    context.addChild(waiting)
  }

  // Opens the page, wherever it is in the vault, or makes it and its log the first time.
  async createNote() {
    const path = 'Meditation Circles.md', logPath = 'Meditation Log.md'
    const { vault, metadataCache, workspace } = this.app
    try {
      let file = metadataCache.getFirstLinkpathDest(path, '')
      if (!file) {
        if (!metadataCache.getFirstLinkpathDest(logPath, '')) await vault.create(logPath, LOG)
        file = await vault.create(path, PAGE)
      }
      await workspace.getLeaf(false).openFile(file)
    } catch (error) {
      new Notice(`Could not open ${path}: ${error.message}`)
    }
  }
}

MeditationCircles.core = {
  parseNote, addSession, libraryLine, addLibraryLine, removeLibraryLine,
  isoDate, dayTotals, periodStats, circleSize, monthDays, playedMs,
}
module.exports = MeditationCircles
