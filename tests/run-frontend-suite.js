#!/usr/bin/env node
/**
 * MedicaPharmacy - Unified Frontend Test Runner
 * Usage:
 *   node tests/run-frontend-suite.js --quick         (Syntax check + 38 quick baseline cases)
 *   node tests/run-frontend-suite.js --full          (Syntax + Quick 38 + Full Release Gate Suite)
 *   node tests/run-frontend-suite.js --full --filter=RT-12
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT_DIR, SCRIPT_ORDER } = require('./lib/dom-harness');
const { getQuick38Suites } = require('./suites/quick-38-cases');

const args = process.argv.slice(2);
const mode = args.includes('--full') ? 'full' : 'quick';
const filterArg = args.find(a => a.startsWith('--filter='));
const filterText = filterArg ? filterArg.split('=')[1].toLowerCase() : '';
const jsonOutArg = args.find(a => a.startsWith('--out='));
const jsonOutPath = jsonOutArg
    ? path.resolve(ROOT_DIR, jsonOutArg.split('=')[1])
    : path.join(ROOT_DIR, 'tests', 'frontend-test-results.json');

const ANSI = {
    reset: '\x1b[0m',
    green: '\x1b[32m',
    red: '\x1b[31m',
    yellow: '\x1b[33m',
    cyan: '\x1b[36m',
    gray: '\x1b[90m',
    bold: '\x1b[1m'
};

async function runSuiteGroup(groupName, suiteBundle) {
    let passed = 0;
    let failed = 0;
    const records = [];

    console.log(`\n${ANSI.cyan}${ANSI.bold}=== ${groupName} ===${ANSI.reset}`);

    try {
        if (typeof suiteBundle.setup === 'function') {
            await suiteBundle.setup();
        }

        for (const suite of suiteBundle.suites) {
            const matchingTests = filterText
                ? suite.tests.filter(t =>
                    suite.name.toLowerCase().includes(filterText) ||
                    t.id.toLowerCase().includes(filterText) ||
                    t.name.toLowerCase().includes(filterText))
                : suite.tests;

            if (matchingTests.length === 0) continue;

            console.log(`\n${ANSI.bold}${suite.name}${ANSI.reset}`);
            for (const test of matchingTests) {
                const t0 = Date.now();
                let testErr = null;
                let cleanupErr = null;
                try {
                    if (typeof suiteBundle.beforeEach === 'function') {
                        await suiteBundle.beforeEach();
                    }
                    await test.fn();
                } catch (err) {
                    testErr = err;
                } finally {
                    if (typeof suiteBundle.afterEach === 'function') {
                        try {
                            await suiteBundle.afterEach();
                        } catch (cErr) {
                            cleanupErr = cErr;
                        }
                    }
                }
                const ms = Date.now() - t0;
                if (!testErr && !cleanupErr) {
                    passed++;
                    records.push({ id: test.id, suite: suite.name, name: test.name, status: 'PASS', durationMs: ms, error: '' });
                    console.log(`  ${ANSI.green}[PASS]${ANSI.reset} ${test.id}: ${test.name} ${ANSI.gray}(${ms}ms)${ANSI.reset}`);
                } else {
                    failed++;
                    const parts = [];
                    if (testErr) parts.push(testErr && testErr.message ? testErr.message : String(testErr));
                    if (cleanupErr) parts.push(`[afterEach cleanup failed: ${cleanupErr && cleanupErr.message ? cleanupErr.message : String(cleanupErr)}]`);
                    const msg = parts.join(' | ');
                    records.push({ id: test.id, suite: suite.name, name: test.name, status: 'FAIL', durationMs: ms, error: msg });
                    console.log(`  ${ANSI.red}[FAIL]${ANSI.reset} ${test.id}: ${test.name} ${ANSI.gray}(${ms}ms)${ANSI.reset}`);
                    console.log(`         ${ANSI.yellow}-> ${msg}${ANSI.reset}`);
                }
            }
        }
    } finally {
        if (typeof suiteBundle.teardown === 'function') {
            try {
                await suiteBundle.teardown();
            } catch (tErr) {
                failed++;
                const tMsg = `[teardown failed] ${tErr && tErr.message ? tErr.message : String(tErr)}`;
                records.push({ id: `${groupName}-TEARDOWN`, suite: groupName, name: 'Suite group teardown', status: 'FAIL', durationMs: 0, error: tMsg });
                console.log(`  ${ANSI.red}[FAIL]${ANSI.reset} TEARDOWN (${groupName}): ${tMsg}`);
            }
        }
    }

    return { passed, failed, records };
}

function runSyntaxChecks() {
    const records = [];
    let passed = 0;
    let failed = 0;
    console.log(`\n${ANSI.cyan}${ANSI.bold}=== Stage 0: JS Syntax Check (node -c) ===${ANSI.reset}`);
    for (const rel of SCRIPT_ORDER) {
        const t0 = Date.now();
        const abs = path.join(ROOT_DIR, rel);
        const res = spawnSync(process.execPath, ['-c', abs], { encoding: 'utf8' });
        const ms = Date.now() - t0;
        if (res.status === 0) {
            passed++;
            records.push({ id: `SYN-${rel}`, suite: 'Syntax', name: `${rel} valid ES6 syntax`, status: 'PASS', durationMs: ms, error: '' });
            console.log(`  ${ANSI.green}[PASS]${ANSI.reset} ${rel} ${ANSI.gray}(${ms}ms)${ANSI.reset}`);
        } else {
            failed++;
            const errMsg = (res.stderr || res.stdout || 'SyntaxError').trim();
            records.push({ id: `SYN-${rel}`, suite: 'Syntax', name: `${rel} valid ES6 syntax`, status: 'FAIL', durationMs: ms, error: errMsg });
            console.log(`  ${ANSI.red}[FAIL]${ANSI.reset} ${rel}: ${errMsg}`);
        }
    }
    return { passed, failed, records };
}

(async function main() {
    const startMs = Date.now();
    console.log(`${ANSI.bold}MedicaPharmacy Frontend Test Runner [${mode.toUpperCase()}]${ANSI.reset}`);

    let totalPassed = 0;
    let totalFailed = 0;
    const allRecords = [];

    if (!filterText) {
        const syn = runSyntaxChecks();
        totalPassed += syn.passed;
        totalFailed += syn.failed;
        allRecords.push(...syn.records);
    }

    const quickRes = await runSuiteGroup('Quick Dev Baseline (38 Test Cases)', getQuick38Suites());
    totalPassed += quickRes.passed;
    totalFailed += quickRes.failed;
    allRecords.push(...quickRes.records);

    if (mode === 'full') {
        const { getReleaseFullSuites } = require('./suites/release-full-cases');
        const releaseRes = await runSuiteGroup('Full Release Gate Suite (Deep Business, Sync & Security)', getReleaseFullSuites());
        totalPassed += releaseRes.passed;
        totalFailed += releaseRes.failed;
        allRecords.push(...releaseRes.records);
    }

    const durationMs = Date.now() - startMs;
    const summary = {
        mode,
        timestamp: new Date().toISOString(),
        total: totalPassed + totalFailed,
        passed: totalPassed,
        failed: totalFailed,
        durationMs,
        results: allRecords
    };

    fs.writeFileSync(jsonOutPath, JSON.stringify(summary, null, 2), 'utf8');

    console.log(`\n${ANSI.bold}======================================================================${ANSI.reset}`);
    const color = totalFailed === 0 ? ANSI.green : ANSI.red;
    console.log(`${color}${ANSI.bold}   FRONTEND SUMMARY (${mode.toUpperCase()}): ${totalPassed} PASSED | ${totalFailed} FAILED (${durationMs}ms)${ANSI.reset}`);
    console.log(`${ANSI.bold}======================================================================${ANSI.reset}\n`);

    process.exit(totalFailed === 0 ? 0 : 1);
})();
