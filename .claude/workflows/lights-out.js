export const meta = {
  name: 'lights-out',
  description: 'From a reviewed intent to a branch and PR Markdown with proof, with no human mid-run: spec, implement, assess risk, explore, prove. Stops for a human when a stage fails its gate twice. Args: the ticket (ENG-118), optionally base (default main), budgetMinutes (default 30) and note (when relaunching a stopped run).',
}

// Every gate is a command with an exit code (scripts/lights-out/gate.ts); no
// model decides whether a stage passed. This script only orders the stages,
// counts failures and stops. Judgment lives in the skills the agents load, and
// the agents' guard hook (.claude/hooks/lights-out-guard.mjs) keeps them off the
// stand-ins, the reviewed intent and the guardrails. See docs/lights-out.md.

const MAX_FAILURES = 2 // two tries per stage: a second failure stops the run

// ---------- input ----------

function readArgs(a) {
  let o = a
  if (typeof a === 'string') {
    const ticket = (a.match(/[A-Za-z][A-Za-z0-9]*-\d+/) || [])[0]
    const base = (a.match(/\bbase[:= ]+([A-Za-z0-9._\/-]+)/) || [])[1]
    const budgetMinutes = (a.match(/\bbudget(?:Minutes)?[:= ]+(\d+)/) || [])[1]
    const note = (a.match(/\bnote[:= ]+["“]?([\s\S]+?)["”]?\s*$/) || [])[1]
    o = { ticket, base, budgetMinutes, note }
  }
  o = o || {}
  const ticket = o.ticket
  const base = o.base || 'main'
  const budgetMinutes = Number(o.budgetMinutes) > 0 ? Math.round(Number(o.budgetMinutes)) : 30
  if (!ticket || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(ticket)) return { error: 'Give the ticket to run, for example /lights-out ENG-118.' }
  if (!/^[A-Za-z0-9][A-Za-z0-9._\/-]{0,127}$/.test(base) || base.includes('..')) return { error: `"${base}" is not a branch name.` }
  return { ticket, base, budgetMinutes, note: o.note ? String(o.note) : '' }
}

const input = readArgs(args)
if (input.error) return input.error
const { ticket, base, budgetMinutes, note } = input
const branch = `lights-out/${ticket.toLowerCase()}`
const out = `var/lights-out/${ticket}`
// A relaunch with a note gives each stage two more tries; only those see the note,
// so the earlier attempts keep their prompts and return their saved results.
const budget = note ? 2 * MAX_FAILURES : MAX_FAILURES

// ---------- gates ----------

const GATE_SCHEMA = {
  type: 'object',
  required: ['exitCode', 'stdout'],
  properties: { exitCode: { type: 'integer' }, stdout: { type: 'string' } },
}

const gateRuns = {}
const problems = []
let elapsed = 0

const GATE_RUN_TRIES = 3

async function gate(check, extra = '') {
  const n = (gateRuns[check] = (gateRuns[check] || 0) + 1)
  const command = `npm run -s gate -- ${check} --ticket ${ticket} --base ${base} --attempt ${n}${extra}`
  // If the gate agent didn't run the command (the guard blocked an added `; echo`, the
  // output got mangled), the check never ran: ask again instead of counting a failure.
  let result = null
  let r = null
  for (let k = 1; k <= GATE_RUN_TRIES && !result; k++) {
    r = await agent(
      `Run this command once with the Bash tool, exactly as written: add nothing before or after it (no echo, no pipes, no ;). The tool result shows the exit code. Return that exit code and the command's stdout exactly:\n\n${command}`,
      { agentType: 'lights-out-gate', schema: GATE_SCHEMA, label: k === 1 ? `gate: ${check} #${n}` : `gate: ${check} #${n} (ask ${k})` },
    )
    try {
      const parsed = JSON.parse(String(r && r.stdout).trim().split('\n').pop())
      // Only the gate script's own line counts: it names the check it ran.
      if (parsed && parsed.check === check && ['pass', 'fail', 'error'].includes(parsed.status)) result = parsed
    } catch (e) {
      // not the gate's output
    }
  }
  if (!result) {
    problems.push(`gate ${check} #${n}: the gate agent didn't return the gate's output after ${GATE_RUN_TRIES} asks (last: ${String(r && r.stdout).slice(0, 200)})`)
    result = { status: 'error', failures: ['The gate could not be run, so the stage could not be checked (see the problems).'], facts: {} }
  }
  const facts = result.facts || {}
  if (typeof facts.elapsedMinutes === 'number') elapsed = facts.elapsedMinutes
  // Both must agree: a pass needs exit code 0 and "pass" in the JSON the script printed.
  const passed = !!r && r.exitCode === 0 && result.status === 'pass'
  return { passed, failures: result.failures || [], facts }
}

