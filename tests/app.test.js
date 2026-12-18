// Checks the app's solving, painting and saving logic, using the real code
// inside index.html. Run from the repo root with:  node --test
// Needs only Node.js 21+, with nothing to install. These cover the logic, not
// the screens, so anything visual still needs checking in a browser.
const { test, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SEQUENCE = "R U2 F' D L2 B R' U F2 D' L B2 U' R2 F D2 L' U B' R F'";
let app;

function loadApp() {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const cubeLib = scripts.find(s => s.includes('Cube.initSolver'));
  const appCode = scripts.find(s => s.includes('Cube Face Solver app.'));
  assert.ok(cubeLib && appCode, 'Could not find the solver and app scripts in index.html');

  const storage = new Map();
  const context = {
    console, setTimeout, clearTimeout,
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
      clear: () => storage.clear(),
    },
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}, createElement: () => ({ style: {} }), body: {} },
    navigator: {},
    confirm: () => true,
    alert() {},
    prompt: () => null,
  };
  context.window = context;
  context.window.addEventListener = () => {};
  context.self = context;
  vm.createContext(context);
  vm.runInContext(cubeLib, context);
  vm.runInContext(`${appCode}
    // The logic under test calls these to refresh the screen; there is no screen here.
    render = () => {};
    renderPlanResult = () => {};
    showStorageWarning = () => {};
    clearStorageWarning = () => {};
    globalThis.t = new Proxy({}, { get: (_, name) => eval(name), set: (_, name, value) => { eval(name + ' = value'); return true; } });
  `, context);
  context.Cube.initSolver();
  return context;
}

// A completed plan built the same way the Submit button builds one.
function buildPlan(patterns, startRows, width = 3) {
  const { t } = app;
  t.appState.patternStartRows = startRows;
  t.appState.patternMosaicWidth = width;
  t.appState.solveLog = [];
  const plan = t.initPlanRun(patterns.join('\n'));
  while (plan.status === 'running') t.runPlanChunk(plan, 10);
  t.appState.patternPlanState = plan;
  t.appState.patternTargetInput = plan.targetsInput;
  t.logNewPlacements(plan, 0);
  return plan;
}
const paintRow = () => [{ id: 1, type: 'paint', exportName: null, pasteText: '' }];
const solvedRow = () => [{ id: 1, type: 'solved', exportName: null, pasteText: '' }];
const scrambled = (moves = SEQUENCE) => new app.Cube().move(moves).asString();

// True when the placement's turns really do produce its pattern at its stated face and rotation.
function reachesTarget(p) {
  const { t, Cube } = app;
  const end = p.moveCount ? Cube.fromString(p.startStr).move(p.moves).asString() : p.startStr;
  const wanted = [...p.mosaicPattern].map(c => t.MOSAIC_CODE_TO_CUBE_LETTER[c]).join('');
  const seen = t.allFaceOrientations(end).find(o => o.face === p.face && o.rotation === p.rotation / 90);
  return !!seen && seen.pattern === wanted && end === p.finalStr;
}

before(() => { app = loadApp(); });
beforeEach(() => { app.localStorage.clear(); app.t.appState.solveLog = []; });

test('reaches random targets directly from random scrambled cubes', () => {
  const { t, Cube } = app;
  const codes = 'WYROBG';
  for (let i = 0; i < 10; i++) {
    const start = new Cube().randomize().asString();
    const letters = Array.from({ length: 9 }, () => t.MOSAIC_CODE_TO_CUBE_LETTER[codes[Math.floor(Math.random() * 6)]]);
    const grid = [letters.slice(0, 3), letters.slice(3, 6), letters.slice(6, 9)];
    const { result, rotation } = t.bestSolveForTarget(start, grid[1][1], grid, [0, 1, 2, 3]);
    assert.equal(result.success, true);
    assert.ok(result.moveCount <= 22);
    const end = result.moveCount ? Cube.fromString(start).move(result.moves).asString() : start;
    const seen = t.allFaceOrientations(end).find(o => o.face === grid[1][1] && o.rotation === rotation);
    assert.equal(seen.pattern, letters.join(''));
  }
});

test('uses few turns, and the true minimum on cubes one or two turns away', () => {
  const { t, Cube } = app;
  const counts = [];
  for (let i = 0; i < 15; i++) {
    const start = new Cube().randomize().asString();
    const pattern = Array.from({ length: 9 }, () => 'RLFDBU'[Math.floor(Math.random() * 6)]);
    const grid = [pattern.slice(0, 3), pattern.slice(3, 6), pattern.slice(6, 9)];
    const r = t.solveFaceOnly(start, grid[1][1], grid);
    assert.equal(r.success, true);
    counts.push(r.moveCount);
  }
  const average = counts.reduce((a, b) => a + b, 0) / counts.length;
  assert.ok(average < 10, `averaged ${average} turns`);

  // Take a target from a cube, turn it away by a known amount, and ask for it back.
  const start = scrambled();
  const grid = t.faceGridFromString(start, 'F');
  assert.equal(t.solveFaceOnly(start, 'F', grid).moveCount, 0);
  const turned = new Cube(Cube.fromString(start)).move('R').asString();
  const back = t.solveFaceOnly(turned, 'F', grid);
  assert.equal(back.moveCount, 1);
  assert.equal(back.moves, "R'");
});

test('keeps the full final state of the cube, with all six sides known', () => {
  const { t, Cube } = app;
  const start = scrambled();
  const grid = [['R', 'L', 'F'], ['B', 'D', 'U'], ['R', 'L', 'F']];
  const r = t.solveFaceOnly(start, 'D', grid);
  assert.equal(r.finalStr, new Cube(Cube.fromString(start)).move(r.moves).asString());
  assert.equal(t.validateCubeState(r.finalStr).ok, true);
  assert.equal(t.faceGridFromString(r.finalStr, 'D').flat().join(''), grid.flat().join(''));
});

test('falls back to the whole-cube solver if a result fails its check', () => {
  const { t } = app;
  const realFaceGrid = t.faceGridFromString;
  const start = scrambled();
  const grid = [['R', 'L', 'F'], ['B', 'D', 'U'], ['R', 'L', 'F']];
  const quick = t.solveFaceOnly(start, 'D', grid);
  let calls = 0;
  // Makes only the first check fail, which is the one inside solveFaceOnly.
  t.faceGridFromString = (s, f) => (calls++ === 0 ? [['x']] : realFaceGrid(s, f));
  const fallback = t.solveFaceOnly(start, 'D', grid);
  t.faceGridFromString = realFaceGrid;
  assert.equal(fallback.success, true);
  assert.ok(fallback.moveCount > quick.moveCount, 'should have used the longer whole-cube route');
});

