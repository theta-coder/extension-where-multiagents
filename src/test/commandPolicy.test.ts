import test from 'node:test';
import assert from 'node:assert/strict';
import { ALLOWED_COMMANDS, resolveSafeCommand } from '../utils/commandPolicy';

test('accepts every exact allowlisted command', () => {
    for (const command of ALLOWED_COMMANDS) {
        assert.ok(resolveSafeCommand(command, 'linux'), command);
    }
});

test('normalizes harmless whitespace without invoking a shell', () => {
    const result = resolveSafeCommand('  npm   run   compile  ', 'linux');
    assert.deepEqual(result, { executable: 'npm', args: ['run', 'compile'], display: 'npm run compile' });
});

test('rejects shell chaining and prefix bypass attempts', () => {
    for (const command of [
        'npm test && echo hacked',
        'npm test; echo hacked',
        'npm test | cat',
        'npm test -- --runInBand',
        'npm run build & whoami',
        'python -m pytest && del important.txt',
    ]) {
        assert.equal(resolveSafeCommand(command, 'win32'), undefined, command);
    }
});

test('uses Windows command shims for npm and npx', () => {
    assert.equal(resolveSafeCommand('npm test', 'win32')?.executable, 'npm.cmd');
    assert.equal(resolveSafeCommand('npx tsc --noEmit', 'win32')?.executable, 'npx.cmd');
});
