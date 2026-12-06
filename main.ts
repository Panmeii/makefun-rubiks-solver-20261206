// rubiks-cube-solver-01-run-20261206: a three-axis two-phase solver.
//
// Strategy (written for this entry, on top of the kit's MIT two-phase engine
// in twophase.mjs / cube.mjs, see NOTICE): Herbert Kociemba's two-phase
// search is run under three different phase-1 axes -- the cube is re-expressed
// with U/D, with F/B and with L/R as the phase-1 axis, each view solved with
// a fixed node budget, and the shortest of the three answers wins. A
// first-solution fallback (maxLength 22, first found) runs only when every
// budgeted search spends its nodes before finding one, so there is always
// an answer.
//
// Every answer then passes two verification stages of its own: adjacent
// turns of one face are merged first, then the move string is re-parsed and
// replayed on a fresh cube built from the input facelets (it must leave the
// cube solved, in canonical form, at most 22 moves), and after the answer
// file is written it is read back from disk and replayed again. A failed
// verification writes an empty answer for that cube instead of a wrong one,
// and never takes down the other nine.
//
// Deterministic by construction: the search is budgeted by node count, never
// by the wall clock; no clock, environment or file outside /input and /bot is
// read. The same input always yields the same bytes.
//
// Local run on the practice set:
//   MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, FACES, moveName, parseMoves } from './cube.mjs';
import { initTables, solve } from './twophase.mjs';

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

/** Node budget of one budgeted search (per axis, per cube). */
const NODES_PER_AXIS = 10_000_000;
/** The longest answer the checker can reward; the engine is capped here. */
const MAX_LENGTH = 22;

// ---------------------------------------------------------------- whole-cube axes
//
// A facelet is a 3D point (x right, y up, z front) with an outward normal.
// Rotating the cube by 90 degrees about the x or z axis and relabelling the
// colours by the same rotation re-expresses the cube with another pair of
// opposite faces as the phase-1 (U/D) axis, while keeping the string a valid
// cube string (centres still match their faces). A move found in the rotated
// frame maps back through the inverse colour relabelling.

const NORMAL = {
  U: [0, 1, 0],
  R: [1, 0, 0],
  F: [0, 0, 1],
  D: [0, -1, 0],
  L: [-1, 0, 0],
  B: [0, 0, -1],
};

// Facelet (face, row, col) -> 3D position, read row by row as the face is
// seen from outside with U up (F at the bottom of U's picture, at the top
// of D's), as the kit's cube model defines it.
function faceletPosition(face, row, col) {
  switch (face) {
    case 'U': return [col - 1, 1, row - 1];
    case 'D': return [col - 1, -1, 1 - row];
    case 'F': return [col - 1, 1 - row, 1];
    case 'B': return [1 - col, 1 - row, -1];
    case 'R': return [1, 1 - row, 1 - col];
    case 'L': return [-1, 1 - row, col - 1];
    default: throw new Error(`no such face ${face}`);
  }
}

const faceletIndex = new Map();
for (const face of FACES) {
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const key = faceletPosition(face, row, col).join(',') + '|' + NORMAL[face].join(',');
      faceletIndex.set(key, FACES.indexOf(face) * 9 + row * 3 + col);
    }
  }
}

function rotationMatrix(kind) {
  if (kind === 'x') return ([x, y, z]) => [x, -z, y];
  if (kind === 'z') return ([x, y, z]) => [-y, x, z];
  return ([x, y, z]) => [x, y, z];
}

// One axis view: perm[new facelet index] = old facelet index, plus the
// colour relabelling and its inverse for mapping moves back.
function makeAxis(kind) {
  const rotate = rotationMatrix(kind);
  const perm = new Array(54);
  for (const face of FACES) {
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const oldIndex = FACES.indexOf(face) * 9 + row * 3 + col;
        const next = faceletIndex.get(
          rotate(faceletPosition(face, row, col)).join(',') + '|' + rotate(NORMAL[face]).join(','),
        );
        if (next === undefined) throw new Error(`axis ${kind} has no image for ${face}${row}${col}`);
        perm[next] = oldIndex;
      }
    }
  }
  const relabel = {};
  const unrelabel = {};
  for (const face of FACES) {
    for (const image of FACES) {
      if (rotate(NORMAL[face]).join(',') === NORMAL[image].join(',')) {
        relabel[face] = image;
        unrelabel[image] = face;
      }
    }
  }
  return { perm, relabel, unrelabel };
}

function reexpress(facelets, axis) {
  const out = new Array(54);
  for (let j = 0; j < 54; j++) out[j] = axis.relabel[facelets[axis.perm[j]]];
  return out.join('');
}