test('boards are named by row letter and place in that row, in build order', () => {
  const { t } = app;
  // 40 x 50 cubes on boards of 10 x 10: 4 boards across, 5 rows of boards.
  const label = (row, col) => t.blockLabelForGroup(t.blockGroupForPosition(row, col, 10, 10, 10));
  assert.equal(label(1, 1), 'A1');
  assert.equal(label(10, 40), 'A4');
  assert.equal(label(11, 1), 'B1');
  assert.equal(label(11, 31), 'B4');
  assert.equal(label(21, 21), 'C3');
  assert.equal(label(50, 40), 'E4');

  const plan = { blockOrder: true, boardWidth: 10, boardHeight: 10, mosaicWidth: 40 };
  // The first cube of each board, shuffled out of order by listing rows top-down.
  const cubes = [];
  for (let row = 4; row >= 0; row--) for (let col = 3; col >= 0; col--) cubes.push({ targetLineNum: row * 10 * 40 + col * 10 + 1 });
  const order = cubes.sort(t.blockOrderComparator(plan)).map(p => t.blockLabelForGroup(t.blockGroupForPlacement(p, plan)));
  assert.equal(order.join(' '), 'A1 A2 A3 A4 B1 B2 B3 B4 C1 C2 C3 C4 D1 D2 D3 D4 E1 E2 E3 E4');
});

test('a cube\'s spot is given as its board and the row and column on that board', () => {
  const { t } = app;
  const plan = { blockOrder: true, boardWidth: 10, boardHeight: 10, mosaicWidth: 40, totalCount: 2000 };
  // Whole-mosaic row 16, column 1 is the sixth row up on the first board in row B.
  assert.equal(t.spotLabel(15 * 40 + 1, plan), 'board B1, spot 41 (row 6, col 1)');
  assert.equal(t.spotLabel(1, plan), 'board A1, spot 91 (row 1, col 1)');
  assert.equal(t.spotLabel(2000, plan), 'board E4, spot 10 (row 10, col 10)');
  assert.equal(t.spotLabel(11 * 40 + 25, plan), 'board B3, spot 85 (row 2, col 5)');
});

test('board spots run 01-10 along the top row and 91-100 along the bottom', () => {
  const { t } = app;
  const spot = (row, col) => t.boardSpotNumber(row, col, 10, 10);
  assert.equal(spot(10, 1), '01');
  assert.equal(spot(10, 10), '10');
  assert.equal(spot(9, 1), '11');
  assert.equal(spot(1, 1), '91');
  assert.equal(spot(1, 10), '100');
  const all = [];
  for (let row = 1; row <= 10; row++) for (let col = 1; col <= 10; col++) all.push(Number(spot(row, col)));
  assert.equal(new Set(all).size, 100);
  assert.equal(Math.min(...all), 1);
  assert.equal(Math.max(...all), 100);
});

test('without boards, a spot stays a plain row and column', () => {
  const { t } = app;
  const saved = t.appState.patternBlockOrder;
  t.appState.patternBlockOrder = false;
  assert.equal(t.spotLabel(15 * 40 + 1, { blockOrder: false, mosaicWidth: 40, totalCount: 2000 }), 'row 16, col 1');
  assert.equal(t.spotLabel(7, { blockOrder: false, mosaicWidth: null, totalCount: 9 }), 'line 7');
  t.appState.patternBlockOrder = saved;
});

test('a reused cube\'s old location uses the row and column on its board', () => {
  const { t } = app;
  const entry = { name: 'Old', positions: [15 * 40 + 1], sourceGeometry: { width: 40, blockOrder: true, boardWidth: 10, boardHeight: 10 } };
  const loc = t.originalLocationForSavedExportLine(entry, 0);
  assert.equal(loc.boardLabel, 'B1');
  assert.equal(loc.row, 6);
  assert.equal(loc.col, 1);
  assert.equal(loc.spot, '41');
});

test('Ruwix PDF sections keep the names printed on the PDF', () => {
  const { t } = app;
  assert.equal(t.sectionLabelForPosition(1, 1, 3, 4, 1), 'A1');
  assert.equal(t.sectionLabelForPosition(1, 4, 3, 4, 1), 'B1');
  assert.equal(t.sectionLabelForPosition(2, 1, 3, 4, 1), 'A2');
});

test('rejects physically impossible cubes', () => {
  const { t } = app;
  const change = {
    twist: c => { c.co[0] = (c.co[0] + 1) % 3; },
    flip: c => { c.eo[0] ^= 1; },
    swap: c => { [c.ep[0], c.ep[1]] = [c.ep[1], c.ep[0]]; },
  };
  for (const [code, apply] of Object.entries(change)) {
    const cube = new app.Cube().move(SEQUENCE);
    apply(cube);
    assert.equal(t.validateCubeState(cube.asString()).code, code);
    assert.equal(t.parseStartingStateInput(cube.asString()).str, null);
  }
});

test('accepts every state a real sequence of turns can produce', () => {
  const { t, Cube } = app;
  for (let i = 0; i < 200; i++) assert.equal(t.validateCubeState(new Cube().randomize().asString()).ok, true);
  assert.equal(t.validateCubeState(t.solvedStateString()).ok, true);
});

test('names over-used colors when the counts are wrong', () => {
  const { t } = app;
  const all = t.validateCubeState('R'.repeat(54));
  assert.equal(all.code, 'count');
  assert.match(t.explainCubeProblem(all), /Too many white/);
});

test('paint-as-you-go cubes need a start choice until one is made', () => {
  const { t } = app;
  const plan = buildPlan(['WYROBGWYR', 'OOOOOOOOO', 'GGGYYYBBB'], paintRow());
  assert.equal(plan.paintAsYouGo, true);
  assert.equal(t.cubeViewerNavigableIndices(plan).length, 3);
  assert.ok(plan.placements.every(p => t.placementNeedsStartChoice(p, plan)));
  t.applyCubeStartToPlacement(0, scrambled(), 'painted');
  assert.equal(t.placementNeedsStartChoice(plan.placements[0], plan), false);
  t.applyCubeStartToPlacement(1, t.solvedStateString(), 'solved');
  assert.equal(t.placementNeedsStartChoice(plan.placements[1], plan), false);
  assert.equal(t.cubeViewerNavigableIndices(plan).length, 3, 'a no-turn cube must stay in the walkthrough');
});

test('plans without paint-as-you-go never ask', () => {
  const { t } = app;
  const plan = buildPlan(['WYROBGWYR', 'OOOOOOOOO'], solvedRow());
  assert.equal(plan.paintAsYouGo, false);
  assert.ok(plan.placements.every(p => !t.placementNeedsStartChoice(p, plan)));
});

