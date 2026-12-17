// Reads the markdown of a note into blocks. The rules are the app's own: they mirror
// NoteMarkdown.swift in KonuqEditorKit, so a note reads the same on the phone and here.
// One line is one paragraph; a line that ends with a backslash goes on in the next one.
const NoteMarkdown = (() => {
	const ESCAPABLE = new Set("\\*~`[]|!#->+._:")
	const isSpace = (c) => c !== undefined && /\s/.test(c)
	const isWord = (c) => c !== undefined && /[\p{L}\p{N}]/u.test(c)

	const unescape = (s) => s.replace(/\\([\s\S])/g, (all, c) => (ESCAPABLE.has(c) ? c : all))

	// ---- Words ----
	// Each of these takes the characters and a place, and returns null or what it found
	// with `end`, the place after it.
	const codeAt = (c, start) => {
		const runAt = (i) => { let n = 0; while (c[i + n] === "`") n++; return n }
		const count = runAt(start)
		for (let i = start + count; i < c.length;) {
			const run = runAt(i)
			if (!run) { i++; continue }
			if (run === count) {
				let text = c.slice(start + count, i).join("")
				if (count > 1 && text.length > 2 && text.startsWith(" ") && text.endsWith(" ")) text = text.slice(1, -1)
				return { text, end: i + run }
			}
			i += run
		}
		return null
	}

	const linkAt = (c, start) => {
		let i = start + 1
		while (i < c.length && c[i] !== "]") i += c[i] === "\\" ? 2 : 1
		if (c[i + 1] !== "(" || i <= start + 1) return null
		const end = c.indexOf(")", i + 2)
		if (end <= i + 2) return null
		const url = c.slice(i + 2, end).join("")
		return url.includes(" ") ? null : { label: c.slice(start + 1, i), url, end: end + 1 }
	}

	/** Where a *, ** or ~~ closes. A longer run closes what was opened inside first. */
	const closing = (mark, width, c, start) => {
		if (start >= c.length || isSpace(c[start])) return null
		let isOtherOpen = false
		for (let i = start; i < c.length;) {
			if (c[i] === "\\") { i += 2; continue }
			const passed = c[i] === "`" ? codeAt(c, i) : c[i] === "[" ? linkAt(c, i) : null
			if (passed) { i = passed.end; continue }
			if (c[i] !== mark) { i++; continue }
			let end = i
			while (c[end] === mark) end++
			const run = end - i
			const fits = width === 2 ? run >= 2 : run % 2 === 1
			const endsWord = mark !== "_" || !isWord(c[end])
			if (fits && endsWord && i > start && !isSpace(c[i - 1])) return run === width || isOtherOpen ? end - width : i
			if (width === 2 ? run % 2 === 1 : run === 2) isOtherOpen = !isOtherOpen
			i = end
		}
		return null
	}

	/** The words of a line, as runs: { text, bold, italic, struck, code, link }. */
	const inline = (source) => {
		const out = []
		const read = (c, look) => {
			let words = ""
			const flush = () => { if (words) out.push({ ...look, text: words }); words = "" }
			const nested = (inner, more) => { flush(); read(inner, { ...look, ...more }) }
			for (let i = 0; i < c.length;) {
				const ch = c[i]
				if (ch === "\\" && ESCAPABLE.has(c[i + 1])) { words += c[i + 1]; i += 2; continue }
				// Keeps two marks apart, and is not part of the text.
				if (ch === "\u200B" && "*~".includes(c[i - 1] ?? " ") && "*~".includes(c[i + 1] ?? " ")) { i++; continue }
				if (ch === "`") {
					const code = codeAt(c, i)
					if (code) { flush(); out.push({ ...look, text: code.text, code: true }); i = code.end; continue }
				}
				// An underscore counts only at the start of a word, so snake_case stays as it is.
				if (ch === "*" || ch === "~" || (ch === "_" && (i === 0 || isSpace(c[i - 1]) || "([{<\"'*~“‘«—–-_".includes(c[i - 1])))) {
					let double = c[i + 1] === ch
					if (double && c[i + 2] === ch && ch !== "~") {
						const single = closing(ch, 1, c, i + 1)
						if (single !== null && single + 1 > (closing(ch, 2, c, i + 2) ?? -2) + 2) double = false
					}
					const width = double ? 2 : 1
					const end = double || ch !== "~" ? closing(ch, width, c, i + width) : null
					if (end !== null) {
						nested(c.slice(i + width, end), ch === "~" ? { struck: true } : double ? { bold: true } : { italic: true })
						i = end + width
						continue
					}
					words += ch.repeat(width)
					i += width
					continue
				}
				if (ch === "[") {
					const link = linkAt(c, i)
					if (link) { nested(link.label, { link: link.url }); i = link.end; continue }
				}
				words += ch
				i++
			}
			flush()
		}
		read([...source], {})
		return out
	}

	// ---- Blocks ----
	/** An odd number of backslashes at the end breaks the line without ending the paragraph. */
	const goesOn = (line) => /\\*$/.exec(line)[0].length % 2 === 1

	const PHOTO = /!\[((?:\\.|[^\]\\])*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g

	const isVideo = (ref) => ref.includes("#video") || /\.(mov|mp4|m4v)$/i.test(ref.split(/[?#]/)[0])

	/** A line made only of photos is one carousel. Its size is written on the first one. */
	const photosIn = (line) => {
		if (!line.includes("![")) return null
		const matches = [...line.matchAll(PHOTO)]
		if (!matches.length || line.replace(PHOTO, "").trim()) return null
		const percent = parseFloat((matches[0][3] || "").replace("%", ""))
		return {
			kind: "photos",
			width: Math.min(Math.max((Number.isFinite(percent) ? percent : 100) / 100, 0.25), 1),
			photos: matches.map((m) => ({ ref: m[2], caption: unescape(m[1]), video: isVideo(m[2]) }))
		}
	}

	/** The cells of a line, where \| and \- are characters that belong to the text. */
	const cellsOf = (line) => {
		const trimmed = line.trim()
		const out = []
		let cell = ""
		for (let i = 0; i < trimmed.length; i++) {
			if (trimmed[i] === "\\" && i + 1 < trimmed.length) { i++; cell += "|-".includes(trimmed[i]) ? trimmed[i] : `\\${trimmed[i]}` }
			else if (trimmed[i] === "|") { out.push(cell); cell = "" }
			else cell += trimmed[i]
		}
		if (cell) out.push(cell)
		if (trimmed.startsWith("|")) out.shift()
		return out.map((text) => text.trim().replaceAll("<br>", "\n"))
	}

	/** The rule of another table: the line above it is that table's header, not a row. */
	const isNextRule = (line, columns) => {
		if (!line?.includes("|")) return false
		const marks = cellsOf(line)
		return marks.length === columns && marks.every((cell) => /^:*-[-:]*-:*$/.test(cell)) && !line.includes("\\")
	}

	const tableAt = (lines, start) => {
		const rule = lines[start + 1]
		if (rule === undefined || !lines[start].includes("|") || !rule.includes("|") || !rule.includes("-") || goesOn(lines[start])) return null
		const marks = cellsOf(rule), header = cellsOf(lines[start])
		if (!marks.length || header.length !== marks.length || !marks.every((cell) => /^:*-[-:]*-:*$/.test(cell))) return null
		const rows = [header]
		let end = start + 2
		for (; end < lines.length && lines[end].startsWith("|"); end++) {
			const cells = cellsOf(lines[end])
			if (isNextRule(lines[end + 1], cells.length)) break
			const row = cells.slice(0, header.length)
			rows.push([...row, ...Array(header.length - row.length).fill("")])
		}
		return { kind: "table", rows, end }
	}

	/** The kind written at the start of a line, and the rest of it. */
	const paragraph = (line) => {
		if (["---", "***", "___"].includes(line.trim())) return { kind: "divider", rest: "" }
		const heading = /^(#{1,6}) ([\s\S]*)$/.exec(line)
		if (heading) return { kind: "heading", level: heading[1].length, rest: heading[2] }
		if (line.startsWith("> ") || line === ">") return { kind: "quote", rest: line.slice(2) }
		const space = /^[ \t]*/.exec(line)[0]
		const level = Math.floor(([...space].reduce((n, c) => n + (c === "\t" ? 4 : 1), 0) + 2) / 4)
		const rest = line.slice(space.length)
		const box = /^(?:- \[([ xX])\]|\[([ x])\])(?: ([\s\S]*))?$/.exec(rest)
		if (box) return { kind: "checkbox", level, checked: (box[1] || box[2]).toLowerCase() === "x", rest: box[3] || "" }
		const bullet = /^[-*] ([\s\S]*)$/.exec(rest)
		if (bullet) return { kind: "bullet", level, rest: bullet[1] }
		const numbered = /^(\d{1,3})\. ([\s\S]*)$/.exec(rest)
		if (numbered) return { kind: "numbered", level, number: Number(numbered[1]), rest: numbered[2] }
		return { kind: "text", rest: line }
	}

	/** Every block of a note, in order. Blocks with words have them in `runs`. */
	const parse = (markdown) => {
		const lines = String(markdown ?? "").replace(/\r\n?|\p{Zp}/gu, "\n").split("\n")
		const blocks = []
		for (let i = 0; i < lines.length; i++) {
			let line = lines[i]
			const fence = /^(`{3,})([^`]*)$/.exec(line)
			if (fence) {
				const code = []
				const closes = (l) => /^`+$/.test(l.trim()) && l.trim().length >= fence[1].length
				for (i++; i < lines.length && !closes(lines[i]); i++) code.push(lines[i])
				blocks.push({ kind: "code", language: fence[2].trim(), text: code.join("\n") })
				continue
			}
			const table = tableAt(lines, i)
			if (table) {
				blocks.push(table)
				i = table.end - 1
				continue
			}
			while (goesOn(line) && i + 1 < lines.length) line = `${line.slice(0, -1)}\n${lines[++i]}`
			const photos = photosIn(line)
			if (photos) { blocks.push(photos); continue }
			const { rest, ...block } = paragraph(line)
			blocks.push(block.kind === "divider" ? block : { ...block, runs: inline(rest) })
		}
		return blocks
	}

	/** The words of a block without marks. Captions describe a photo, never the note. */
	const plain = (block) => {
		const words = (runs) => runs.map((run) => run.text).join("")
		if (block.runs) return (block.kind === "checkbox" ? (block.checked ? "☑︎ " : "☐ ") : "") + words(block.runs).replace(/\s+/g, " ").trim()
		if (block.kind === "code") return block.text.replace(/\s+/g, " ").trim()
		if (block.kind === "table") return block.rows.flat().join(" ").replace(/\s+/g, " ").trim()
		return ""
	}

	return { parse, inline, plain }
})()
if (typeof module !== "undefined") module.exports = NoteMarkdown
