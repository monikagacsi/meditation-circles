const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')

// Obsidian only provides its module inside the app, so stand in for it here.
const load = Module._load
Module._load = (id, ...rest) => id === 'obsidian' ? { Plugin: class {}, MarkdownRenderChild: class {}, AbstractInputSuggest: class {} } : load(id, ...rest)
const { core } = require('../main.js')

const NOTE = `# Mine
## Library
- [[tone.mp3]] | 10 min
- [[Media/pattern.mp4|Body scan]]
- [Rain](https://youtu.be/abcdefghijk) | 30 min
- [Site](https://example.com/a)
- [Bad](http://example.com)

## Log
| Date | Minutes | Effort | Session |
|---|---|---|---|
| 2026-12-30 | 20 | Deep | A \\| B |
| 2026-02-30 | 20 | deep | not a real date |
| 2026-12-29 | lots | deep | x |
`
const library = line => core.parseNote(`## Library\n${line}`)
const log = line => core.parseNote(`## Log\n${line}`)

test('reads library items', () => {
  const { library } = core.parseNote(NOTE)
  assert.deepEqual(library.map(i => [i.name, i.kind, i.minutes]), [
    ['tone', 'vault', 10], ['Body scan', 'vault', null], ['Rain', 'link', 30], ['Site', 'link', null]])
  assert.equal(library[1].target, 'Media/pattern.mp4')
  assert.equal(library[2].target, 'https://youtu.be/abcdefghijk')
  assert.equal(library[1].raw, '- [[Media/pattern.mp4|Body scan]]')
  assert.equal(library[1].line, 3)
})

test('reads sessions and counts what it skipped', () => {
  const { sessions, skipped } = core.parseNote(NOTE)
  assert.deepEqual(sessions, [{ date: '2026-12-30', minutes: 20, effort: 'deep', name: 'A | B' }])
  assert.equal(skipped, 3)
})

test('an empty note is fine', () =>
  assert.deepEqual(core.parseNote(''), { library: [], sessions: [], skipped: 0 }))

test('skips links that are not https', () => {
  for (const url of ['http://a.com', 'javascript:alert(1)', 'file:///etc/passwd', 'nonsense']) {
    const note = library(`- [x](${url})`)
    assert.equal(note.library.length, 0, url)
    assert.equal(note.skipped, 1, url)
  }
})

test('keeps brackets that belong to the address', () =>
  assert.equal(library('- [x](https://a.com/b_(c)) | 5 min').library[0].target, 'https://a.com/b_(c)'))

test('minutes are whole numbers from 1 to 1440', () => {
  for (const [min, ok] of [['1', 1], ['1440', 1], ['0', 0], ['1441', 0], ['2.5', 0], ['-5', 0], ['', 0]]) {
    assert.equal(log(`| 2026-12-30 | ${min} | easy | x |`).sessions.length, ok, `log ${min}`)
    assert.equal(library(`- [[a.mp3]] | ${min} min`).library.length, ok, `library ${min}`)
  }
})

test('skips rows with an unknown effort or missing cells', () => {
  assert.equal(log('| 2026-12-30 | 5 | huge | x |').skipped, 1)
  assert.equal(log('| 2026-12-30 | 5 | easy |').skipped, 1)
  assert.equal(log('| 2026-12-30 | 5 | easy | |').sessions[0].name, '')
})

test('finds sections at any level and ignores the rest of the note', () => {
  const note = core.parseNote('- [[no.mp3]]\n# LIBRARY\n* [[yes.mp3]]\nplain text\n### Notes\n- [[no.mp3]]\n| 2026-12-30 | 5 | easy | x |')
  assert.deepEqual(note.library.map(i => i.name), ['yes'])
  assert.equal(note.sessions.length, 0)
  assert.equal(note.skipped, 0)
})

test('reads Windows line endings the same way', () =>
  assert.deepEqual(core.parseNote(NOTE.replaceAll('\n', '\r\n')), core.parseNote(NOTE)))

test('reads the test vault note', () => {
  const note = core.parseNote(fs.readFileSync(path.join(__dirname, '../test-vault/Meditation Log.md'), 'utf8'))
  assert.deepEqual([note.library.length, note.sessions.length, note.skipped], [3, 3, 1])
})