test('a painted cube gets correct turns that update the plan, log and storage', () => {
  const { t } = app;
  const plan = buildPlan(['WYROBGWYR', 'GGGYYYBBB'], paintRow());
  const logLength = t.appState.solveLog.length;
  assert.equal(t.applyCubeStartToPlacement(0, scrambled(), 'painted').success, true);
  const p = plan.placements[0];
  assert.equal(p.startStr, scrambled());
  assert.equal(p.sourceLabel, 'painted cube');
  assert.ok(reachesTarget(p));
  assert.equal(t.appState.solveLog.length, logLength);
  assert.equal(t.appState.solveLog.find(e => e.targetLineNum === p.targetLineNum).resultStr, p.finalStr);
  assert.equal(t.loadPlanRunProgress().placements[0].finalStr, p.finalStr);
});

test('a cube already showing its target needs no turns', () => {
  const { t } = app;
  const plan = buildPlan(['WYROBGWYR'], paintRow(), 1);
  const start = scrambled();
  // Read a face straight off the cube, then ask for exactly that pattern.
  const grid = t.faceGridFromString(start, 'U');
  const pattern = grid.flat().map(l => t.CUBE_LETTER_TO_MOSAIC_CODE[l]).join('');
  plan.placements[0].mosaicPattern = pattern;
  t.applyCubeStartToPlacement(0, start, 'painted');
  const p = plan.placements[0];
  assert.equal(p.moveCount, 0);
  assert.equal(p.type, 'solve', 'stays tied to this specific cube');
  assert.equal(p.finalStr, start);
  assert.ok(reachesTarget(p));
});

test('the fix link replaces a cube instead of adding an extra saved state', () => {
  const { t } = app;
  const plan = buildPlan(['WYROBGWYR', 'GGGYYYBBB'], solvedRow());
  const logLength = t.appState.solveLog.length;
  const result = t.correctPlacementTarget(0, 'BYBGRGOWO');
  assert.equal(result.success, true);
  const p = plan.placements[0];
  assert.equal(p.mosaicPattern, 'BYBGRGOWO');
  assert.ok(reachesTarget(p));
  assert.equal(t.appState.solveLog.length, logLength);
  assert.equal(t.appState.solveLog.find(e => e.targetLineNum === p.targetLineNum).resultStr, p.finalStr);
  assert.equal(plan.targetsInput.split('\n')[0], 'BYBGRGOWO');
});

test('the fix link starts from the cube\'s real state', () => {
  const { t } = app;
  const plan = buildPlan(['WYROBGWYR', 'GGGYYYBBB'], paintRow());
  t.applyCubeStartToPlacement(0, scrambled(), 'painted');
  // Not yet placed: the cube is still in the state that was painted.
  t.correctPlacementTarget(0, 'BYBGRGOWO');
  assert.equal(plan.placements[0].startStr, scrambled());
  assert.ok(reachesTarget(plan.placements[0]));

  // Already placed: it has since been turned, so that's where it starts now.
  t.markPlaced(plan.placements[0], true);
  const asPlaced = plan.placements[0].finalStr;
  t.correctPlacementTarget(0, 'OGOGOGOGO');
  assert.equal(plan.placements[0].startStr, asPlaced);
  assert.equal(plan.placements[0].placed, false);
  assert.ok(reachesTarget(plan.placements[0]));
});

test('the fix link keeps an unpainted cube waiting to be painted', () => {
  const { t } = app;
  const plan = buildPlan(['WYROBGWYR', 'GGGYYYBBB'], paintRow());
  t.correctPlacementTarget(1, 'BYBGRGOWO');
  assert.equal(t.placementNeedsStartChoice(plan.placements[1], plan), true);
});

test('the fix link rejects bad patterns without changing anything', () => {
  const { t } = app;
  const plan = buildPlan(['WYROBGWYR'], solvedRow(), 1);
  const before = plan.placements[0].moves;
  assert.equal(t.correctPlacementTarget(0, 'WYRO').success, false);
  assert.equal(t.correctPlacementTarget(0, 'XXXXXXXXX').success, false);
  assert.equal(plan.placements[0].moves, before);
});

test('saving a paint-as-you-go mosaic early leaves out cubes not yet placed', () => {
  const { t } = app;
  const plan = buildPlan(['WYROBGWYR', 'GGGYYYBBB', 'BYBGRGOWO'], paintRow());
  t.applyCubeStartToPlacement(0, scrambled(), 'painted');
  t.markPlaced(plan.placements[0], true);
  assert.match(t.partialSaveWarning(), /1 of 3/);

  const { finalName } = t.saveCurrentLogAsExport('Partial');
  const entry = t.loadSavedExports().find(e => e.name === finalName);
  assert.equal(entry.lines.length, 1);
  assert.equal(entry.lines[0], plan.placements[0].finalStr);
  assert.equal(entry.positions.length, 1);
  assert.equal(entry.positions[0], plan.placements[0].targetLineNum);
  assert.equal(t.exportSolveLogText().trim(), plan.placements[0].finalStr);
});

test('saving a finished mosaic, or a plan without painting, needs no warning', () => {
  const { t } = app;
  const painted = buildPlan(['WYROBGWYR'], paintRow(), 1);
  t.applyCubeStartToPlacement(0, scrambled(), 'painted');
  t.markPlaced(painted.placements[0], true);
  assert.equal(t.partialSaveWarning(), null);

  buildPlan(['WYROBGWYR', 'GGGYYYBBB'], solvedRow());
  assert.equal(t.partialSaveWarning(), null);
  assert.equal(t.logEntriesForSaving().length, 2);
});

test('a progress backup restores the plan exactly, including painted cubes', () => {
  const { t } = app;
  const plan = buildPlan(['WYROBGWYR', 'GGGYYYBBB', 'BYBGRGOWO'], paintRow());
  t.applyCubeStartToPlacement(0, scrambled(), 'painted');
  t.markPlaced(plan.placements[0], true);
  const backup = t.buildPlanBackupJson(plan);
  const snapshot = JSON.stringify(plan.placements);

  app.localStorage.clear();
  t.appState.patternPlanState = null;
  t.appState.solveLog = [];
  assert.equal(t.isPlanBackupJson(backup), true);
  const result = t.restorePlanFromBackupJson(backup);
  assert.equal(result.ok, true);
  assert.equal(result.placed, 1);
  assert.equal(result.total, 3);

  const restored = t.appState.patternPlanState;
  assert.equal(JSON.stringify(restored.placements), snapshot);
  assert.equal(restored.paintAsYouGo, true);
  assert.equal(t.appState.patternTargetInput, plan.targetsInput);
  assert.equal(t.appState.solveLog.length, 3, 'saving later still needs every cube');
  assert.equal(t.loadPlanRunProgress().placements.length, 3, 'kept across a reload');
});

