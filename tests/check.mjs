// Checks the plugin inside the real Obsidian app, only ever in test-vault.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const VAULT = path.join(ROOT, 'test-vault')
const CLI = process.env.OBSIDIAN_CLI ?? '/Applications/Obsidian.app/Contents/MacOS/obsidian-cli'
const stored = name => execFileSync('git', ['show', `:test-vault/${name}`], { cwd: ROOT, encoding: 'utf8' })
const PAGE = stored('Meditation Circles.md'), ORIGINAL = stored('Meditation Log.md')
// Move the sample sessions into this year, and never onto today.
const now = new Date()
const FIXTURE = ORIGINAL.replaceAll('2026-12-', `${now.getFullYear()}-${now.getMonth() === 0 ? '03' : '01'}-`)

// The command line tool sometimes never returns, so give up on a call after 3 seconds.
const cli = (...args) => {
  try {
    return execFileSync(CLI, ['vault=test-vault', ...args], { encoding: 'utf8', timeout: 3000, killSignal: 'SIGKILL' })
  } catch (error) {
    if (error.code === 'ETIMEDOUT') return null
    throw error
  }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// Runs a function inside Obsidian and returns its result. Refuses any other vault.
let calls = 0
async function run(fn, ...args) {
  const id = ++calls
  const code = `window.mcResult = null; (async () => {
    if (app.vault.adapter.basePath !== ${JSON.stringify(VAULT)}) throw new Error('wrong vault: ' + app.vault.getName())
    // Obsidian keeps a hidden copy for the other view mode, so use the visible one.
    const page = () => [...document.querySelectorAll('.workspace-leaf.mod-active .mc')].find(el => el.offsetWidth)
    const $ = s => page()?.querySelector(s)
    const $$ = s => [...page()?.querySelectorAll(s) ?? []]
    const button = text => $$('button').find(b => b.offsetWidth && b.textContent.trim() === text)
    const until = async test => { for (let i = 0; i < 100; i++) { const r = await test(); if (r) return r; await sleep(50) } throw new Error('timed out: ' + test) }
    const read = () => app.vault.adapter.read('Meditation Log.md')
    const type = (input, text) => { input.value = text; input.dispatchEvent(new Event('input', { bubbles: true })) }
    const suggestions = () => [...document.querySelectorAll('.suggestion-item')]
    const row = name => $$('.mc-item').find(el => el.querySelector('.mc-name').firstChild.textContent === name)
    const openLibraryForm = () => { button('Add audio or video').click(); return $$('.mc-library-form input') }
    const show = async (mode = 'preview') => {
      await app.workspace.getLeaf(false).setViewState({ type: 'markdown', active: true, state: { file: 'Meditation Circles.md', mode, source: false } })
      // With the cursor inside the block, Obsidian would show its source instead.
      if (mode === 'source') {
        const { editor } = app.workspace.activeLeaf.view
        editor.setCursor({ line: editor.lastLine(), ch: 0 })
      }
      await until(() => $('.mc-item'))
    }
    // Starts an item with the sound off, and waits until it is really playing.
    const play = async name => {
      ;(await until(() => row(name)?.querySelector('.mc-play'))).click()
      const media = await until(() => $('audio, video'))
      media.muted = true
      await until(() => media.currentTime > 0.2)
      return media
    }
    const minutes = () => $('.mc-form input')?.value
    const changed = before => until(async () => { const now = await read(); return now !== before && now })
    return (${fn})(...${JSON.stringify(args)})
  })().then(value => window.mcResult = { id: ${id}, value }, error => window.mcResult = { id: ${id}, error: String(error) }); 'started'`
  const first = cli('eval', `code=eval(decodeURIComponent("${encodeURIComponent(code)}"))`)
  if (first && !first.includes('started')) throw new Error(`Obsidian did not run the check: ${first.trim()}`)
  for (let i = 0; i < 80; i++) {
    const json = /\{.*\}/s.exec(cli('eval', 'code=JSON.stringify(window.mcResult)'))
    const result = json && JSON.parse(json[0])
    if (result?.id === id) {
      if (result.error) throw new Error(result.error)
      return result.value
    }
    await sleep(100)
  }
  throw new Error('no answer from Obsidian')
}

const reset = (mode = 'preview') => run(async (page, text, mode) => {
  await app.vault.adapter.write('Meditation Circles.md', page)
  await app.vault.adapter.write('Meditation Log.md', text)
  const leaf = app.workspace.getLeaf(false)
  await leaf.setViewState({ type: 'empty' })
  app.plugins.plugins['meditation-circles'].pending?.clear()
  await leaf.setViewState({ type: 'markdown', active: true, state: { file: 'Meditation Circles.md', mode, source: false } })
  await until(() => $('.mc-totals')?.textContent.includes('3 days'))
}, PAGE, FIXTURE, mode)

const checks = {
  'year view has 12 months': async () => await run(() => $$('.mc-month').length) === 12,

  'month view has a circle for every day': async () => await run(async () => {
    button('Month').click()
    const now = new Date()
    return $$('.mc-day').length === new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  }),

  'unreadable line is reported': () => run(() => $('.mc-skipped').textContent === '1 line in Meditation Log could not be read.'),

  'recording a session adds one row and grows today': () => run(async () => {
    const before = await read()
    button('Record meditation').click()
    $('input').value = '7'
    button('Deep').click()
    button('Save session').click()
    const after = await until(async () => { const now = await read(); return now !== before && now })
    await until(() => $('.mc-today .mc-fill').style.width === '38%')
    const lines = after.split('\n')
    const at = lines.findIndex(line => line.includes('| 7 | deep |'))
    lines.splice(at, 1)
    return lines.join('\n') === before
  }),

  'discard leaves the note alone': () => run(async () => {
    const before = await read()
    button('Record meditation').click()
    button('Discard').click()
    await sleep(300)
    return !$('.mc-form') && await read() === before
  }),

  'arrow keys move between days': () => run(() => {
    const from = $('.mc-day[tabindex="0"]')
    from.focus()
    from.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    return document.activeElement !== from && $$('.mc-day[tabindex="0"]').length === 1 &&
      $('.mc-detail').textContent === document.activeElement.ariaLabel
  }),

  'file field lists the media in the vault': () => run(async () => {
    const [source] = openLibraryForm()
    source.dispatchEvent(new FocusEvent('focus'))
    await until(() => suggestions().length === 2)
    const text = suggestions().map(el => el.textContent).join()
    return ['tone.mp3', 'pattern.mp4', 'Meditation Media'].every(part => text.includes(part))
  }),

  'choosing a file fills in the form and adds one line': () => run(async () => {
    const before = await read()
    const kept = $$('.mc-item')
    const [source, name, length] = openLibraryForm()
    type(source, 'ton')
    await until(() => suggestions().length === 1)
    suggestions()[0].click()
    await until(() => length.value)
    if (name.value !== 'tone' || length.value !== '1') return `${name.value}, ${length.value}`
    name.value = 'Evening tone'
    button('Add to library').click()
    const lines = (await changed(before)).split('\n')
    const at = lines.findIndex(line => line === '- [[tone.mp3|Evening tone]] | 1 min')
    lines.splice(at, 1)
    await until(() => row('Evening tone'))
    return at > 0 && lines.join('\n') === before && !$('.mc-library-form') && kept.every((el, i) => $$('.mc-item')[i] === el)
  }),

  'a link can be added without a length': () => run(async () => {
    const before = await read()
    const [source, name] = openLibraryForm()
    type(source, ' https://open.spotify.com/track/1 ')
    name.value = 'Rain'
    button('Add to library').click()
    const after = await changed(before)
    await until(() => row('Rain'))
    return after.includes('\n- [Rain](https://open.spotify.com/track/1)\n') && row('Rain').textContent.includes('open.spotify.com')
  }),

  'other files and unsafe links are refused': () => run(async () => {
    const before = await read()
    const [source, name] = openLibraryForm()
    name.value = 'Notes'
    for (const text of ['notes.txt', 'Meditation Circles.md', 'http://example.com', 'javascript:alert(1)', '']) {
      type(source, text)
      button('Add to library').click()
      if ($('.mc-library-form .mc-problem').textContent !== 'Use an https link, or an audio or video file from your vault.') return text
      $('.mc-library-form .mc-problem').textContent = ''
    }
    return await read() === before
  }),

  'remove then undo gives back the same note': () => run(async () => {
    const before = await read()
    const names = () => $$('.mc-name').map(el => el.firstChild.textContent).join()
    const shown = names()
    if ($$('.mc-remove').length !== 3) return 'expected 3 items'
    for (const { ariaLabel } of $$('.mc-remove')) {
      $(`.mc-remove[aria-label="${ariaLabel}"]`).click()
      await changed(before)
      await until(() => button('Undo') && $$('.mc-item').length === 2)
      button('Undo').click()
      await until(async () => await read() === before && names() === shown)
    }
    return !button('Undo')
  }),

  'a missing file says so and can be removed': () => run(async () => {
    const before = await read()
    await app.vault.adapter.write('Meditation Log.md', before.replace('## Library\n', '## Library\n- [[gone.mp3|<b>Gone</b>]] | 5 min\n'))
    const gone = await until(() => row('<b>Gone</b>'))
    if (!gone.textContent.includes('File not found') || gone.querySelector('.mc-play, b')) return 'wrong row'
    gone.querySelector('.mc-remove').click()
    await until(async () => await read() === before)
    return true
  }),

  'a file that disappears is noticed': () => run(async () => {
    const path = 'Meditation Media/passing.mp3'
    await app.vault.adapter.copy('Meditation Media/tone.mp3', path)
    try {
      await until(() => app.vault.getAbstractFileByPath(path))
      const before = await read()
      await app.vault.adapter.write('Meditation Log.md', before.replace('## Library\n', '## Library\n- [[passing.mp3]]\n'))
      await until(() => row('passing')?.querySelector('.mc-play'))
    } finally { await app.vault.adapter.remove(path) }
    return !!await until(() => row('passing').textContent.includes('File not found'))
  }),

  'audio plays, grows today and logs its minutes': () => run(async () => {
    const before = await read()
    const media = await play('Tone')
    if (row('Tone').querySelector('.mc-play').ariaLabel !== 'Pause Tone') return 'no pause button'
    await until(() => $('.mc-today .mc-fill').style.width === '38%')
    media.playbackRate = 4
    await until(() => minutes() === '1')
    if ($('audio')) return 'player still open'
    button('Save session').click()
    const lines = (await changed(before)).split('\n')
    const at = lines.findIndex(line => line.endsWith('| 1 | steady | Tone |'))
    lines.splice(at, 1)
    await until(() => !$('.mc-form'))
    return at > 0 && lines.join('\n') === before && row('Tone').querySelector('.mc-play').ariaLabel === 'Play Tone'
  }),

  'video plays to the end and can be discarded': () => run(async () => {
    const before = await read()
    const media = await play('Pattern')
    if (!media.matches('video') || !media.videoWidth) return 'no picture'
    media.playbackRate = 4
    await until(() => minutes() === '1')
    button('Discard').click()
    await sleep(200)
    return await read() === before && !$('.mc-form') && $('.mc-today .mc-fill').style.width === '0%'
  }),

  'pause, resume and finish early': () => run(async () => {
    const media = await play('Tone')
    const toggle = row('Tone').querySelector('.mc-play')
    if (row('Tone').querySelector('.mc-remove').offsetWidth) return 'can be removed while playing'
    toggle.click()
    await until(() => media.paused && toggle.ariaLabel === 'Play Tone')
    toggle.click()
    await until(() => !media.paused && toggle.ariaLabel === 'Pause Tone')
    button('Finish').click()
    return minutes() === '1' && media.paused && !!row('Tone').parentElement.querySelector('.mc-form')
  }),

  'starting another item first asks to finish this one': () => run(async () => {
    await play('Tone')
    row('Pattern').querySelector('.mc-play').click()
    if ($('audio, video') || minutes() !== '1') return 'no form'
    row('Pattern').querySelector('.mc-play').click()
    if ($('audio, video')) return 'started over an open form'
    button('Discard').click()
    await play('Pattern')
    return true
  }),

  'changing the library does not disturb what is playing': () => run(async () => {
    const media = await play('Tone')
    const before = await read()
    await app.vault.adapter.write('Meditation Log.md', before.replace('## Library\n', '## Library\n- [First](https://example.com)\n'))
    await until(() => row('First'))
    const at = media.currentTime
    await sleep(300)
    if ($('audio') !== media || media.paused || media.currentTime <= at) return 'disturbed'
    // Even when its own line goes, the session can still be finished.
    await app.vault.adapter.write('Meditation Log.md', before.replace(/- \[\[tone.*\n/, ''))
    await until(() => !row('First'))
    if ($('audio') !== media || media.paused) return 'stopped when its line went'
    button('Finish').click()
    button('Discard').click()
    return !!await until(() => !row('Tone'))
  }),

  'closing the note keeps the session for later': () => run(async () => {
    const media = await play('Tone')
    await app.workspace.getLeaf(false).setViewState({ type: 'empty' })
    if (!media.paused) return 'still playing'
    await show()
    await until(() => minutes() === '1' && $('.mc-form').textContent.includes('Tone'))
    // The form itself survives too, with what was filled in.
    $('.mc-form input').value = '12'
    button('Deep').click()
    await app.workspace.getLeaf(false).setViewState({ type: 'empty' })
    await show()
    await until(() => minutes() === '12' && button('Deep').ariaPressed === 'true')
    button('Discard').click()
    await app.workspace.getLeaf(false).setViewState({ type: 'empty' })
    await show()
    await sleep(300)
    return !$('.mc-form')
  }),

  'switching to editing keeps the session': () => run(async () => {
    const media = await play('Tone')
    await show('source')
    await until(() => minutes() === '1')
    return media.paused
  }),

  'scrolling far away while editing keeps the session': async () => {
    await run(async () => {
      const page = await app.vault.adapter.read('Meditation Circles.md')
      await app.vault.adapter.write('Meditation Circles.md', page + '\nLong text.\n'.repeat(400))
      await show('source')
      const { editor } = app.workspace.activeLeaf.view
      await until(() => editor.lineCount() > 400)
      window.mcMedia = await play('Tone')
      editor.scrollIntoView({ from: { line: 700, ch: 0 }, to: { line: 700, ch: 0 } }, true)
      await until(() => !window.mcMedia.isConnected)
    })
    return run(async () => {
      app.workspace.activeLeaf.view.editor.scrollTo(0, 0)
      // Obsidian brings the same player back, paused. It must carry on, not start over.
      await until(() => row('Tone')?.querySelector('.mc-play').ariaLabel === 'Play Tone' && $('audio') === window.mcMedia)
      const at = window.mcMedia.currentTime
      row('Tone').querySelector('.mc-play').click()
      await until(() => window.mcMedia.currentTime > at)
      button('Finish').click()
      return at > 0 && minutes() === '1'
    })
  },

  'a link opens once and offers its length': () => run(async () => {
    const before = await read()
    await app.vault.adapter.write('Meditation Log.md', before.replace('## Library\n', '## Library\n- [No length](https://example.com/a?b=1)\n'))
    await until(() => row('No length'))
    const opened = [], original = window.open
    window.open = (...args) => { opened.push(args[0]); return null }
    try {
      row('Link test').querySelector('.mc-play').click()
      if (minutes() !== '10') return 'wrong length'
      button('Discard').click()
      row('No length').querySelector('.mc-play').click()
      if (minutes() !== '10') return 'wrong default'
    } finally { window.open = original }
    const old = await read()
    button('Save session').click()
    const after = await changed(old)
    return opened.join() === 'https://www.youtube.com/watch?v=aqz-KE-bpKQ,https://example.com/a?b=1' &&
      after.split('\n').filter(line => line.endsWith('| 10 | steady | No length |')).length === 1
  }),

  'a file that cannot be played says so': () => run(async () => {
    const path = 'Meditation Media/broken.mp3'
    await app.vault.adapter.write(path, 'not audio')
    try {
      const before = await read()
      await until(() => app.vault.getAbstractFileByPath(path))
      await app.vault.adapter.write('Meditation Log.md', before.replace('## Library\n', '## Library\n- [[broken.mp3]]\n'))
      await until(() => row('broken')?.querySelector('.mc-play'))
      row('broken').querySelector('.mc-play').click()
      await until(() => [...document.querySelectorAll('.notice')].some(el => el.textContent.includes('Could not play broken.mp3')))
      return !$('audio') && !$('.mc-form') && row('broken').querySelector('.mc-play').ariaLabel === 'Play broken'
    } finally { await app.vault.adapter.remove(path) }
  }),

  'a canvas card cannot be written to': () => run(async () => {
    const path = 'card.canvas', card = '{"nodes":[],"edges":[]}'
    await app.vault.adapter.write(path, card)
    try {
      await until(() => app.vault.getAbstractFileByPath(path))
      const el = document.body.createDiv()
      try {
        const children = []
        app.plugins.plugins['meditation-circles'].draw('', el, { sourcePath: path, addChild: child => { children.push(child); child.load() } })
        await sleep(200)
        children.forEach(child => child.unload())
        return el.textContent === 'Put this block in a note to use it.' && !el.querySelector('button') && await app.vault.adapter.read(path) === card
      } finally { el.remove() }
    } finally { await app.vault.adapter.remove(path) }
  }),

  'a new day moves the outline': () => run(() => {
    const tracker = [...app.plugins.plugins['meditation-circles'].trackers].find(t => t.containerEl === page())
    const real = Date.now(), Original = Date
    const later = new Date(new Date().getFullYear() + 1, 0, 1, 8).getTime()
    window.Date = class extends Original { constructor(...args) { args.length ? super(...args) : super(later) } static now() { return later } }
    try { tracker.checkDay() } finally { window.Date = Original }
    return $('.mc-today').dataset.date === `${new Date(real).getFullYear() + 1}-01-01` && $('.mc-period').textContent === String(new Date(real).getFullYear() + 1)
  }),

  'capital file endings are recognised': () => run(async () => {
    const path = 'Meditation Media/LOUD.MP3'
    await app.vault.adapter.copy('Meditation Media/tone.mp3', path)
    try {
      await until(() => app.vault.getAbstractFileByPath(path))
      const [source] = openLibraryForm()
      type(source, 'loud')
      return !!await until(() => suggestions().length === 1)
    } finally { await app.vault.adapter.remove(path) }
  }),

  'a failed save keeps the form': () => run(async () => {
    const before = await read()
    button('Record meditation').click()
    $('.mc-form input').value = '23'
    button('Deep').click()
    app.vault.process = async () => { throw new Error('disk full') }
    try {
      button('Save session').click()
      await until(() => $('.mc-problem').textContent === 'Could not save: disk full')
    } finally { delete app.vault.process }
    if (minutes() !== '23' || button('Deep').ariaPressed !== 'true' || await read() !== before) return 'lost values'
    button('Save session').click()
    return (await changed(before)).includes('| 23 | deep | Own practice |')
  }),

  'deleting a note with an open session is quiet': () => run(async () => {
    const path = 'Passing.md', problems = []
    const note = event => problems.push(String(event.reason))
    window.addEventListener('unhandledrejection', note)
    try {
      const file = await app.vault.create(path, '```meditation\n```\n')
      await app.workspace.getLeaf(false).openFile(file, { state: { mode: 'preview' } })
      ;(await until(() => button('Record meditation'))).click()
      await app.vault.delete(file)
      await sleep(400)
      return problems.join() || true
    } finally { window.removeEventListener('unhandledrejection', note) }
  }),

  'the sidebar icon opens the note, also after it was moved': () => run(async () => {
    const path = 'Meditation Circles.md', moved = 'Meditation Media/Meditation Circles.md'
    const icon = () => document.querySelector('.side-dock-ribbon-action[aria-label="Open Meditation Circles"]')
    if (!icon()?.querySelector('svg')) return 'no icon'
    const file = app.vault.getAbstractFileByPath(path), leaf = app.workspace.getLeaf(false)
    const opens = async () => {
      await leaf.setViewState({ type: 'empty' })
      icon().click()
      await until(() => app.workspace.getActiveFile() === file)
    }
    await opens()
    await app.vault.rename(file, moved)
    try {
      await opens()
      return !app.vault.getAbstractFileByPath(path)
    } finally { if (!app.vault.getAbstractFileByPath(path)) await app.vault.rename(file, path) }
  }),

  'typing in the log just before saving keeps both': () => run(async () => {
    const pageLeaf = app.workspace.getLeaf(false), logLeaf = app.workspace.getLeaf('split')
    try {
      await logLeaf.openFile(app.vault.getAbstractFileByPath('Meditation Log.md'), { state: { mode: 'source' } })
      const { editor } = logLeaf.view
      await until(() => editor.getValue().includes('## Log'))
      editor.replaceRange('Just typed this.\n', { line: 0, ch: 0 })
      app.workspace.setActiveLeaf(pageLeaf)
      ;(await until(() => button('Record meditation'))).click()
      $('.mc-form input').value = '8'
      button('Save session').click()
      await until(async () => (await read()).includes('| 8 | steady |'))
      await sleep(2500)
      const text = await read()
      return text.includes('Just typed this.') && text.includes('| 8 | steady |') && editor.getValue() === text
    } finally { logLeaf.detach() }
  }),

  'an empty block keeps everything in one note': () => run(async () => {
    const path = 'Meditation Circles.md', log = await read()
    await app.workspace.getLeaf(false).setViewState({ type: 'empty' })
    await app.vault.adapter.write(path, '```meditation\n```\n\n' + log)
    await show('source')
    const { editor } = app.workspace.activeLeaf.view
    editor.focus()
    await until(() => $('.mc-totals')?.textContent.includes('3 days'))
    editor.replaceRange('Just typed this. ', { line: 2, ch: 0 })
    button('Record meditation').click()
    $('.mc-form input').value = '8'
    button('Save session').click()
    const text = await until(async () => { const now = await app.vault.adapter.read(path); return now.includes('| 8 | steady |') && now })
    return text.includes('Just typed this.') && await read() === log
  }),

  'a missing log note says so, and is picked up when it appears': () => run(async () => {
    const path = 'Meditation Circles.md', block = '```meditation\nOther log\n```\n'
    await app.workspace.getLeaf(false).setViewState({ type: 'empty' })
    await app.vault.adapter.write(path, block)
    await app.workspace.getLeaf(false).setViewState({ type: 'markdown', active: true, state: { file: path, mode: 'preview' } })
    await until(() => app.workspace.activeLeaf.view.containerEl.innerText.includes('Could not find the note "Other log"'))
    const file = await app.vault.create('Other log.md', '')
    try {
      ;(await until(() => button('Record meditation'))).click()
      button('Save session').click()
      const text = await until(async () => app.vault.adapter.read('Other log.md'))
      return text.startsWith('## Log') && text.includes('| 10 | steady | Own practice |') && await app.vault.adapter.read(path) === block
    } finally { await app.vault.delete(file) }
  }),

  'the first time, both notes are made': () => run(async () => {
    const names = ['Meditation Circles', 'Meditation Log'], files = names.map(name => app.vault.getAbstractFileByPath(name + '.md'))
    await app.workspace.getLeaf(false).setViewState({ type: 'empty' })
    for (const file of files) await app.vault.rename(file, 'kept ' + file.name)
    try {
      app.commands.executeCommandById('meditation-circles:create-note')
      await until(() => $('.mc-totals')?.textContent.includes('0 days') && button('Record meditation'))
      const [page, log] = await Promise.all(names.map(name => app.vault.adapter.read(name + '.md')))
      return page === '```meditation\nMeditation Log\n```\n' && log === '## Library\n\n## Log\n'
    } finally {
      await app.workspace.getLeaf(false).setViewState({ type: 'empty' })
      for (const [i, file] of files.entries()) {
        const made = app.vault.getAbstractFileByPath(names[i] + '.md')
        if (made) await app.vault.delete(made)
        await app.vault.rename(file, names[i] + '.md')
      }
    }
  }),

  'create command does not touch an existing note': () => run(async () => {
    const before = await read()
    app.commands.executeCommandById('meditation-circles:create-note')
    await sleep(500)
    return await read() === before
  }),
}

// Obsidian stops drawing while its window is covered, so keep it going during the checks.
const keepDrawing = on => run(on => {
  require('electron').remote.getCurrentWebContents().setBackgroundThrottling(!on)
}, on)

let failed = 0
try {
  await keepDrawing(true)
  const target = path.join(VAULT, '.obsidian/plugins/meditation-circles')
  mkdirSync(target, { recursive: true })
  for (const file of ['manifest.json', 'main.js', 'styles.css']) copyFileSync(path.join(ROOT, file), path.join(target, file))
  await run(async () => {
    if (!app.plugins.isEnabled()) throw new Error('turn on community plugins in test-vault first')
    await app.plugins.disablePlugin('meditation-circles')
    await app.plugins.loadManifests()
    await app.plugins.enablePlugin('meditation-circles')
    if (!app.plugins.plugins['meditation-circles']) throw new Error('plugin did not load')
  })
  // `npm run check -- link` runs only the checks with "link" in their name.
  for (const [name, check] of Object.entries(checks)) {
    if (!name.includes(process.argv[2] ?? '')) continue
    let problem = ''
    try {
      await reset()
      const result = await check()
      if (result !== true) problem = `wrong result: ${result}`
    } catch (error) { problem = error.message }
    if (problem) failed++
    console.log(`${problem ? '✖' : '✔'} ${name}${problem ? `: ${problem}` : ''}`)
  }
  const errors = cli('dev:errors')
  if (errors?.includes('meditation-circles')) { failed++; console.log(`✖ errors in Obsidian:\n${errors}`) }
} catch (error) {
  failed++
  console.log(`✖ ${error.message}`)
} finally {
  await run(async (page, text) => {
    await app.vault.adapter.write('Meditation Circles.md', page)
    await app.vault.adapter.write('Meditation Log.md', text)
  }, PAGE, ORIGINAL).catch(() => {})
  await keepDrawing(false).catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all checks passed')
process.exitCode = failed ? 1 : 0