/** The run's clock, from the gates (the script itself can't read the time). */
function pace() {
  return `\n\nTime: about ${elapsed} of the run's ${budgetMinutes} minutes are used. Pace yourself; finish what the gate needs before polishing.`
}

const PROBLEMS = {
  type: 'array',
  description: 'Environment or task problems that got in your way: a file that should exist but does not, a hook that blocked something you believe is in scope, a tool or command that failed or returned nothing. Empty if none.',
  items: { type: 'string' },
}

function schema(extra = {}, required = []) {
  return { type: 'object', required: ['summary', 'problems', ...required], properties: { summary: { type: 'string' }, problems: PROBLEMS, ...extra } }
}

async function work(agentType, label, prompt, extra, required) {
  const r = await agent(prompt + pace(), { agentType, label, schema: schema(extra, required) })
  for (const p of (r && r.problems) || []) problems.push(`${label}: ${p}`)
  return r
}

class Stop {
  constructor(stage, failures) {
    this.stage = stage
    this.failures = failures
  }
}

const failures = {}

function retryNote(stage, last, attempt) {
  const parts = []
  if (last) parts.push(`The ${stage} gate failed on the last attempt. Fix exactly this, nothing else:\n${last.failures.map((f) => `- ${f}`).join('\n')}`)
  if (note && attempt > MAX_FAILURES) parts.push(`A human looked at the stopped run and left this note; follow it:\n${note}`)
  return parts.length ? `\n\n${parts.join('\n\n')}` : ''
}

/**
 * Runs the work, then the gate, until the gate passes. Failures count per stage
 * for the whole run (a stage rerun from a later one doesn't reset them); reaching
 * the budget stops the run. With precheck, the gate runs first and the work only
 * if it fails; that first failure means "has work to do" and isn't counted.
 */
async function stage(name, doWork, check, opts = {}) {
  let last = null
  if (opts.precheck) {
    const g = await check(' --precheck')
    if (g.passed) return g
    last = g
  }
  for (;;) {
    const attempt = (failures[name] || 0) + 1
    await doWork(last, attempt)
    const g = await check('')
    if (g.passed) return g
    failures[name] = attempt
    last = g
    if (failures[name] >= budget) throw new Stop(name, g.failures)
  }
}

const OPEN_FINDS = { type: 'array', items: { type: 'object', required: ['summary'], properties: { summary: { type: 'string' }, record: { type: 'string' } } } }

function build(label, prompt) {
  return work('lights-out-builder', label, `Ticket ${ticket}, branch ${branch}. ${prompt} Commit with the git hooks on and leave the tree clean.`, { openFinds: OPEN_FINDS })
}

/** Hex of UTF-8, so free text can ride on the gate's command line, which allows no quotes. */
function toHex(text) {
  return encodeURIComponent(text).replace(/%([0-9A-F]{2})|[\s\S]/g, (m, h) => (h ? h.toLowerCase() : m.charCodeAt(0).toString(16).padStart(2, '0')))
}

const TIERS = ['Low', 'Medium', 'High']