test('a damaged or unrelated file cannot replace the current plan', () => {
  const { t } = app;
  const plan = buildPlan(['WYROBGWYR'], solvedRow(), 1);
  const good = JSON.parse(t.buildPlanBackupJson(plan));
  const damaged = structuredClone(good);
  damaged.plan.placements[0].startStr = 'U'.repeat(54);
  const emptied = structuredClone(good);
  emptied.plan.placements = [];
  assert.equal(t.isPlanBackupJson('not json'), false);
  assert.equal(t.isPlanBackupJson(JSON.stringify({ name: 'Saved mosaic', lines: [] })), false);
  assert.equal(t.restorePlanFromBackupJson(JSON.stringify(damaged)).ok, false);
  assert.equal(t.restorePlanFromBackupJson(JSON.stringify(emptied)).ok, false);
  assert.equal(t.restorePlanFromBackupJson('not json').ok, false);
  assert.equal(t.appState.patternPlanState, plan);
});

test('the backup reminder appears every 100 placed cubes', () => {
  const { t } = app;
  const plan = { placements: Array.from({ length: 250 }, () => ({ placed: false })) };
  const place = n => plan.placements.slice(0, n).forEach(p => { p.placed = true; });
  place(99);
  assert.equal(t.backupReminderDue(plan), false);
  place(100);
  assert.equal(t.backupReminderDue(plan), true);
  t.buildPlanBackupJson(plan);
  plan.lastBackupPlacedCount = 100;
  assert.equal(t.backupReminderDue(plan), false);
  place(200);
  assert.equal(t.backupReminderDue(plan), true);
});

// A stand-in for the file the browser would write to.
function fakeAutoSaveFile(plan, failWith = null) {
  const { t } = app;
  const file = { writes: [] };
  plan.autoSaveId = 'plan-a';
  t.autoSaveLink = {
    fileName: 'progress.json',
    planId: 'plan-a',
    handle: {
      createWritable: async () => {
        if (failWith) { const e = new Error('nope'); e.name = failWith; throw e; }
        let text = '';
        return { write: async (s) => { text = s; }, close: async () => { file.writes.push(text); } };
      },
    },
  };
  t.autoSavePermission = 'granted';
  t.autoSaveFailed = false;
  return file;
}
function endAutoSave() {
  const { t } = app;
  clearTimeout(t.autoSaveTimer);
  t.autoSaveTimer = null;
  t.autoSavePendingPlan = null;
  t.autoSaveLink = null;
  t.autoSavePermission = null;
  t.autoSaveFailed = false;
}

test('auto-save writes a file that restores the latest progress', async () => {
  const { t } = app;
  const plan = buildPlan(['WYROBGWYR', 'GGGYYYBBB'], solvedRow(), 2);
  const file = fakeAutoSaveFile(plan);
  t.markPlaced(plan.placements[0], true);
  t.savePlanRunProgress(plan);
  await t.flushAutoSave();
  endAutoSave();
  assert.equal(file.writes.length, 1);
  assert.equal(t.isPlanBackupJson(file.writes[0]), true);
  const result = t.restorePlanFromBackupJson(file.writes[0]);
  assert.equal(result.ok, true);
  assert.equal(result.placed, 1);
  assert.equal(t.autoSaveStatus(t.appState.patternPlanState), 'unsupported', 'a restored plan needs its file chosen again');
});

test('auto-save leaves the file alone for a different or unfinished plan', async () => {
  const { t } = app;
  const plan = buildPlan(['WYROBGWYR'], solvedRow(), 1);
  const file = fakeAutoSaveFile(plan);
  const newPlan = buildPlan(['GGGYYYBBB'], solvedRow(), 1);
  assert.equal(newPlan.autoSaveId, undefined);
  t.savePlanRunProgress(newPlan);
  await t.flushAutoSave();

  plan.status = 'running';
  t.savePlanRunProgress(plan);
  await t.flushAutoSave();
  endAutoSave();
  assert.equal(file.writes.length, 0);
});

test('a blocked or failed auto-save shows up, and failed saves try again', async () => {
  const { t } = app;
  const plan = buildPlan(['WYROBGWYR'], solvedRow(), 1);
  fakeAutoSaveFile(plan, 'NotAllowedError');
  t.savePlanRunProgress(plan);
  await t.flushAutoSave();
  assert.equal(t.autoSaveStatus(plan), 'paused');

  fakeAutoSaveFile(plan, 'NoModificationAllowedError');
  t.savePlanRunProgress(plan);
  await t.flushAutoSave();
  assert.equal(t.autoSaveStatus(plan), 'failed');

  const handleWorks = fakeAutoSaveFile(plan);
  t.autoSaveFailed = true;
  await t.retryAutoSave(plan);
  assert.equal(t.autoSaveStatus(plan), 'on');
  assert.equal(handleWorks.writes.length, 1);
  endAutoSave();
});

test('typed entry visits every sticker except the centers, once each', () => {
  const { t } = app;
  const order = t.PAINT_ENTRY_ORDER;
  assert.equal(order.length, 48);
  assert.equal(new Set(order).size, 48);
  assert.ok(order.every(i => i >= 0 && i < 54 && i % 9 !== 4));
  assert.equal(order[0], 0);
});

test('a cube that fits a later spot is found, and set aside without turns', () => {
  const { t } = app;
  const start = scrambled();
  const pattern = t.faceGridFromString(start, 'F').flat().map(l => t.CUBE_LETTER_TO_MOSAIC_CODE[l]).join('');
  const plan = buildPlan(['WYROBGWYR', 'GGGYYYBBB', pattern], paintRow());
  assert.equal(t.findFreeSpotForCube(start, plan, 0), 2);

  t.setCubeAsideForPlacement(2, start, 'painted');
  const spot = plan.placements[2];
  assert.equal(spot.setAside, true);
  assert.equal(spot.moveCount, 0);
  assert.equal(spot.startStr, start);
  assert.equal(t.placementNeedsStartChoice(spot, plan), false);
  assert.ok(reachesTarget(spot));
  assert.equal(t.sourceLabelDisplay(spot), 'the cube you set aside for this spot');
  assert.equal(t.findFreeSpotForCube(start, plan, 0), null, 'that spot is taken now');
});

