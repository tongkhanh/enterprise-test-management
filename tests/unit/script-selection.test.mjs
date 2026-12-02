import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { effectiveScriptSuite, groupScriptRevisions, scriptMatchesCase, scriptMatchesEnvironment } from '../../frontend/src/features/automation/scriptSelection.js'

const require = createRequire(import.meta.url)
const { deriveExecutionReadiness } = require('../../services/executionModeService.js')

test('a sole suite is selected automatically and a choice is required among multiple suites', () => {
  const first = ['suite-1', 'Test Cases']
  const second = ['suite-2', 'Regression']
  assert.equal(effectiveScriptSuite([], 'suite-1'), '')
  assert.equal(effectiveScriptSuite([first], ''), 'suite-1')
  assert.equal(effectiveScriptSuite([second], 'suite-1'), 'suite-2')
  assert.equal(effectiveScriptSuite([first, second], ''), '')
  assert.equal(effectiveScriptSuite([first, second], 'suite-2'), 'suite-2')
  assert.equal(effectiveScriptSuite([first, second], 'other-project'), '')
})

test('new draft does not hide the approved revision for the same case and engine', () => {
  const testCase = { _id: 'case-1', status: 'Approved', updatedAt: '2026-11-25T00:00:00.000Z', e2e: { systemProfile: 'profile-1' } }
  const scripts = [
    { _id: 'draft', testCase, engine: 'Playwright', revision: 3, status: 'Validated', sourceCaseUpdatedAt: testCase.updatedAt },
    { _id: 'approved', testCase, engine: 'Playwright', revision: 2, status: 'Approved', sourceCaseUpdatedAt: testCase.updatedAt, runtimeUrl: 'https://example.test' },
    { _id: 'selenium', testCase, engine: 'Selenium', revision: 1, status: 'Approved', sourceCaseUpdatedAt: testCase.updatedAt },
  ]
  const groups = groupScriptRevisions(scripts)
  assert.equal(groups.get('case-1:Playwright').latest._id, 'draft')
  assert.equal(groups.get('case-1:Playwright').approved[0]._id, 'approved')
  assert.equal(groups.get('case-1:Selenium').approved[0]._id, 'selenium')
  assert.equal(deriveExecutionReadiness(testCase, scripts).automationReady, true)
  assert.equal(scriptMatchesEnvironment(scripts[1], 'https://example.test'), true)
  assert.equal(scriptMatchesEnvironment(scripts[1], 'https://other.test'), false)
})

test('an E2E script is stale after the Test Case changes', () => {
  const testCase = { status: 'Approved', updatedAt: '2026-11-25T01:00:00.000Z', e2e: { systemProfile: 'profile-1' } }
  const script = { status: 'Approved', sourceCaseUpdatedAt: '2026-11-25T00:00:00.000Z' }
  assert.equal(scriptMatchesCase(script, testCase), false)
  assert.equal(deriveExecutionReadiness(testCase, [script]).automationReady, false)
})

test('a regular Test Case also requires a matching approved revision', () => {
  const testCase = { status: 'Approved', updatedAt: '2026-11-25T01:00:00.000Z' }
  const script = { status: 'Approved', sourceCaseUpdatedAt: '2026-11-25T00:00:00.000Z' }
  assert.equal(scriptMatchesCase(script, testCase), false)
  assert.equal(deriveExecutionReadiness(testCase, [script]).automationReady, false)
})
