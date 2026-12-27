import assert from 'node:assert/strict'
import test from 'node:test'
import { decideAmountDiscrepancy } from './amountPolicy.js'

// Defaults mirror the Client columns in prisma/schema.prisma.
const defaultPolicy = {
  underpaidToleranceEnabled: false,
  underpaidToleranceEgp: 5,
  autoAcceptOverpaid: true,
  overpaidMaxExcessEgp: 100,
}

test('underpayment outside the tolerance goes to review', () => {
  const decision = decideAmountDiscrepancy(defaultPolicy, 15000, 14000)
  assert.equal(decision.outcome, 'UNDERPAID')
  assert.equal(decision.shortageEgp, 10)
})

test('underpayment inside an enabled tolerance is auto-accepted', () => {
  const decision = decideAmountDiscrepancy(
    { ...defaultPolicy, underpaidToleranceEnabled: true, underpaidToleranceEgp: 5 },
    15000,
    14700,
  )
  assert.equal(decision.outcome, 'AUTO_ACCEPT')
  assert.equal(decision.shortageEgp, 3)
  assert.equal(decision.toleranceEgp, 5)
})

test('underpayment just above an enabled tolerance still goes to review', () => {
  const decision = decideAmountDiscrepancy(
    { ...defaultPolicy, underpaidToleranceEnabled: true, underpaidToleranceEgp: 5 },
    15000,
    14400,
  )
  assert.equal(decision.outcome, 'UNDERPAID')
  assert.equal(decision.shortageEgp, 6)
})

test('disabled tolerance means any shortfall goes to review', () => {
  const decision = decideAmountDiscrepancy(
    { ...defaultPolicy, underpaidToleranceEnabled: false, underpaidToleranceEgp: 50 },
    15000,
    14999,
  )
  assert.equal(decision.outcome, 'UNDERPAID')
})

test('overpayment inside the accepted excess is auto-accepted', () => {
  const decision = decideAmountDiscrepancy(defaultPolicy, 15000, 17000)
  assert.equal(decision.outcome, 'AUTO_ACCEPT')
  assert.equal(decision.excessEgp, 20)
})

test('overpayment above the accepted excess goes to review', () => {
  const decision = decideAmountDiscrepancy(defaultPolicy, 15000, 30000)
  assert.equal(decision.outcome, 'OVERPAID')
  assert.equal(decision.excessEgp, 150)
})

test('overpayment goes to review when the merchant turns auto-accept off', () => {
  const decision = decideAmountDiscrepancy({ ...defaultPolicy, autoAcceptOverpaid: false }, 15000, 16000)
  assert.equal(decision.outcome, 'OVERPAID')
})

test('a null accepted excess accepts any overpayment', () => {
  const decision = decideAmountDiscrepancy({ ...defaultPolicy, overpaidMaxExcessEgp: null }, 15000, 900000)
  assert.equal(decision.outcome, 'AUTO_ACCEPT')
})

test('matching amounts are auto-accepted', () => {
  assert.equal(decideAmountDiscrepancy(defaultPolicy, 15000, 15000).outcome, 'AUTO_ACCEPT')
})