test('no other spot is offered when the cube fits here, or fits nowhere', () => {
  const { t } = app;
  const start = scrambled();
  const pattern = t.faceGridFromString(start, 'F').flat().map(l => t.CUBE_LETTER_TO_MOSAIC_CODE[l]).join('');
  const plan = buildPlan([pattern, 'GGGYYYBBB', pattern], paintRow());
  assert.equal(t.findFreeSpotForCube(start, plan, 0), null);
  const other = buildPlan(['WYROBGWYR', 'GGGYYYBBB'], paintRow(), 2);
  assert.equal(t.findFreeSpotForCube(start, other, 0), null);
});

test('a solved cube is matched to a solid-color spot', () => {
  const { t } = app;
  const plan = buildPlan(['WYROBGWYR', 'OOOOOOOOO'], paintRow(), 2);
  assert.equal(t.findFreeSpotForCube(t.solvedStateString(), plan, 0), 1);
  t.setCubeAsideForPlacement(1, t.solvedStateString(), 'solved');
  assert.equal(plan.placements[1].moveCount, 0);
  assert.equal(plan.placements[1].setAside, true);
  assert.equal(t.placementNeedsStartChoice(plan.placements[1], plan), false);
});

test('a cube placed straight into a later spot is finished and saved', () => {
  const { t } = app;
  const start = scrambled();
  const pattern = t.faceGridFromString(start, 'F').flat().map(l => t.CUBE_LETTER_TO_MOSAIC_CODE[l]).join('');
  const plan = buildPlan(['WYROBGWYR', 'GGGYYYBBB', pattern], paintRow());
  const spot = t.findFreeSpotForCube(start, plan, 0);
  assert.equal(spot, 2);

  assert.equal(t.placeCubeAtSpot(spot, start, 'painted').success, true);
  const p = plan.placements[2];
  assert.equal(p.placed, true);
  assert.equal(p.moveCount, 0);
  assert.equal(p.startStr, start);
  assert.ok(reachesTarget(p));
  assert.equal(t.placementNeedsStartChoice(p, plan), false);
  assert.equal(t.placementNeedsStartChoice(plan.placements[0], plan), true, 'the current spot still needs a cube');
  assert.equal(t.findFreeSpotForCube(start, plan, 0), null, 'that spot is taken now');

  assert.equal(t.logEntriesForSaving().length, 1, 'a placed cube counts for an early save');
  assert.equal(t.logEntriesForSaving()[0].resultStr, start);
  assert.equal(t.loadPlanRunProgress().placements[2].placed, true);
});

test('the walkthrough skips only spots already filled ahead of time', () => {
  const { t } = app;
  const plan = { placements: [{}, { placed: true, placedAhead: true }, { placed: true }, { setAside: true }, { placed: true, placedAhead: true }] };
  const walk = [0, 1, 2, 3, 4];
  assert.equal(t.nextWalkPosition(walk, 0, plan), 2, 'a normally placed cube can still be revisited');
  assert.equal(t.nextWalkPosition(walk, 2, plan), 3, 'a set-aside cube still needs its stop');
  assert.equal(t.nextWalkPosition(walk, 3, plan), -1, 'only filled spots remain, so this is the last stop');
  assert.equal(t.nextWalkPosition(walk, -1, plan), -1);
  plan.placements[1].placed = false; // unchecked by hand, so it needs its stop again
  assert.equal(t.nextWalkPosition(walk, 0, plan), 1);
});

test('the holding directions for a cube that fits match where its stickers really are', () => {
  const { t } = app;
  const start = scrambled();
  const pattern = t.faceGridFromString(start, 'F').flat().map(l => t.CUBE_LETTER_TO_MOSAIC_CODE[l]).join('');
  assert.match(t.fitOrientationLabel(start, pattern), /^Red center faces out, Green center points up$/);
  assert.equal(t.fitOrientationLabel(t.solvedStateString(), 'WYROBGWYR'), '');
});

test('painting a set-aside spot again clears the set-aside note', () => {
  const { t } = app;
  const plan = buildPlan(['OOOOOOOOO'], paintRow(), 1);
  t.setCubeAsideForPlacement(0, t.solvedStateString(), 'solved');
  t.applyCubeStartToPlacement(0, scrambled(), 'painted');
  assert.equal(plan.placements[0].setAside, false);
  assert.ok(reachesTarget(plan.placements[0]));
});

test('a saved mosaic works as the starting pool for a new mosaic', () => {
  const { t } = app;
  const first = buildPlan(['WYROBGWYR', 'GGGYYYBBB', 'BYBGRGOWO'], paintRow());
  first.placements.forEach((p, i) => { t.applyCubeStartToPlacement(i, scrambled(), 'painted'); t.markPlaced(first.placements[i], true); });
  const { finalName, saved } = t.saveCurrentLogAsExport('Reuse test');
  assert.equal(saved, true);
  assert.equal(t.loadSavedExports().find(e => e.name === finalName).lines.length, 3);

  const next = buildPlan(['WRWRWRWRW', 'YOYBYBYOY', 'RWRWRWRWR'], [{ id: 2, type: 'lastExport', exportName: finalName, pasteText: '' }]);
  assert.equal(next.errors.length, 0);
  assert.equal(next.placements.length, 3);
  next.placements.forEach(p => { assert.match(p.sourceLabel, /Reuse test/); assert.ok(reachesTarget(p)); });
});

// ── Reading Ruwix PDFs ──
// A small drawing of a Ruwix page: thumbnail space and section label above a grid.
const PAGE_COLORS = { W: [255, 255, 255], Y: [255, 213, 0], R: [255, 0, 0], O: [255, 153, 0], B: [0, 0, 255], G: [0, 255, 0] };

function blankPage(width, height) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
}

function fillRect(page, x, y, w, h, [r, g, b]) {
  for (let py = y; py < y + h; py++) {
    for (let px = x; px < x + w; px++) {
      const i = (py * page.width + px) * 4;
      page.data[i] = r; page.data[i + 1] = g; page.data[i + 2] = b;
    }
  }
}

const samplePatterns = count => {
  const letters = 'WBGORB';
  return Array.from({ length: count }, (_, n) =>
    Array.from({ length: 9 }, (_, k) => letters[(n * 7 + k * k + k * 3) % letters.length]).join(''));
};

