import { test } from 'bun:test'
import { runIsolatedSuite } from './helpers/run-isolated-suite'

// Module mocks and browser globals must not leak into other suites.
test('live-standings behavior (isolated browser/module fixtures)', () => runIsolatedSuite('live-standings'), 30_000)
