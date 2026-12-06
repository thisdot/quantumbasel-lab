// Turns Claude Code stream-json messages into short, readable lines for the
// audience. Shared by the live run (stamp.mjs) and the replay (replay.mjs).
const tty = process.stdout.isTTY || process.env.FORCE_COLOR;
const c = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
export const dim = c("2"), bold = c("1"), red = c("31"), green = c("32"), yellow = c("33"), cyan = c("36"), magenta = c("35");

const short = (s, n = 96) => {
  const one = String(s ?? "").replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n - 1) + "…" : one;
};
const rel = (p) => String(p ?? "").replace(/^.*?\/(intent|src|test|docs|ops|tickets|gates|lab|fakes|trainer|ci|\.claude)\//, "$1/");

export function clock(ms) {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** Returns zero or more display lines for one stream-json message. */
export function linesFor(m) {
  const out = [];
  if (m.type === "assistant") {
    for (const b of m.message?.content ?? []) {
      if (b.type === "text" && b.text?.trim()) out.push(dim("  " + short(b.text, 110)));
      if (b.type !== "tool_use") continue;
      const i = b.input ?? {};
      switch (b.name) {
        case "Read": out.push(`  ${cyan("read ")} ${rel(i.file_path)}`); break;
        case "Write": out.push(`  ${yellow("write")} ${rel(i.file_path)}`); break;
        case "Edit": case "MultiEdit": out.push(`  ${yellow("edit ")} ${rel(i.file_path)}`); break;
        case "Grep": out.push(`  ${cyan("grep ")} ${short(i.pattern, 60)}${i.path ? dim("  in " + rel(i.path)) : ""}`); break;
        case "Glob": out.push(`  ${cyan("find ")} ${short(i.pattern, 60)}`); break;
        case "Skill": out.push(`  ${magenta("skill")} ${bold(i.skill ?? i.command ?? "")}`); break;
        case "Bash": out.push(`  ${green("$    ")} ${short(i.command, 100)}`); break;
        case "TodoWrite": case "TaskCreate": case "TaskUpdate": break;
        default: out.push(`  ${dim(b.name)}`);
      }
    }
  } else if (m.type === "user") {
    for (const b of m.message?.content ?? []) {
      if (b.type !== "tool_result") continue;
      const text = Array.isArray(b.content) ? b.content.map((x) => x.text ?? "").join(" ") : String(b.content ?? "");
      const guard = b.is_error ? text.match(/^\s*(?:PreToolUse:\S+ hook error: )?.*?Blocked by repo guardrail: ([^\n$`{]*)/m) : null;
      if (guard) out.push(red(bold("  ⛔ blocked ")) + red(guard[1]));
      else if (/don't ask mode/i.test(text) && b.is_error) out.push(red("  ⛔ denied  ") + red("not on this run's allowed list"));
      else if (/denied|not allowed/i.test(text) && b.is_error) out.push(red("  ⛔ denied  ") + red(short(text, 90)));
      else {
        const t = text.match(/Tests\s+(\d+ failed \| )?\d+ passed[^\n]*/);
        if (t) out.push(`  ${/failed/.test(t[0]) ? red("tests") : green("tests")} ${short(t[0].replace(/^Tests\s+/, ""), 80)}`);
        const ci = text.match(/checks: (pass|fail)/);
        if (ci) out.push(`  ${ci[1] === "pass" ? green("ci    pass") : red("ci    fail")}`);
      }
    }
  } else if (m.type === "result") {
    out.push(dim(`  done: ${m.num_turns ?? "?"} turns`));
    if (m.result) out.push(bold("  » ") + short(m.result, 300));
  }
  return out;
}
