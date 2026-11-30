import test from 'node:test';
import assert from 'node:assert/strict';
import User from '../database/models/userModel';
import walletTransactionModel from '../database/models/walletTransactionModel';
import { creditWallet, debitWallet, WalletError } from '../services/walletService';
import { calculateSpendWithProfit, inrToPaise } from '../services/billingService';

test('calculateSpendWithProfit applies profit margin and inrToPaise converts cleanly', () => {
  const breakdown = calculateSpendWithProfit({
    geminiInputTokens: 1000,
    geminiOutputTokens: 1000,
    ocrPages: 1,
    gcsStorageGb: 0,
    gcsEgressGb: 0,
    profitMarginPercent: 30,
  });

  // 0.15 + 0.60 + 0.80 + 0.30 = 1.85 base; 30% profit = 0.555 -> 0.56; total = 2.405 -> 2.41
  assert.equal(breakdown.baseCostInr, 1.85);
  assert.equal(breakdown.profitInr, 0.56);
  assert.equal(breakdown.finalChargeInr, 2.41);
  assert.equal(inrToPaise(breakdown.finalChargeInr), 241);
});

test('debitWallet removes pre-inserted ledger row and throws 402 on insufficient balance', async (t) => {
  let deletedFilter: unknown = null;

  t.mock.method(walletTransactionModel, 'create', async () => ({ _id: 'tx_1' } as any));
  t.mock.method(walletTransactionModel, 'deleteOne', async (filter: unknown) => {
    deletedFilter = filter;
    return { deletedCount: 1 } as any;
  });
  t.mock.method(User, 'findOneAndUpdate', async () => null);
  t.mock.method(User, 'findById', async () => ({ _id: 'user_1', walletBalanceInr: 5 } as any));

  await assert.rejects(
    () =>
      debitWallet({
        userId: 'user_1',
        amountInr: 20,
        reason: 'grading_usage',
        referenceId: 'req_1',
      }),
    (err: unknown) => err instanceof WalletError && err.code === 402
  );

  assert.deepEqual(deletedFilter, { _id: 'tx_1' });
});

test('debitWallet is idempotent when referenceId triggers duplicate key (11000)', async (t) => {
  let updateCalled = false;

  t.mock.method(walletTransactionModel, 'create', async () => {
    const err: any = new Error('Duplicate key');
    err.code = 11000;
    throw err;
  });
  t.mock.method(User, 'findOneAndUpdate', async () => {
    updateCalled = true;
    return null;
  });
  t.mock.method(User, 'findById', () => ({
    lean: async () => ({ _id: 'user_1', walletBalanceInr: 42 }),
  }) as any);

  const balance = await debitWallet({
    userId: 'user_1',
    amountInr: 14,
    reason: 'grading_usage',
    referenceId: 'req_dup',
  });

  assert.equal(updateCalled, false);
  assert.equal(balance, 42);
});

test('creditWallet is idempotent when referenceId triggers duplicate key (11000)', async (t) => {
  let updateCalled = false;

  t.mock.method(walletTransactionModel, 'create', async () => {
    const err: any = new Error('Duplicate key');
    err.code = 11000;
    throw err;
  });
  t.mock.method(User, 'findByIdAndUpdate', async () => {
    updateCalled = true;
    return null;
  });
  t.mock.method(User, 'findById', () => ({
    lean: async () => ({ _id: 'user_1', walletBalanceInr: 100 }),
  }) as any);

  const balance = await creditWallet({
    userId: 'user_1',
    amountInr: 100,
    reason: 'wallet_recharge',
    referenceId: 'order_dup',
  });

  assert.equal(updateCalled, false);
  assert.equal(balance, 100);
});