function drawSectionPage(patterns, cubesWide, cubesTall, labelStrokes) {
  const cell = 40, left = 40, top = 300, border = 6;
  const page = blankPage(left + cubesWide * 3 * cell + 200, top + cubesTall * 3 * cell + 60);
  patterns.forEach((pattern, n) => {
    const cubeX = n % cubesWide, cubeY = Math.floor(n / cubesWide);
    [...pattern].forEach((code, k) => {
      fillRect(page, left + (cubeX * 3 + k % 3) * cell, top + (cubeY * 3 + Math.floor(k / 3)) * cell, cell, cell, PAGE_COLORS[code]);
    });
  });
  for (let k = 0; k <= cubesTall; k++) fillRect(page, left, top + k * 3 * cell - border / 2, cubesWide * 3 * cell + border, border, [0, 0, 0]);
  for (let k = 0; k <= cubesWide; k++) fillRect(page, left + k * 3 * cell - border / 2, top, border, cubesTall * 3 * cell + border, [0, 0, 0]);
  labelStrokes.forEach(([x, y, w, h]) => fillRect(page, x, y, w, h, [0, 0, 0]));
  return page;
}

test('a section label above the grid does not invent a white row', () => {
  const { t } = app;
  const patterns = samplePatterns(12);
  // Two wide letter strokes just above the grid, as on "L2": in total nearly as
  // dark as a grid line, which is what used to stretch the grid over the label.
  const page = drawSectionPage(patterns, 3, 4, [[50, 240, 200, 24], [270, 240, 200, 24]]);
  const { cubes, problems } = t.extractPageCubes(page, 3, 4);
  assert.equal([...problems].join(), '');
  assert.equal([...cubes].join(), patterns.join());
});

test('a label wider than a narrow section does not widen the grid', () => {
  const { t } = app;
  const patterns = samplePatterns(4);
  const page = drawSectionPage(patterns, 1, 4, [[20, 200, 90, 24], [120, 200, 90, 24]]);
  const { cubes, problems } = t.extractPageCubes(page, 1, 4);
  assert.equal([...problems].join(), '');
  assert.equal([...cubes].join(), patterns.join());
});

test('a page that does not fit the expected grid is reported, not guessed at', () => {
  const { t } = app;
  const page = drawSectionPage(samplePatterns(12), 3, 4, []);
  assert.ok(t.extractPageCubes(page, 3, 3).problems.length > 0, 'wrong number of rows');
  assert.ok(t.extractPageCubes(page, 2, 4).problems.length > 0, 'wrong number of columns');
  assert.ok(t.extractPageCubes(blankPage(400, 400), 3, 4).problems.length > 0, 'no grid at all');
});

test('a grid stretched up over the label fails the grid line check', () => {
  const { t } = app;
  const page = drawSectionPage(samplePatterns(12), 3, 4, []);
  const stretched = { minX: 40, maxX: 400, minY: 230, maxY: 780 };
  assert.equal(t.gridLinesMatch(page, { minX: 40, maxX: 400, minY: 300, maxY: 780 }, 3, 4), true);
  assert.equal(t.gridLinesMatch(page, stretched, 3, 4), false);
});

// Two sections wide and two bands tall, with Ruwix's long lines at each section's
// left edge and each band's top edge.
function drawOverviewPage(patterns, width, height) {
  const size = 8, left = 60, top = 60;
  const page = blankPage(left + width * 3 * size + 60, top + height * 3 * size + 60);
  patterns.forEach((pattern, n) => {
    const cubeX = n % width, cubeY = Math.floor(n / width);
    [...pattern].forEach((code, k) => {
      const x = left + (cubeX * 3 + k % 3) * size;
      const y = top + (height - 1 - cubeY) * 3 * size + Math.floor(k / 3) * size;
      fillRect(page, x, y, size, size, PAGE_COLORS[code]);
    });
  });
  [0, 3].forEach(cubes => fillRect(page, left + cubes * 3 * size - 1, 10, 2, page.height - 20, [0, 0, 0]));
  [0, 4].forEach(cubes => fillRect(page, 10, top + cubes * 3 * size - 1, page.width - 20, 2, [0, 0, 0]));
  return page;
}

test('page 1 agrees with a correct read of the mosaic', () => {
  const { t } = app;
  const patterns = samplePatterns(36);
  const result = t.compareToOverviewPage(drawOverviewPage(patterns, 6, 6), patterns, 6, 6, 2);
  assert.equal(result.ran, true);
  assert.equal(result.mismatches.length, 0);
});

test('page 1 catches an invented white row, but allows red and orange to blur', () => {
  const { t } = app;
  const patterns = samplePatterns(36);
  const page = drawOverviewPage(patterns, 6, 6);
  const misread = [...patterns];
  misread[10] = 'WWW' + misread[10].slice(0, 6);
  const caught = t.compareToOverviewPage(page, misread, 6, 6, 2);
  assert.equal(caught.ran, true);
  assert.deepEqual([...caught.mismatches].map(m => m.index), [10]);

  const blurred = patterns.map(p => p.replace(/O/g, 'R'));
  assert.equal(t.compareToOverviewPage(page, blurred, 6, 6, 2).mismatches.length, 0);
});

test('page 1 reports that it could not check rather than passing silently', () => {
  const { t } = app;
  const result = t.compareToOverviewPage(blankPage(300, 300), samplePatterns(36), 6, 6, 2);
  assert.equal(result.ran, false);
});

test('correcting from a PDF changes only the cubes that differ and keeps progress', () => {
  const { t } = app;
  const original = ['WYROBGWYR', 'GGGYYYBBB', 'BYBGRGOWO', 'WRWRWRWRW'];
  const plan = buildPlan(original, paintRow(), 2);
  t.appState.patternPlanState = plan;
  plan.placements.forEach((p, i) => t.applyCubeStartToPlacement(i, scrambled(), 'painted'));
  [0, 1, 3].forEach(i => t.markPlaced(plan.placements[i], true));
  const before = JSON.parse(JSON.stringify(plan.placements));

  const fromPdf = ['WYROBGWYR', 'WWWGYYBBB', 'BYBGRGOWW', 'WRWRWRWRW'];
  const diffs = t.planImportDifferences(plan, fromPdf);
  assert.deepEqual([...diffs].map(d => [d.lineNum, d.wasPlaced]), [[2, true], [3, false]]);

  const { updated, redo, failed } = t.applyImportCorrections(plan, diffs);
  assert.equal(updated, 2);
  assert.equal(failed.length, 0);
  assert.equal(redo.length, 1);
  assert.equal(redo[0].lineNum, 2);

  // The cubes that were right are untouched.
  assert.equal(JSON.stringify(plan.placements[0]), JSON.stringify(before[0]));
  assert.equal(JSON.stringify(plan.placements[3]), JSON.stringify(before[3]));
  // The placed one is turned from how it really sits on the board.
  assert.equal(plan.placements[1].placed, false);
  assert.equal(plan.placements[1].startStr, before[1].finalStr);
  assert.ok(reachesTarget(plan.placements[1]));
  // The unplaced one still starts from its own starting state.
  assert.equal(plan.placements[2].startStr, before[2].startStr);
  assert.ok(reachesTarget(plan.placements[2]));

  assert.deepEqual(plan.targetsInput.split('\n').filter(Boolean), fromPdf);
  assert.equal(t.planImportDifferences(plan, fromPdf).length, 0);
});

