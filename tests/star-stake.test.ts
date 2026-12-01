import { test } from 'bun:test'
import { runIsolatedSuite } from './helpers/run-isolated-suite'

// Module mocks and browser globals must not leak into other suites.
test('star-stake behavior (isolated browser/module fixtures)', () => runIsolatedSuite('star-stake'), 30_000)