function mapMovesBack(moves, axis) {
  return moves.map((m) => FACES.indexOf(axis.unrelabel[FACES[(m / 3) | 0]]) * 3 + (m % 3));
}

// ---------------------------------------------------------------- verification
//
// Stage 0 (polish): adjacent turns of one face are merged (U U -> U2, U U'
// cancel) so the answer is canonical even if the engine ever emits a
// non-canonical sequence; the polished list is verified, never trusted.
// Stage 1 (in memory): the move list, as numbers, must replay to a solved
// cube, be in canonical form (no two turns of one face running, which the
// search already guarantees, checked again here) and fit the length cap.
// Stage 2 (on disk): the bytes just written are read back, parsed as a move
// string and replayed once more. Either stage failing leaves that cube with
// an empty answer (see answerCube): a wrong answer is worse than none, and
// one bad cube must never zero the other nine.

function polishMoves(moves) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    const last = out[out.length - 1];
    if (last !== undefined && ((last / 3) | 0) === face) {
      // Two turns of one face: add their quarter turns, modulo 4.
      const quarters = ((last % 3) + 1 + ((m % 3) + 1)) % 4;
      out.pop();
      if (quarters !== 0) out.push(face * 3 + (quarters - 1));
    } else {
      out.push(m);
    }
  }
  return out;
}

function verifyMoves(facelets, moves, id) {
  if (!Array.isArray(moves) || moves.length > MAX_LENGTH) {
    throw new Error(`${id}: solution of ${moves?.length} moves exceeds the ${MAX_LENGTH}-move cap`);
  }
  for (let i = 1; i < moves.length; i++) {
    if (((moves[i] / 3) | 0) === ((moves[i - 1] / 3) | 0)) {
      throw new Error(`${id}: two turns of one face run at positions ${i - 1} and ${i}`);
    }
  }
  const cube = Cube.fromFacelets(facelets);
  if (cube === null) throw new Error(`${id}: cube.txt names no cube`);
  if (!cube.apply(moves).isSolved()) throw new Error(`${id}: solution does not solve the cube`);
  return moves.map(moveName).join(' ');
}

function verifyWrittenFile(path, facelets, id) {
  const text = readFileSync(path, 'utf8');
  const moves = parseMoves(text);
  if (moves === null) throw new Error(`${id}: ${path} holds a token that is no move`);
  const cube = Cube.fromFacelets(facelets);
  if (cube === null) throw new Error(`${id}: cube.txt names no cube`);
  if (!cube.apply(moves).isSolved()) throw new Error(`${id}: ${path} does not solve the cube`);
  return moves.length;
}

// ---------------------------------------------------------------- the solver

function solveCube(id, facelets) {
  const cube = Cube.fromFacelets(facelets);
  if (cube === null) throw new Error(`${id}: cube.txt names no cube`);

  // Three axes, one fixed node budget each; keep the shortest answer.
  let best = null;
  let bestLength = Infinity;
  for (const axis of AXES) {
    const view = Cube.fromFacelets(reexpress(facelets, axis));
    if (view === null) throw new Error(`${id}: re-expressed cube names no cube`);
    const { moves } = solve(view, { maxLength: MAX_LENGTH, nodes: NODES_PER_AXIS });
    if (moves !== null && moves.length < bestLength) {
      best = mapMovesBack(moves, axis);
      bestLength = moves.length;
    }
  }

  // Fallback only when every budgeted search spent its nodes before finding
  // a solution: the first solution of at most 22 moves, so there is always
  // an answer. It runs last so the common path pays nothing for it.
  if (best === null) {
    best = solve(cube, { maxLength: MAX_LENGTH, first: true }).moves;
    if (best === null) throw new Error(`${id}: no solution found`);
  }
  return best;
}

const AXES = [makeAxis('id'), makeAxis('x'), makeAxis('z')];

// One cube, isolated: a cube that cannot be answered (bad input, no
// solution found, a verification failure) still gets an answer file -- an
// empty move string, worth 0 for that cube -- instead of aborting the other
// nine. The failure is reported on stderr so it stays visible in the run log.
function answerCube(id) {
  const dir = join(OUTPUT, id);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'solution.txt');
  try {
    const facelets = readFileSync(join(INPUT, id, 'cube.txt'), 'utf8').trim();
    const moves = polishMoves(solveCube(id, facelets));
    const text = verifyMoves(facelets, moves, id);
    writeFileSync(path, text + '\n');
    verifyWrittenFile(path, facelets, id);
  } catch (error) {
    console.error(`${error.message}; writing an empty answer`);
    writeFileSync(path, '\n');
  }
}

function main() {
  initTables();
  for (const id of readdirSync(INPUT).sort()) answerCube(id);
}

main();