// ── Online saving ────────────────────────────────────────────────────────────
// A stand-in for GitHub: keeps every version and refuses out-of-date uploads.
function fakeGitHub() {
  const hub = { files: new Map(), versions: [], puts: 0, down: false, reject: null, isPrivate: true, beforePut: null };
  const reply = (status, data, text) => ({ ok: status < 300, status, headers: { get: () => null }, json: async () => data, text: async () => text });
  hub.fetch = async (url, opts = {}) => {
    if (hub.down) throw new TypeError('Failed to fetch');
    if (hub.reject) return reply(hub.reject, {});
    const u = new URL(url);
    const rest = u.pathname.replace('/repos/me/saves', '');
    if (rest === '') return reply(200, { private: hub.isPrivate });
    if (rest === '/commits') return reply(200, hub.versions.filter(v => v.path === u.searchParams.get('path')).reverse().map(v => ({ sha: v.ref, commit: { message: v.message, committer: { date: new Date().toISOString() } } })));
    const path = rest.replace('/contents/', '');
    if (opts.method === 'PUT') {
      if (hub.beforePut) await hub.beforePut(path);
      const { content, sha, message } = JSON.parse(opts.body);
      const now = hub.files.get(path);
      if (now && !sha) return reply(422, {});
      if (now ? now.sha !== sha : sha) return reply(409, {});
      const file = { text: Buffer.from(content, 'base64').toString('utf8'), sha: `blob${++hub.puts}` };
      hub.files.set(path, file);
      hub.versions.push({ path, ref: `commit${hub.puts}`, text: file.text, message });
      return reply(200, { content: { sha: file.sha } });
    }
    const ref = u.searchParams.get('ref');
    if (ref) return reply(200, null, hub.versions.find(v => v.ref === ref && v.path === path).text);
    if (hub.files.has(path)) return reply(200, null, hub.files.get(path).text);
    const inside = [...hub.files].filter(([p]) => p.startsWith(`${path}/`));
    return inside.length ? reply(200, inside.map(([p, f]) => ({ type: 'file', name: p.split('/')[1], sha: f.sha }))) : reply(404, {});
  };
  hub.read = folder => [...hub.files].filter(([p]) => p.startsWith(`${folder}/`)).map(([, f]) => JSON.parse(f.text));
  return hub;
}
const KEY = 'github_pat_test123';

// Each device is its own copy of the app with its own browser storage.
function useDevice(ctx) { app = ctx; return ctx.t; }
async function connectDevice(ctx, hub) {
  const t = useDevice(ctx);
  ctx.TextEncoder = TextEncoder; ctx.btoa = btoa; ctx.AbortController = AbortController;
  t.onlineFetch = hub.fetch;
  await t.connectOnline('me/saves', KEY);
  assert.equal(await t.syncOnline(), true, t.onlineUi.message);
}
function quiet(ctx) { clearTimeout(ctx.t.onlineTimer); ctx.t.onlineTimer = null; }
const place = (t, n) => { const p = t.appState.patternPlanState; t.markPlaced(p.placements[n], true); t.savePlanRunProgress(p); };
const placedCount = t => t.appState.patternPlanState.placements.filter(p => p.placed).length;
const THREE = ['WYROBGWYR', 'GGGYYYBBB', 'RRRRRRRRW'];

