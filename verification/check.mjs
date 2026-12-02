import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const model = fileURLToPath(new URL("./invariants.smt2", import.meta.url))
const result = spawnSync("z3", [model], { encoding: "utf8" })
if (result.error) throw result.error
process.stdout.write(result.stdout)
process.stderr.write(result.stderr)
const answers = result.stdout.split(/\r?\n/).filter(line => /^(?:sat|unsat|unknown)$/.test(line))
if (result.status !== 0 || answers.length !== 7 || answers.some(answer => answer !== "unsat")) {
  process.exitCode = 1
}
