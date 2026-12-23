# Study Notes

A desktop notetaker for Mac and Windows that runs on your own computer. Open a class, a meeting or a recorded video, press start, and it listens to the computer's sound. Whisper turns the speech into a transcript every 30 seconds. When you stop, a local model in Ollama writes study notes from it: a summary, the points to remember, terms with plain meanings, the examples the speaker used, to-dos, things to look up later and flashcards.

Nothing is uploaded. Audio stays in memory, and transcripts and notes are saved as JSON files on your computer.

## What you need

1. **Node.js 20 or newer**: https://nodejs.org
2. **Ollama**: https://ollama.com/download. Open it once, then pull a model in Terminal (Mac) or PowerShell (Windows):

   ```
   ollama pull llama3.2
   ```

   llama3.2 (3B) runs fine on 8 GB of memory. With 16 GB, `qwen2.5:7b` or `llama3.1:8b` write better notes. Pick the model in Settings.

3. An internet connection the first time you transcribe, so the Whisper model can download (80 MB for the default). After that it works offline.

## Run it

```
npm install
npm start
```

## Web version and the Vercel site

The same app also runs in Chrome. `npm run build:web` puts a site in `web-dist/`: a download page at `/` and the web version at `/app/`. Vercel builds it with the settings in `vercel.json`, so importing the repo on vercel.com is all it needs.

The web version hears Chrome tabs (share a tab and turn on "Also share tab audio"), keeps sessions in the browser, and reaches Ollama on your computer. Ollama has to allow the site once:

```
# Mac
launchctl setenv OLLAMA_ORIGINS "https://your-site.vercel.app"
# Windows
setx OLLAMA_ORIGINS "https://your-site.vercel.app"
```

Then quit and reopen Ollama. If Chrome asks to let the site reach devices on your local network, allow it.

## Build an installer

Push a tag such as `v0.1.0`. GitHub Actions builds a `.dmg` on a Mac runner and a `.exe` on a Windows runner and attaches them to a release, which is where the download page links. You can also run "Build desktop apps" by hand from the Actions tab. You can also build on your own machine with `npm run dist:mac` or `npm run dist:win`.

The builds are not signed. On a Mac, right-click the app and choose Open the first time, or run `xattr -cr "/Applications/Study Notes.app"`. On Windows, click "More info" then "Run anyway" on the SmartScreen prompt.

## Using it

- **Listen live**: tick "Computer sound" for videos and calls, and "My microphone" if you also want your own voice. Keep the class playing. Lines show up about 30 seconds after the sound starts.
- **WhatsApp or Instagram call**: see below.
- **Import a recording**: drop an mp3, m4a, wav, mp4, mov or webm file.
- **Session page**: notes, flipping flashcards, a searchable transcript and a "My notes" tab for your own words. Export any session as Markdown (works with Obsidian and Notion).

### WhatsApp and Instagram calls

WhatsApp and Instagram don't let other apps or bots join a personal call, so you join and Study Notes listens on the same computer.

1. Tell the others you're taking notes. In many places you need their permission to record or transcribe a call.
2. New session > WhatsApp or Instagram call. Pick the app, paste the invite link if you have one, and click Open. Join the call as usual (Instagram calls run in the browser).
3. Press Start listening. Your microphone is saved as "Me" and the computer sound as "Them". In a group call everyone else is "Them".
4. Press Stop when the call ends. You get a summary, what was said, what you agreed, to-dos and open questions.

Wear headphones, or your microphone also picks up the other side. On Windows, the call has to play through the default output device. Calls you take on your phone can't be heard. The web version only hears calls that run in a Chrome tab.

### Computer sound on a Mac

The first time, macOS asks to allow screen and system audio recording. Allow it in System Settings > Privacy & Security, then restart the app. Only the sound is used. The picture is dropped straight away.

This needs macOS 13 or newer. If no computer sound comes through, two fallbacks work: tick the microphone and play the video out loud, or install the free BlackHole audio driver and route sound through it.

## How it works

| Part | File |
|---|---|
| Window, storage, system-audio permission | `main.js` |
| Ollama prompt and writing rules for the notes | `notes.js` |
| Audio capture and file decoding (16 kHz mono) | `src/audio.js`, `src/pcm-worklet.js` |
| Whisper running in a background worker (transformers.js, GPU if available) | `src/whisper-worker.js` |
| Call apps and call links | `src/calls.js` |
| Dashboard, session pages, settings | `src/app.js`, `src/styles.css` |

The notes prompt asks the model to write like a student taking her own notes: plain words, the speaker's real numbers and examples, no hype, no invented facts. A last pass swaps any em dashes and curly quotes the model adds.

Long sessions are split into parts. The model pulls the facts out of each part first, then writes one set of notes from those.

Your data lives in the app's data folder (Settings > Open my data folder).

## Briefings

A briefing is a ready-made note, like prep for a call or a topic I need to read up on. Drop a `.json` file in `briefings/` and the desktop app copies it into the sessions folder the next time it starts, so it shows up on the dashboard next to the recorded sessions. It uses the same note format as a recorded session (summary, things to remember, words and ideas, to do, flashcards) plus an optional `links` list that shows as "Sources". A briefing is copied once, so ticking off to-dos or typing in "My notes" is never overwritten. `node test/briefings.test.js` checks the files.

The web version keeps sessions in the browser, so briefings only load in the desktop app for now.

## Ideas for later

- Speaker labels
- Ask questions about a session
- Weekly review of flashcards across sessions
