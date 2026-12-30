# Meditation Circles

Play your meditations inside Obsidian, log the minutes, and see each day of practice as a circle. Your library and history are saved as plain text in your own vault.

![The year view, with sample data](docs/screenshot.png)

The bigger the circle, the longer you meditated that day. The color shows how it felt: easy, steady or deep. You can switch between a year and a single month.

## Install

You need Obsidian 1.4.10 or newer.

1. Copy `main.js`, `manifest.json` and `styles.css` into `<your vault>/.obsidian/plugins/meditation-circles/`.
2. In Obsidian, open **Settings → Community plugins**, press the reload button and turn on **Meditation Circles**.
3. Press the circle icon in the left sidebar. The first time, it creates the two notes described below. After that, it opens your page.

## Use

- **Add audio or video** adds a file from your vault, or a link to YouTube, Spotify or any other site. Drag files into Obsidian before adding them.
- The round button plays a file inside the note, or opens a link in your browser or app.
- When a file ends, or you press **Finish**, choose how it felt and save the session. Pauses don't count towards the minutes.
- When you open a link, the save form appears straight away. Come back to it after the session and check the minutes, because time spent outside Obsidian isn't measured.
- **Record meditation** logs a session you did without a recording.
- **×** removes an item from the library. The file and your past sessions stay.

## Your notes

**Meditation Circles** is the page you open every day. It contains one block, with the name of the note that holds your data:

````markdown
```meditation
Meditation Log
```
````

**Meditation Log** holds the library and your sessions. The plugin fills it in, and you can edit it by hand:

```markdown
## Library
- [[morning-breath.mp3|Morning breath]] | 10 min
- [Evening rain](https://www.youtube.com/watch?v=...) | 30 min

## Log
| Date | Minutes | Effort | Session |
|---|---|---|---|
| 2026-12-30 | 20 | deep | Morning breath |
```

The length in the library is optional. Effort is `easy`, `steady` or `deep`. If a line can't be read, the plugin leaves it alone and tells you on the page.

You can move both notes to any folder. If you rename the log, change its name in the block too. If you rename the page, the sidebar icon creates a new one.

To keep everything in one note, leave the block empty and put the library and log below it.

## Limits

- The plugin hasn't been tested on phones or tablets.
- If you quit Obsidian before saving a session, that session is lost.
- While you're editing the page, scrolling far away from the player pauses it.
- Files with `[`, `]`, `|`, `#` or `^` in their name or folder have to be renamed before you can add them.

## Bugs and suggestions

Found a bug or have an idea? [Open an issue](https://github.com/monikagacsi/meditation-circles/issues/new) on GitHub. You need a free GitHub account.

For a bug, please include:

- what you did, what you expected and what happened instead
- your Obsidian version and operating system
- the plugin version, shown under **Settings → Community plugins**
- any red error text from the developer console (**Cmd + Option + I** on Mac, **Ctrl + Shift + I** on Windows and Linux)

A screenshot helps. For a suggestion, describe what you'd like to do and how it would help your practice.

Issues are public, so leave out anything private.

## Tests

`npm test` checks how notes are read and changed, and how time is counted. It needs Node.js and no other packages.

`npm run check` tests the plugin in Obsidian itself, on a Mac. First open the `test-vault` folder as a vault, turn on community plugins there, and turn on **Settings → General → Advanced → Command line interface**. The checks only change notes in `test-vault`.

## License

[MIT](LICENSE)
