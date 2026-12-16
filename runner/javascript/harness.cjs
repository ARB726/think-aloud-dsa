const { readFileSync } = require("node:fs");
const { createContext, runInContext } = require("node:vm");

const request = JSON.parse(readFileSync(0, "utf8"));
const context = createContext(Object.create(null));
const results = [];
let error = null;

try {
  runInContext(request.code, context, { timeout: 1000 });
  for (const { args, readings, budget, expected } of request.samples) {
    const entry = args ? "solve" : "quietWindow";
    const values = (args ?? [readings, budget]).map((arg) =>
      JSON.stringify(arg),
    );
    const value = runInContext(`${entry}(${values.join(", ")})`, context, {
      timeout: 1000,
    });
    const valid = Number.isSafeInteger(value) && Math.abs(value) < 1e12;
    results.push({
      passed: valid && value === expected,
      actual: valid ? value : "Expected an integer",
      expected,
    });
  }
} catch {
  error = "JavaScript error: check your code and execution limits";
}

process.stdout.write(JSON.stringify({ results, error }));
