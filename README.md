# myeditor

A desktop app (macOS and Windows) that adds subtitles and silence cuts to a **CapCut** project in four steps:

1. **Project** – pick a CapCut project. Speech recognition runs on your computer (Whisper via ONNX Runtime); audio never leaves the machine.
2. **Cut** – remove quiet parts. Choose *tight / normal / loose / don't cut*; each card shows how many places will be cut and how many seconds the video loses. Words are never clipped.
3. **Subtitles** – split lines automatically (N words per line, following speech timing) or by hand (press Enter in the full transcript, fix misheard words). Then review: edit text, play a line, delete lines, undo, and toggle `! ?` and `, .`.
4. **Style** – pick a look, previewed on the project's cover, then **Insert into CapCut**. The project is backed up first, and **Restore** puts it back exactly as before.

Without a readable CapCut project you can also open a plain video file and export an `.srt`.

## Run

```bash
npm install
npm start
```

The first recognition downloads the model (about 80 MB for *fast*, 250 MB for *accurate*) into the app's data folder.

## Build installers

```bash
npm run dist:mac   # Apple Silicon zip
npm run dist:win   # Windows installer
```

## Where things are

| Path | What |
| --- | --- |
| `main.js` | Electron main process, the steps as IPC handlers |
| `renderer/` | UI (plain HTML/CSS/JS) |
| `src/core/capcut.js` | Find, read, cut, add subtitle track, backup/restore CapCut drafts |
| `src/core/audio.js` | Timeline audio via ffmpeg |
| `src/core/stt.js` | On-device Whisper with word timestamps |
| `src/core/silence.js` | Quiet-part detection and cut presets |
| `src/core/subtitles.js` | Auto/manual line splitting, punctuation switches |
| `src/core/timeline.js` | Mapping times after cuts |

CapCut draft folders it looks in:

- macOS: `~/Movies/CapCut/User Data/Projects/com.lveditor.draft`
- Windows: `%LOCALAPPDATA%\CapCut\User Data\Projects\com.lveditor.draft`

Close CapCut before inserting, then reopen the project.

## Known limits

- Recent CapCut versions may encrypt `draft_content.json`. myeditor detects this and offers SRT export instead.
- The CapCut text format is not documented. The written text items follow the structure CapCut itself writes, but should be checked against your CapCut version.

## Tests

```bash
npm test
```
