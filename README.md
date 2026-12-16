# konuqWeb

Static, read-only viewer for Konuq published hubs.

## Routes
- `/p/<shareId>` loads `published_hubs/<shareId>/payload.json` from Supabase Storage and renders the hub.

- `/<hub>/<collection>/<note>` does the same from a published name; `/` is the landing hub.
- `?q=<text>` on a hub's address searches its notes, `?q=%23<tag>` lists a tag's notes.

## Notes
A note is published as `markdown`, read by `note-markdown.js` with the rules of `NoteMarkdown.swift` in KonuqEditorKit: a change there is made here too. Hubs published by versions before markdown have `blocks` instead, and still show.

## Look
`styles.css` carries the app's palette (the `Assets.xcassets` colors in the Konuq repo) as variables at the top, light and dark. A color changed in the app is changed there too.

## Configuration
The Supabase URL is currently hardcoded in [p.html](file:///Users/cristianocalicchia/Desktop/1-App/Konuq/konuqWeb/p.html).
