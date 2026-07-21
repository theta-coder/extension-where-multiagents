import test from 'node:test';
import assert from 'node:assert/strict';
import { globToRegExp } from '../utils/glob';

test('matches common recursive exclusion globs', () => {
    assert.ok(globToRegExp('**/.git/**').test('.git/config'));
    assert.ok(globToRegExp('**/node_modules/**').test('packages/app/node_modules/lib/index.js'));
    assert.ok(globToRegExp('**/.env*').test('apps/web/.env.local'));
    assert.ok(globToRegExp('**/*.key').test('certs/private.key'));
});

test('does not exclude unrelated source paths', () => {
    assert.equal(globToRegExp('**/dist/**').test('src/distribution.ts'), false);
    assert.equal(globToRegExp('**/*.key').test('src/keyboard.ts'), false);
});