const ROW = { date: '2026-12-31', minutes: 5, effort: 'easy', name: 'A | B\nC' }
const ADDED = '| 2026-12-31 | 5 | easy | A \\| B C |'

test('adds one row to the table and changes nothing else', () => {
  const text = NOTE + '\nText after the table\n'
  const out = core.addSession(text, ROW).split('\n')
  const at = out.indexOf(ADDED)
  assert.equal(out[at - 1], '| 2026-12-29 | lots | deep | x |')
  out.splice(at, 1)
  assert.equal(out.join('\n'), text)
})

test('a saved session reads back the same', () =>
  assert.deepEqual(core.parseNote(core.addSession(NOTE, ROW)).sessions.at(-1), { ...ROW, name: 'A | B C' }))

test('keeps Windows line endings', () => {
  const out = core.addSession(NOTE.replaceAll('\n', '\r\n'), ROW)
  assert.ok(out.includes(ADDED + '\r\n'))
  assert.ok(!/[^\r]\n/.test(out))
})

test('adds to a note that does not end with a new line', () =>
  assert.equal(core.addSession(NOTE.trimEnd(), ROW), NOTE + ADDED))

test('creates a missing log or table', () => {
  const table = '| Date | Minutes | Effort | Session |\n|---|---|---|---|\n' + ADDED
  assert.equal(core.addSession('Hello', ROW), 'Hello\n\n## Log\n\n' + table)
  assert.equal(core.addSession('', ROW), '## Log\n\n' + table)
  assert.equal(core.addSession('## Log\n\n## Ideas\n', ROW), '## Log\n\n' + table + '\n\n## Ideas\n')
})

test('writes library lines', () => {
  assert.equal(core.libraryLine({ kind: 'vault', target: 'tone.mp3', name: 'A|B]', minutes: 5 }), '- [[tone.mp3|A B]] | 5 min')
  assert.equal(core.libraryLine({ kind: 'link', target: 'https://youtu.be/abcdefghijk', name: 'Rain', minutes: 30 }), '- [Rain](https://youtu.be/abcdefghijk) | 30 min')
  assert.equal(core.libraryLine({ kind: 'link', target: 'https://a.com/x', name: 'Rain', minutes: null }), '- [Rain](https://a.com/x)')
})

test('adds library lines after the last one', () => {
  assert.equal(core.addLibraryLine(NOTE, '- [[new.mp3]]'), NOTE.replace('(http://example.com)\n', '(http://example.com)\n- [[new.mp3]]\n'))
  assert.equal(core.addLibraryLine('## Library\n\n## Log\n', '- [[new.mp3]]'), '## Library\n- [[new.mp3]]\n\n## Log\n')
})

test('creates a missing library', () => {
  assert.equal(core.addLibraryLine('Hi\n\n## Log\n', '- [[new.mp3]]'), 'Hi\n\n## Library\n- [[new.mp3]]\n\n## Log\n')
  assert.equal(core.addLibraryLine('Hi', '- [[new.mp3]]'), 'Hi\n\n## Library\n- [[new.mp3]]')
})

test('remove then undo gives back the same note', () => {
  const notes = [NOTE, NOTE.replaceAll('\n', '\r\n'), '## Library\n- [[a.mp3]]\n- broken\n- [[b.mp3]]\n', '## Library\n- [[only.mp3]]\n\n## Log\n',
    '## Library\n- [[a.mp3]]\n## Library\n- [[b.mp3]]\n']
  for (const text of notes) {
    for (const item of core.parseNote(text).library) {
      const without = core.removeLibraryLine(text, item)
      assert.equal(core.parseNote(without).library.length, core.parseNote(text).library.length - 1)
      assert.equal(core.addLibraryLine(without, item.raw, item.line), text)
    }
  }
})

test('undo stays inside the library if the note changed meanwhile', () => {
  const out = core.addLibraryLine('## Library\n- [[a.mp3]]\n\n## Log\n', '- [[b.mp3]]', 40)
  assert.equal(out, '## Library\n- [[a.mp3]]\n- [[b.mp3]]\n\n## Log\n')
})