/** Rates the branch head; prechecks first, so a rating that needs no judgment costs no agent. */
async function assessRisk() {
  const rated = await stage(
    'assess',
    (last, attempt) =>
      work(
        'lights-out-assessor',
        `assess #${attempt}`,
        `Rate branch ${branch} against base ${base} with the risk-assessment skill (use --base ${base}). These files need your judgment: ${((last && last.facts.undecided) || []).join(', ') || 'see the skill'}.` +
          retryNote('assess', last, attempt),
      ),
    (extra) => gate('assess', extra),
    { precheck: true },
  )
  // An unreadable tier is checked as deeply as High, never as Low.
  return TIERS.includes(rated.facts.tier) ? rated.facts.tier : 'High'
}

// ---------- the run ----------

let tier = null
let openFinds = []
let pr = null

try {
  phase('Prepare')
  const ready = await gate('prepare')
  // No intent reviewed on the base, or a dirty tree: retrying can't help, so stop at once.
  if (!ready.passed) throw new Stop('prepare', ready.failures)

  phase('Spec')
  await stage(
    'spec',
    (last, attempt) =>
      work(
        'lights-out-spec',
        `spec #${attempt}`,
        `Ticket ${ticket}, branch ${branch}. Write the spec for the reviewed intent in intent/${ticket}/ with the spec-writing skill: requirements, design and acceptance criteria in intent/${ticket}/spec.md. ` +
          `Put the acceptance criteria under a heading containing "Acceptance criteria", one list item each, starting with its own id (AC1, AC2, ...), so tests can name them. Keep the spec under 8,000 characters. ` +
          `Then commit only that file: git add intent/${ticket}/spec.md && git commit -m "Spec for ${ticket}".` +
          retryNote('spec', last, attempt),
      ),
    (extra) => gate('spec', extra),
  )

  phase('Implement')
  await stage(
    'implement',
    (last, attempt) => build(`implement #${attempt}`, `Implement intent/${ticket}/spec.md. Name each test after the criterion it proves (AC1: ...), and test through code that exists on the base so it fails on behaviour, not on a missing import, when the change is reverted.` + retryNote('implement', last, attempt)),
    (extra) => gate('implement', extra),
  )

  phase('Assess risk')
  tier = await assessRisk()
  log(`Risk tier: ${tier}`)

  if (tier !== 'Low') {
    phase('Explore')
    // Exploration finds bugs; it is not a gate. Finds with failing tests go to the builder once.
    const steps = tier === 'High' ? 40 : 20
    const explored = await work(
      'lights-out-explorer',
      'explore',
      `Explore branch ${branch} for ticket ${ticket} with the exploratory-testing skill, in about ${steps} steps, with --session ${ticket}. ` +
        `Finish with: npm run -s explore -- report --session ${ticket} --output ${out}/exploration.md. ` +
        `Return every find you recorded with a failing test, with the test file and test name.`,
      { finds: { type: 'array', items: { type: 'object', required: ['title'], properties: { title: { type: 'string' }, testFile: { type: 'string' }, testName: { type: 'string' } } } } },
      ['finds'],
    )
    const finds = (explored && explored.finds) || []
    log(`Exploration: ${finds.length} find(s) with failing tests`)
    if (finds.length > 0) {
      await stage(
        'implement',
        async (last, attempt) => {
          const r = await build(
            `fix finds #${attempt}`,
            `Exploration left failing tests for these finds:\n${finds.map((f) => `- ${f.title} (${f.testFile || '?'}: ${f.testName || '?'})`).join('\n')}\n\n` +
              `For each: if the intent, ticket or vendor docs say the behaviour is wrong, fix the code and keep the test. If it is outside this intent, delete that test and return it in openFinds with record ${out}/exploration.md.` +
              retryNote('implement', last, attempt),
          )
          if (r && r.openFinds) openFinds = r.openFinds
        },
        (extra) => gate('implement', extra),
      )
      // The fixes are new code: rate the head again. The tier can go up, never down.
      phase('Assess risk again')
      const again = await assessRisk()
      if (TIERS.indexOf(again) > TIERS.indexOf(tier)) tier = again
      log(`Risk tier after fixes: ${again}`)
    }
  }

  phase('Verify and prove')
  // The one full check, scaled by tier: the proof writer (its run at the branch head is the test run), plus every scenario and the exploration record above Low.
  let mapped = false
  const proved = await stage(
    'prove',
    async (last, attempt) => {
      const unproven = ((last && last.facts.unproven) || []).join(', ')
      // A proof map helps only when the evidence exists; a load-only test needs a new test, which is builder work.
      const onlyProof = !!last && last.failures.every((f) => f.startsWith('Criteria without')) && !unproven.includes('load-only')
      if (!mapped && onlyProof) {
        // First the cheap fix: point the proof writer at evidence that exists.
        mapped = true
        await work(
          'lights-out-prover',
          `proof map #${attempt}`,
          `Ticket ${ticket}, branch ${branch}. npm run pr-proof found no proof for: ${unproven}. Write var/pr-proof/${ticket}/proof-map.json (pr-proof skill, step 2) citing tests and records that exist ` +
            `(scenario records in var/<scenario>/, exploration in ${out}/exploration.md).` +
            (openFinds.length ? ` Add these openFinds: ${JSON.stringify(openFinds)}.` : ''),
        )
      } else {
        // Implementation work: a failing scenario, a missing record, or a criterion that needs a test that fails without the change.
        await build(
          `prove fix #${attempt}`,
          `The final check (risk tier ${tier}) failed.` +
            (unproven ? ` For each unproven criterion, add a test named after it (AC<n>: ...) that passes now and fails with the change reverted.` : '') +
            retryNote('prove', last, attempt),
        )
      }
    },
    (extra) => gate('prove', ` --tier ${tier}${extra}`),
    { precheck: true },
  )
  pr = proved.facts.pr
} catch (e) {
  if (!(e instanceof Stop)) throw e
  await gate('stop', ` --stage ${e.stage}${problems.length ? ` --problems ${toHex(JSON.stringify(problems))}` : ''}`)
  return [
    `## Needs a human: ${ticket} stopped at ${e.stage}`,
    '',
    `The ${e.stage} gate ${e.stage === 'prepare' ? 'failed' : `failed ${failures[e.stage] || 1} times`}, about ${elapsed} of ${budgetMinutes} minutes in. Last failure:`,
    ...e.failures.map((f) => `- ${f}`),
    ...(problems.length ? ['', 'Problems the agents reported:', ...problems.map((p) => `- ${p}`)] : []),
    '',
    `Report: ${out}/needs-human.md. Branch: ${branch}.`,
    e.stage === 'prepare'
      ? 'Nothing ran yet: fix the cause and start the run again.'
      : 'To carry on, fix the cause, then ask to relaunch this run with a note saying what you changed or decided.',
  ].join('\n')
}

// failures counts failed gates only; a stage rerun by a later one (fixing finds) that passed isn't a retry.
const retried = Object.entries(failures).filter(([, n]) => n > 0)
return [
  `## ${ticket}: branch and PR ready for review`,
  '',
  `- Branch: ${branch} (not pushed, not merged)`,
  `- PR Markdown: ${pr}`,
  `- Risk tier: ${tier}`,
  `- Gates: ${out}/gates.json${retried.length ? ` (failed gates: ${retried.map(([s, n]) => `${s} ${n}`).join(', ')})` : ' (no gate failed)'}`,
  `- Time: about ${elapsed} of ${budgetMinutes} minutes`,
  openFinds.length ? `- Open exploration finds: ${openFinds.length}` : '',
  problems.length ? `- Problems the agents reported:\n${problems.map((p) => `  - ${p}`).join('\n')}` : '',
].filter(Boolean).join('\n')
