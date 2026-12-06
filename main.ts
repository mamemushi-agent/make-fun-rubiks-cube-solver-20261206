// main.ts -- entrypoint for make.fun's "Build the best Rubik's Cube
// solver, 6 December 2026" bounty (program/v1, Node 22).
//
// Reads every instance under the input directory (each <id>/cube.txt is a
// 54-letter facelet string), solves it with the two-phase solver in
// solver.mjs, and writes <output>/<id>/solution.txt. The solver budgets
// its work in search nodes, never the clock, so two executions of this
// program on the same set write byte-identical answers.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { solveFacelets } from './solver.mjs';

const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(inputDir).sort()) {
  const facelets = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
  const solution = solveFacelets(facelets);
  mkdirSync(join(outputDir, id), { recursive: true });
  writeFileSync(join(outputDir, id, 'solution.txt'), solution.join(' ') + '\n');
}