test('online saving', async (suite) => {
  const first = app;
  const second = loadApp();
  let hub, a, b;
  const start = async () => {
    for (const ctx of [first, second]) {
      ctx.localStorage.clear();
      quiet(ctx);
      ctx.t.appState.patternPlanState = null;
      ctx.t.appState.patternImportName = null;
      ctx.t.lastKnownSaveVersion = null;
      ctx.t.onlineOutboxMemory = null;
      ctx.t.onlineReadCache.clear();
      ctx.t.onlineSuperseded.clear();
      Object.assign(ctx.t.onlineUi, { phase: 'idle', conflicts: [], busy: false });
    }
    hub = fakeGitHub();
  };
  // Builds a mosaic on the first device and opens it on the second.
  const share = async () => {
    await start();
    useDevice(first);
    a = first.t;
    a.savePlanRunProgress(buildPlan(THREE, solvedRow()));
    await connectDevice(first, hub);
    await connectDevice(second, hub);
    b = second.t;
    await b.openOnlineMosaic(b.loadOnline(), Object.keys(b.loadOnline().meta).find(p => p.startsWith('plans/')));
  };

  await suite.test('a mosaic started on one device opens on another with its placed cubes', async () => {
    await start();
    useDevice(first);
    first.t.savePlanRunProgress(buildPlan(THREE, solvedRow()));
    a = first.t;
    await connectDevice(first, hub);
    place(a, 0);
    await a.syncOnline();
    await connectDevice(second, hub);
    b = second.t;
    const [path, meta] = Object.entries(b.loadOnline().meta)[0];
    assert.deepEqual([meta.placed, meta.total], [1, 3]);
    await b.openOnlineMosaic(b.loadOnline(), path);
    assert.equal(placedCount(b), 1);
    assert.equal(b.appState.patternPlanState.placements.map(p => p.finalStr).join(), a.appState.patternPlanState.placements.map(p => p.finalStr).join());
  });

  await suite.test('newer progress loads by itself on a device with no changes of its own', async () => {
    await share();
    place(a, 0); await a.syncOnline();
    await b.syncOnline();
    assert.equal(placedCount(b), 1);
    place(b, 1); await b.syncOnline();
    await a.syncOnline();
    assert.equal(placedCount(a), 2);
    const before = hub.puts;
    await a.syncOnline(); await b.syncOnline();
    assert.equal(hub.puts, before, 'nothing changed, so nothing should upload');
  });

  await suite.test('changes on two devices are never overwritten without asking', async () => {
    for (const keep of ['device', 'online']) {
      await share();
      place(a, 0); place(a, 1); await a.syncOnline();
      place(b, 2); await b.syncOnline();
      assert.equal(b.onlineUi.conflicts.length, 1);
      assert.equal(hub.read('plans')[0].plan.placements.filter(p => p.placed).length, 2, 'the online copy must be untouched');
      assert.equal(placedCount(b), 1, "the device's copy must be untouched");
      await b.resolveOnlineConflict(b.loadOnline(), b.onlineUi.conflicts[0], keep);
      assert.equal(placedCount(b), keep === 'device' ? 1 : 2);
      const kept = hub.versions.filter(v => v.path.startsWith('plans/')).map(v => JSON.parse(v.text).plan.placements.filter(p => p.placed).length);
      assert.ok(kept.includes(1) && kept.includes(2), 'both copies must be in the history');
      await b.syncOnline(); await a.syncOnline();
      assert.equal(a.onlineUi.conflicts.length + b.onlineUi.conflicts.length, 0);
      assert.equal(placedCount(a), placedCount(b));
    }
  });

  await suite.test('work done offline uploads later, including after a reload', async () => {
    await share();
    hub.down = true;
    place(a, 0);
    assert.equal(await a.syncOnline(), false);
    assert.equal(a.onlineUi.phase, 'offline');
    a.appState.patternPlanState = a.loadPlanRunProgress(); // a reload
    hub.down = false;
    assert.equal(await a.syncOnline(), true);
    assert.equal(a.onlinePendingCount(), 0);
    await b.syncOnline();
    assert.equal(placedCount(b), 1);
  });

  await suite.test('a cube placed during an upload still goes up', async () => {
    await share();
    place(a, 0);
    hub.beforePut = () => { hub.beforePut = null; place(a, 1); };
    await a.syncOnline();
    assert.equal(a.appState.patternPlanState._onlineDirty, true);
    await a.syncOnline();
    await b.syncOnline();
    assert.equal(placedCount(b), 2);
  });

  await suite.test('starting a new mosaic keeps the last one, with changes not uploaded yet', async () => {
    await share();
    place(a, 0);
    useDevice(first);
    a.stashPlanForOnline(a.appState.patternPlanState);
    a.savePlanRunProgress(buildPlan(['WWWWWWWWR'], solvedRow(), 1));
    await a.syncOnline();
    const plans = hub.read('plans');
    assert.equal(plans.length, 2);
    assert.equal(plans.find(p => p.plan.placements.length === 3).plan.placements.filter(p => p.placed).length, 1);
    assert.equal(a.loadOutbox().length, 0);
  });

  await suite.test('an older backup file never replaces newer online progress by itself', async () => {
    await share();
    const old = a.buildPlanBackupJson(a.appState.patternPlanState);
    place(a, 0); await a.syncOnline();
    a.restorePlanFromBackupJson(old);
    await a.syncOnline();
    assert.equal(a.onlineUi.conflicts.length, 1);
    assert.equal(hub.read('plans')[0].plan.placements.filter(p => p.placed).length, 1);
  });

  await suite.test('an open walkthrough is not swapped out from under you', async () => {
    await share();
    place(a, 0); await a.syncOnline();
    b.onlineModalOpen = () => true;
    await b.syncOnline();
    assert.equal(placedCount(b), 0);
    assert.equal(b.onlineUi.newerWaiting, true);
    b.onlineModalOpen = () => false;
    await b.syncOnline();
    assert.equal(placedCount(b), 1);
  });

  await suite.test('going back to an earlier version keeps the later ones', async () => {
    await share();
    place(a, 0); await a.syncOnline();
    place(a, 1); await a.syncOnline();
    const path = `plans/${a.appState.patternPlanState.onlineId}.json`;
    await a.loadOnlineVersions(a.loadOnline(), path);
    const target = a.onlineUi.versions.find(v => /1 of 3/.test(v.text));
    const count = hub.versions.length;
    await a.restoreOnlineVersion(a.loadOnline(), path, target.ref);
    assert.equal(placedCount(a), 1);
    assert.equal(hub.versions.length, count + 1);
    await b.syncOnline();
    assert.equal(placedCount(b), 1);
  });

  await suite.test('saved mosaics sync, rename, delete and come back', async () => {
    await start();
    useDevice(first);
    const lines = [scrambled(), scrambled("R U F'")];
    const file = JSON.stringify({ name: 'Lobster', savedAt: '2026-12-17T12:00:00.000Z', lines });
    a = first.t; b = second.t;
    a.restoreSavedExportFromBackupJson(file);
    b.restoreSavedExportFromBackupJson(file); // the same file restored on both is one mosaic
    await connectDevice(first, hub); await connectDevice(second, hub);
    assert.equal(hub.read('saved').length, 1);
    assert.equal(b.loadSavedExports().length, 1);
    a.renameSavedExport('Lobster', 'Red lobster'); await a.syncOnline(); await b.syncOnline();
    assert.equal(b.loadSavedExports()[0].name, 'Red lobster');
    const path = `saved/${a.loadSavedExports()[0].onlineId}.json`;
    a.deleteSavedExport('Red lobster'); await a.syncOnline(); await b.syncOnline();
    assert.equal(b.loadSavedExports().length, 0);
    assert.equal(hub.read('saved')[0].lines.length, 2, 'deleting keeps the data online');
    await b.setOnlineDeleted(b.loadOnline(), path, false); await a.syncOnline();
    assert.equal(a.loadSavedExports()[0].lines.join(), lines.join());
    assert.equal(b.loadSavedExports().length, 1);
  });

  await suite.test('a browser that lost its data gets it back instead of deleting it online', async () => {
    await share();
    useDevice(first);
    a.restoreSavedExportFromBackupJson(JSON.stringify({ name: 'Cat', lines: [scrambled()] }));
    await a.syncOnline();
    const cfg = a.loadOnline();
    first.localStorage.clear(); a.saveOnline(cfg);
    a.appState.patternPlanState = null;
    await a.syncOnline();
    assert.equal(a.loadSavedExports()[0].name, 'Cat');
    assert.equal(hub.read('plans').length, 1);
  });

  await suite.test('only a private project and a limited key are accepted', async () => {
    await start();
    useDevice(first); a = first.t; a.onlineFetch = hub.fetch;
    await assert.rejects(a.connectOnline('me/saves', 'ghp_everything'), /fine-grained/);
    hub.isPrivate = false;
    await assert.rejects(a.connectOnline('me/saves', KEY), /public/);
    hub.isPrivate = true;
    assert.equal(a.loadOnline(), null);
    await connectDevice(first, hub);
    hub.reject = 401;
    assert.equal(await a.syncOnline(), false);
    assert.equal(a.onlineUi.phase, 'auth');
    a.disconnectOnline();
    assert.equal(first.localStorage.getItem('cubeFaceSolver.online'), null);
    hub.reject = null;
  });

  await suite.test('the access key never ends up in a mosaic or a backup', async () => {
    await share();
    assert.ok(![...hub.files.values()].some(f => f.text.includes(KEY)));
    assert.ok(!a.buildPlanBackupJson(a.appState.patternPlanState).includes(KEY));
  });

  quiet(first); quiet(second);
  app = first;
});
