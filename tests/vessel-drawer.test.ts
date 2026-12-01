import { test } from 'bun:test'
import { runIsolatedSuite } from './helpers/run-isolated-suite'

// Module mocks and browser globals must not leak into other suites.
test('vessel-drawer behavior (isolated browser/module fixtures)', () => runIsolatedSuite('vessel-drawer'), 30_000)
