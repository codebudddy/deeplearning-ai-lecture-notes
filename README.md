# Lecture Notes for DeepLearning.AI

A Chrome extension. On a DeepLearning.AI video lesson, click its toolbar button: a panel opens over the
video, summarizes the lesson from its captions, and saves the course, chapter (if there is one), topic
and summary on your computer. Everything can be edited.

## Set up

1. Run `npm install`, then `npm run build`. This makes the `dist` folder.
2. In Chrome, open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and pick `dist`.
3. Pin **Lecture Notes** to the toolbar. Click it on any page that is not a lesson, open **Settings**, and
   add a Groq API key from the [Groq Console](https://console.groq.com/keys).

After changing the code, run `npm run build` again and press the reload arrow on `chrome://extensions`.

## Where notes are kept

- In the extension's own storage, shown on the **Notes** page. Removing the extension deletes these.
- As files in `Downloads/Lecture Notes/<course>/<chapter>/<topic>.md`. This can be turned off in Settings.
  The extension's copy is the main one: finishing an edit there overwrites the file, and changes made
  directly to the file are not read back. Renaming or deleting a note leaves its file as it is.

If Chrome is set to "Ask where to save each file before downloading", it may ask for every note.

## Good to know

- The lesson's captions, course, chapter and topic are sent to Groq to write the summary, or to Google when
  the Gemini backup is used. Nothing else is.
- The API key is stored unencrypted in this browser, so this version is for personal use. Publishing it
  for other people needs a small server that holds the key instead.
- Groq does not keep requests by default, but may log some for up to 30 days to fix faults or investigate abuse.
  You can turn that off in its [data controls](https://console.groq.com/settings/data-controls).
- Groq's free plan allows 8,000 tokens a minute. Without the Gemini backup, a longer lecture is summarized in
  parts, waiting between them, so it can take a few minutes. A `.env` file is not used: Chrome extensions cannot read one.
- Lessons without a video, or locked until you sign in, have no captions to summarize.

## The "left today" strip

Groq says how many requests are left each day, but not how many tokens. The token figure is therefore counted by
the extension over the last 24 hours, against the free plan's 200,000 a day for each model. It is an estimate: other
apps using the same Groq account are not counted. If Groq reports the real figure, the strip switches to it. Paid
plans show tokens used instead. The strip appears after your first summary.

## Gemini backup

Optional. Add a free Gemini key from [Google AI Studio](https://aistudio.google.com/apikey) in Settings. Groq still
writes the notes, and Gemini 3.5 Flash-Lite steps in only when:

- a lecture is too long for one Groq request. Without Gemini, Groq summarizes it in parts instead.
- your Groq allowance is used up.

The panel says so whenever Gemini wrote the notes. On the free tier, Google may use what it is sent to improve its
products, and people may review it.

## Code

| File | What it does |
|---|---|
| `src/lib/lesson.js` | Reads the course, chapter, topic and captions. Fix this if the site's layout changes |
| `src/lib/summarize.js` | The prompt, and when to use Groq or Gemini |
| `src/lib/groq.js`, `src/lib/gemini.js` | The calls to each service |
| `src/lib/usage.js` | Counts what is left of the daily allowance |
| `src/lib/note.js` | Note text, files and file names |
| `src/background.js` | Saves notes and is the only part that uses the API keys |
| `src/content.js` | The panel over the video |
| `src/notes.js` | Saved notes and settings page |

`npm test` runs the quick tests. `npm run test:e2e` tries the extension in real Chrome on live lessons, with
the AI's answers simulated, so it costs nothing.

## License

[MIT](LICENSE). The Montserrat font, added when the extension is built, has its own license, the SIL Open Font License.
