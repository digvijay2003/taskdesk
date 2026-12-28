// scripts/ios-test-failures.mjs: the failing iPhone tests and their messages from xcresulttool's test tree.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failures, summary } from './ios-test-failures.mjs'

const TREE = {
  testNodes: [{
    name: 'Dreamshift', nodeType: 'Test Plan', result: 'Failed', children: [{
      name: 'DreamshiftTests', nodeType: 'Unit test bundle', result: 'Failed', children: [
        { name: 'CareTests', nodeType: 'Test Suite', result: 'Failed', children: [
          { name: 'testKindCases()', nodeType: 'Test Case', nodeIdentifier: 'CareTests/testKindCases()', result: 'Failed', children: [
            { name: 'CareTests.swift:42: XCTAssertEqual failed: ("Nachts") is not equal to ("Nightly") - case 1', nodeType: 'Failure Message', result: 'Failed' },
            { name: 'CareTests.swift:42: XCTAssertEqual failed: ("A | B") - case 2', nodeType: 'Failure Message', result: 'Failed' },
          ] },
          { name: 'testOk()', nodeType: 'Test Case', nodeIdentifier: 'CareTests/testOk()', result: 'Passed' },
        ] },
        { name: 'ShownTests', nodeType: 'Test Suite', result: 'Failed', children: [
          { name: 'testCrash()', nodeType: 'Test Case', nodeIdentifier: 'ShownTests/testCrash()', result: 'Failed', children: [] },
        ] },
      ],
    }],
  }],
}

test('failures: every message under its test; a failed test without one is named too', () => {
  const list = failures(TREE)
  assert.equal(list.length, 3)
  assert.deepEqual(list[0], { test: 'CareTests/testKindCases()', message: 'CareTests.swift:42: XCTAssertEqual failed: ("Nachts") is not equal to ("Nightly") - case 1' })
  assert.equal(list[1].test, 'CareTests/testKindCases()')
  assert.deepEqual(list[2], { test: 'ShownTests/testCrash()', message: '(failed without a message)' })
  assert.deepEqual(failures({}), [])
  assert.deepEqual(failures(null), [])
})

test('summary: a table with escaped pipes; none says so', () => {
  const s = summary(failures(TREE), 'Unit tests')
  assert.match(s, /^### Unit tests: 3 failures/)
  assert.match(s, /\| CareTests\/testKindCases\(\) \| .*"A \\\| B"/)
  assert.match(summary([], 'Unit tests'), /0 failures[\s\S]*No failure messages/)
})
