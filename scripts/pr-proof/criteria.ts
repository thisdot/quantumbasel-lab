/**
 * Reads the acceptance criteria out of a spec, whatever its format.
 *
 * Specs are free-form, so this looks for a heading that mentions
 * "acceptance" and takes the top-level list items (or table rows) under it.
 * A criterion keeps the id the spec gave it (AC1, AC-2, "3."), otherwise it
 * gets one from its position, so tests can name it in their titles.
 */

export interface Criterion {
  /** Normalised id, for example "AC3" or "AC1.2". */
  id: string;
  /** The criterion's text, on one line. */
  text: string;
  /** Set when the spec gave no id (numbered by position) or repeated one; such ids are not linked by test names. */
  idProblem?: "no id in the spec" | "id repeated in the spec";
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const CHECKBOX = /^\s*\[[ xX]\]\s*/;
const EXPLICIT_ID = /^\s*(?:\*\*|__)?\s*\[?\s*AC[-_ ]?(\d+(?:\.\d+)*)([a-z]?)(?![0-9a-z]|\.\d)\s*\]?\s*(?:\*\*|__)?\s*[:.)\-–—]?\s*(?:\*\*|__)?\s*/i;

/** "AC01.002b" -> "AC1.2b" */
export function normaliseId(digits: string, letter = ""): string {
  return `AC${digits.split(".").map((d) => String(Number(d))).join(".")}${letter.toLowerCase()}`;
}

export function parseCriteria(spec: string): Criterion[] {
  const lines = spec.split(/\r?\n/);
  const section = acceptanceSection(lines);
  if (section) {
    const fromList = listItems(section);
    if (fromList.length > 0) return withIds(fromList);
    const fromTable = tableRows(section);
    if (fromTable.length > 0) return withIds(fromTable);
  }
  // No section: fall back to lines that carry an explicit AC id anywhere.
  const tagged = lines
    .map((line) => line.replace(LIST_ITEM, "$3").replace(CHECKBOX, ""))
    .filter((line) => EXPLICIT_ID.test(line))
    .map((line) => ({ marker: undefined, text: line.trim() }));
  return withIds(tagged);
}

/** A regex that finds this criterion's id in a test title. */
export function idPattern(id: string): RegExp {
  const match = /^AC(\d+(?:\.\d+)*)([a-z]?)$/i.exec(id);
  if (!match) return /(?!)/; // ids the spec didn't give can't be named by a test
  const digits = match[1]!.split(".").map((d) => `0*${d}`).join("\\.");
  return new RegExp(`\\bAC[-_ ]?${digits}${match[2] ?? ""}(?![0-9a-z]|\\.\\d)`, "i");
}

function acceptanceSection(lines: string[]): string[] | undefined {
  for (let i = 0; i < lines.length; i++) {
    const heading = HEADING.exec(lines[i] ?? "");
    if (!heading || !/acceptance/i.test(heading[2] ?? "")) continue;
    const level = heading[1]!.length;
    const body: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      const next = HEADING.exec(lines[j] ?? "");
      if (next && next[1]!.length <= level) break;
      body.push(lines[j] ?? "");
    }
    return body;
  }
  return undefined;
}

interface RawItem {
  marker: string | undefined;
  text: string;
}

function listItems(body: string[]): RawItem[] {
  const items: RawItem[] = [];
  let topIndent: number | undefined;
  for (const line of body) {
    const item = LIST_ITEM.exec(line);
    if (item) {
      const indent = item[1]!.replace(/\t/g, "  ").length;
      if (topIndent === undefined) topIndent = indent;
      if (indent <= topIndent) {
        items.push({ marker: item[2], text: item[3]!.trim() });
        continue;
      }
      // A nested item belongs to the criterion above it.
      const last = items[items.length - 1];
      if (last) last.text += `; ${item[3]!.trim()}`;
      continue;
    }
    const last = items[items.length - 1];
    if (last && line.trim() !== "" && /^\s+/.test(line) && !line.trim().startsWith("|")) {
      last.text += ` ${line.trim()}`;
    }
  }
  return items;
}

function tableRows(body: string[]): RawItem[] {
  const rows = body.filter((line) => line.trim().startsWith("|"));
  if (rows.length < 3) return [];
  return rows
    .slice(2) // header and separator
    .map((row) =>
      row
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((cell) => cell.trim())
        .filter((cell) => cell !== ""),
    )
    .filter((cells) => cells.length > 0)
    .map((cells) => {
      // A first cell that is only an id ("AC1", "1") names the row.
      const first = cells[0]!;
      if (cells.length > 1 && /^(AC[-_ ]?)?\d+[a-z]?$/i.test(first)) {
        return { marker: first, text: cells.slice(1).join(" | ") };
      }
      return { marker: undefined, text: cells.join(" | ") };
    });
}

function withIds(items: RawItem[]): Criterion[] {
  // First the ids the spec gives, so a criterion numbered by position never
  // takes an id the spec gave another one.
  const given = items.map((item) => {
    const text = item.text.replace(CHECKBOX, "");
    const explicit = EXPLICIT_ID.exec(text);
    if (explicit) return { id: normaliseId(explicit[1]!, explicit[2]), text: text.slice(explicit[0].length) };
    const marker = item.marker ? /^(?:AC[-_ ]?)?(\d+(?:\.\d+)*)([a-z]?)[.)]?$/i.exec(item.marker) : null;
    if (marker) return { id: normaliseId(marker[1]!, marker[2]), text };
    return { id: undefined, text };
  });
  const used = new Set(given.map((g) => g.id).filter((id): id is string => id !== undefined));
  const seen = new Map<string, number>();
  const result: Criterion[] = [];
  given.forEach((g, index) => {
    const text = g.text.replace(/\s+/g, " ").trim();
    if (text === "") return;
    if (g.id === undefined) {
      const id = nextFreeId(used, index + 1);
      used.add(id);
      result.push({ id, text, idProblem: "no id in the spec" });
      return;
    }
    const count = (seen.get(g.id) ?? 0) + 1;
    seen.set(g.id, count);
    if (count === 1) result.push({ id: g.id, text });
    else result.push({ id: `${g.id}#${count}`, text, idProblem: "id repeated in the spec" });
  });
  // The first of a repeated id is just as ambiguous as the rest.
  for (const c of result) if (!c.idProblem && (seen.get(c.id) ?? 0) > 1) c.idProblem = "id repeated in the spec";
  return result;
}

function nextFreeId(used: Set<string>, start: number): string {
  let n = start;
  while (used.has(`AC${n}`)) n++;
  return `AC${n}`;
}