test('removes a line that moved, but not one that changed', () => {
  const item = core.parseNote(NOTE).library[1]
  assert.equal(core.removeLibraryLine('New first line\n' + NOTE, item), 'New first line\n' + NOTE.replace(item.raw + '\n', ''))
  assert.equal(core.removeLibraryLine(NOTE.replace('Body scan', 'Edited'), item), null)
})

test('does not guess between two identical lines that moved', () => {
  const item = core.parseNote('## Library\n- [[a.mp3]]').library[0]
  assert.equal(core.removeLibraryLine('Hi\n\n## Library\n- [[a.mp3]]\n- [[a.mp3]]', item), null)
})

test('undo on the last line of a note keeps the blank line above it', () => {
  for (const eol of ['\n', '\r\n']) {
    const text = ['## Library', '', '- [[a.mp3]]'].join(eol)
    const [item] = core.parseNote(text).library
    assert.equal(core.addLibraryLine(core.removeLibraryLine(text, item), item.raw, item.line), text + eol)
  }
})

test('dates use the local day, even just before midnight', () => {
  assert.equal(core.isoDate(new Date(2026, 11, 30, 23, 59)), '2026-12-30')
  assert.equal(core.isoDate(new Date(2027, 0, 1, 0, 0)), '2027-01-01')
})

test('minutes add up and the deepest effort wins, in any order', () => {
  const a = { date: 'd', minutes: 5, effort: 'deep' }, b = { date: 'd', minutes: 10, effort: 'easy' }
  for (const sessions of [[a, b], [b, a]]) {
    assert.deepEqual(core.dayTotals(sessions).get('d'), { minutes: 15, effort: 'deep' })
  }
  assert.equal(core.dayTotals([]).size, 0)
})

test('totals for a year, a month and an empty period', () => {
  const days = core.dayTotals([
    { date: '2025-12-31', minutes: 60, effort: 'easy' },
    { date: '2026-01-05', minutes: 10, effort: 'easy' },
    { date: '2026-12-01', minutes: 20, effort: 'easy' },
    { date: '2026-12-01', minutes: 5, effort: 'easy' },
    { date: '2026-12-02', minutes: 10, effort: 'easy' }])
  assert.deepEqual(core.periodStats(days, '2026'), { minutes: 45, days: 3, average: 15 })
  assert.deepEqual(core.periodStats(days, '2026-12'), { minutes: 35, days: 2, average: 18 })
  assert.deepEqual(core.periodStats(days, '2024'), { minutes: 0, days: 0, average: 0 })
})

test('circle sizes', () => assert.deepEqual(
  [0, 1, 9, 10, 19, 20, 29, 30, 90].map(core.circleSize), [0, 38, 38, 58, 58, 78, 78, 100, 100]))

test('months start on Monday and have the right days', () => {
  const december = core.monthDays(2026, 11)
  assert.equal(december.offset, 1)
  assert.equal(december.dates.length, 31)
  assert.equal(december.dates[0], '2026-12-01')
  assert.equal(december.dates.at(-1), '2026-12-31')
  assert.equal(core.monthDays(2026, 1).offset, 6)
  assert.equal(core.monthDays(2026, 1).dates.length, 28)
  assert.equal(core.monthDays(2028, 1).dates.length, 29)
})

test('only time really played counts', () => {
  const ms = (at, pos, rate = 1) => core.playedMs({ at: 0, pos: 10, rate }, { at, pos, rate })
  assert.equal(ms(1000, 11), 1000, 'playing')
  assert.equal(ms(1000, 10), 0, 'paused')
  assert.equal(ms(1000, 300), 1000, 'skipped ahead')
  assert.equal(ms(1000, 2), 0, 'skipped back')
  assert.equal(ms(3600000, 11), 1000, 'laptop slept')
  assert.equal(ms(1000, 12, 2), 1000, 'double speed')
  assert.equal(ms(-5000, 11), 0, 'clock moved back')
  assert.equal(ms(1000, NaN), 0, 'player not ready')
  assert.equal(ms(1000, 10, 0), 0, 'speed zero')
})
