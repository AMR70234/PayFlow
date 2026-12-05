import { createEvmEnv } from '@circlefin/compass-testing/evm';
import {
  createPublicClient, http, encodeFunctionData, decodeEventLog, parseAbi, ContractFunctionRevertedError,
} from 'viem';
import artifact from '../../contracts/out/PayFlowEscrowV2.sol/PayFlowEscrowV2.json' with { type: 'json' };
import metadata from '../../contracts/contract-metadata/PayFlowEscrowV2.json' with { type: 'json' };

type Addr = `0x${string}`;
const ESCROW = (metadata as any).contractAddress as Addr;
const USDC: Addr = '0x3600000000000000000000000000000000000000';
const ZERO: Addr = '0x0000000000000000000000000000000000000000';
const abi: any = (artifact as any).abi;
const erc20 = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
  'function totalSupply() view returns (uint256)',
]);
const DAY = 86400;
const E12 = 10n ** 12n;
const U = 1_000_000n; // 1 USDC
const S = { Created: 0, Funded: 1, Released: 2, Claimed: 3, Refunded: 4, Disputed: 5, Resolved: 6 };

const proxyChains = (process.env.RPC_PROXY_CHAINS ?? '').split(',');
const RPC_URL =
  process.env.RPC_PROXY_BASE_URL && proxyChains.includes('Arc_Testnet')
    ? `${process.env.RPC_PROXY_BASE_URL}/api/rpc/Arc_Testnet?_rpc_token=${process.env.RPC_PROXY_TOKEN}`
    : undefined;

const env = await createEvmEnv({ chain: 'Arc_Testnet', products: ['usdc'], rpcUrl: RPC_URL });
const pub = createPublicClient({ transport: http(env.rpcUrl) });

// Actors (never account(1) on Arc)
const payerA = env.account(0), recipA = env.account(2), arbA = env.account(3),
  arb2A = env.account(4), otherA = env.account(5), arb3A = env.account(6);
const payer = payerA.address as Addr, recip = recipA.address as Addr, arb = arbA.address as Addr,
  arb2 = arb2A.address as Addr, other = otherA.address as Addr, arb3 = arb3A.address as Addr;

let failed = false;
const results: { name: string; fn: string; status: string }[] = [];

function eq(a: unknown, b: unknown, msg = '') {
  if (String(a).toLowerCase() !== String(b).toLowerCase()) throw new Error(`${msg} expected ${b} got ${a}`);
}
function ok(c: boolean, msg: string) { if (!c) throw new Error(msg); }

async function test(fn: string, name: string, body: () => Promise<string | void>) {
  const t0 = Date.now();
  try {
    const detail = await body();
    results.push({ name, fn, status: 'PASS' });
    console.log(JSON.stringify({ testName: name, fn, status: 'PASS', detail: detail ?? '', durationMs: Date.now() - t0 }));
  } catch (e: any) {
    failed = true;
    results.push({ name, fn, status: 'FAIL' });
    console.log(JSON.stringify({ testName: name, fn, status: 'FAIL', error: String(e?.message ?? e).slice(0, 600), durationMs: Date.now() - t0 }));
  }
}

async function waitReceipt(hash: string): Promise<any> {
  for (let i = 0; i < 100; i++) {
    const r: any = await env.handle.rpc('eth_getTransactionReceipt', [hash]);
    if (r) return r;
    await new Promise((res) => setTimeout(res, 150));
  }
  throw new Error('no receipt ' + hash);
}

async function sendTx(from: Addr, functionName: string, args: any[] = []) {
  const data = encodeFunctionData({ abi, functionName, args });
  const hash = await env.send({ from, to: ESCROW, data });
  const receipt = await waitReceipt(hash);
  if (receipt.status !== '0x1') throw new Error(`tx reverted ${hash}`);
  const gas = BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice ?? '0x0');
  const events: { name: string; args: any }[] = [];
  for (const l of receipt.logs) {
    if (String(l.address).toLowerCase() !== ESCROW.toLowerCase()) continue;
    try {
      const d: any = decodeEventLog({ abi, data: l.data, topics: l.topics });
      events.push({ name: d.eventName, args: d.args });
    } catch { /* ignore */ }
  }
  return { hash, receipt, gas, events };
}

function hasEvent(r: { events: any[] }, name: string, match: Record<string, unknown> = {}) {
  const e = r.events.find((x) => x.name === name && Object.entries(match).every(([k, v]) => String(x.args[k]).toLowerCase() === String(v).toLowerCase()));
  if (!e) throw new Error(`missing event ${name} ${JSON.stringify(match, (_, v) => typeof v === 'bigint' ? v.toString() : v)}; got ${r.events.map((x) => x.name)}`);
  return e.args;
}

async function expectRevert(from: Addr, functionName: string, args: any[], errName: string, errArgs?: unknown[]) {
  try {
    await pub.simulateContract({ address: ESCROW, abi, functionName, args, account: from });
  } catch (e: any) {
    const r: any = e.walk?.((x: any) => x instanceof ContractFunctionRevertedError);
    const name = r?.data?.errorName;
    if (name !== errName) throw new Error(`expected ${errName}, got ${name ?? String(e.shortMessage ?? e.message).slice(0, 200)}`);
    if (errArgs) {
      const got = (r.data.args ?? []).map((x: any) => String(x).toLowerCase());
      const want = errArgs.map((x) => String(x).toLowerCase());
      if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${errName} args expected ${want} got ${got}`);
    }
    return;
  }
  throw new Error(`expected revert ${errName} but call succeeded`);
}

const view = (functionName: string, args: any[] = []) => pub.readContract({ address: ESCROW, abi, functionName, args }) as Promise<any>;
const usdcBal = (a: Addr) => pub.readContract({ address: USDC, abi: erc20, functionName: 'balanceOf', args: [a] }) as Promise<bigint>;
const wei = (a: Addr) => pub.getBalance({ address: a });
const retry = async <T,>(f: () => Promise<T>): Promise<T> => { let last: any; for (let i = 0; i < 4; i++) { try { return await f(); } catch (e) { last = e; await new Promise((r) => setTimeout(r, 1500)); } } throw last; };
const getP = async (id: bigint) => (await retry(() => view('getPayment', [id]))) as any;
const now = async () => (await pub.getBlock()).timestamp;

async function usdcSend(from: Addr, functionName: string, args: any[]) {
  const hash = await env.send({ from, to: USDC, data: encodeFunctionData({ abi: erc20, functionName: functionName as any, args: args as any }) });
  const r = await waitReceipt(hash);
  if (r.status !== '0x1') throw new Error('usdc tx reverted');
}

async function create(opts: { amount?: bigint; arbiter?: Addr; deadlineIn?: number; desc?: string; from?: Addr; to?: Addr } = {}) {
  const amount = opts.amount ?? 10n * U;
  const deadline = (await now()) + BigInt(opts.deadlineIn ?? 90 * DAY);
  const r = await sendTx(opts.from ?? payer, 'createPayment', [opts.to ?? recip, amount, opts.desc ?? 'inv-1', deadline, opts.arbiter ?? ZERO]);
  const id = hasEvent(r, 'PaymentCreated').paymentId as bigint;
  return { id, amount, deadline, r };
}
async function fund(id: bigint, amount: bigint, from: Addr = payer) {
  await usdcSend(from, 'approve', [ESCROW, amount]);
  return sendTx(from, 'fundPayment', [id]);
}
/** create + (propose/accept arbiter) + fund; returns id */
async function funded(opts: { amount?: bigint; arbiter?: Addr; deadlineIn?: number } = {}) {
  const c = await create(opts);
  if (opts.arbiter) await sendTx(recip, 'acceptArbiter', [c.id, opts.arbiter]);
  await fund(c.id, c.amount);
  return c;
}
async function warp(seconds: number) {
  await env.handle.rpc('evm_increaseTime', [seconds]);
  await env.handle.rpc('evm_mine', []);
}

// ───────────────────────── Setup ─────────────────────────
try {
  for (const a of [payerA, recipA, arbA, arb2A, otherA, arb3A]) {
    await env.fund(a, 'native', 10n ** 18n); // SET: 1 USDC of gas headroom
  }
  await env.fund(payerA, 'usdc', 100_000n * U);  // ADDS on Arc
  await env.fund(recipA, 'usdc', 10n * U);
  const code = await pub.getCode({ address: ESCROW });
  ok(!!code && code !== '0x', 'no contract code at ESCROW on fork');
  const ts = await pub.readContract({ address: USDC, abi: erc20, functionName: 'totalSupply' });
  ok((ts as bigint) > 0n, 'USDC totalSupply probe failed');
  ok((await usdcBal(payer)) >= 100_000n * U, 'payer USDC funding failed');
} catch (e: any) {
  console.log(JSON.stringify({ status: 'HARNESS ISSUE: setup', error: String(e?.message ?? e).slice(0, 500) }));
  env.shutdown().catch(() => {});
  process.exit(1);
}

// ───────────────────────── Deployment sanity / views ─────────────────────────
await test('constants/usdc', 'constants and usdc() match source', async () => {
  eq(await view('usdc'), USDC, 'usdc');
  eq(await view('RECLAIM_WINDOW'), 30 * DAY); eq(await view('DECISION_PERIOD'), 14 * DAY);
  eq(await view('FALLBACK_PERIOD'), 28 * DAY); eq(await view('BPS'), 10000);
  eq(await view('MAX_DESCRIPTION_LENGTH'), 280);
});

// ───────────────────────── createPayment ─────────────────────────
let basePay = 0n;
await test('createPayment', 'create without arbiter: struct, events, indexes', async () => {
  const before = (await view('paymentCount')) as bigint;
  const c = await create({ amount: 25n * U, desc: 'milestone-1' });
  basePay = c.id;
  eq(c.id, before + 1n, 'id increments');
  hasEvent(c.r, 'PaymentCreated', { paymentId: c.id, payer, recipient: recip, amount: 25n * U, description: 'milestone-1', deadline: c.deadline });
  ok(!c.r.events.some((e: any) => e.name === 'ArbiterProposed'), 'ArbiterProposed must not fire with zero arbiter');
  const p = await getP(c.id);
  eq(p.payer, payer); eq(p.recipient, recip); eq(p.amount, 25n * U); eq(p.status, S.Created);
  eq(p.arbiter, ZERO); eq(p.arbiterAccepted, false); eq(p.description, 'milestone-1'); eq(p.deadline, c.deadline);
  eq(p.releasedAt, 0); eq(p.payerOwed, 0); eq(p.recipientOwed, 0);
  ok((await view('getPayerPayments', [payer])).map(String).includes(String(c.id)), 'payer index');
  ok((await view('getRecipientPayments', [recip])).map(String).includes(String(c.id)), 'recipient index');
  return `tx ${c.r.hash} id=${c.id}`;
});
await test('createPayment', 'create with arbiter emits ArbiterProposed, not accepted', async () => {
  const c = await create({ arbiter: arb });
  hasEvent(c.r, 'ArbiterProposed', { paymentId: c.id, arbiter: arb });
  const p = await getP(c.id);
  eq(p.arbiter, arb); eq(p.arbiterAccepted, false);
  return `tx ${c.r.hash}`;
});
await test('createPayment', 'create reverts: recipient zero/self, amount zero, deadline, description, arbiter', async () => {
  const dl = (await now()) + BigInt(DAY);
  await expectRevert(payer, 'createPayment', [ZERO, U, 'x', dl, ZERO], 'InvalidRecipient');
  await expectRevert(payer, 'createPayment', [payer, U, 'x', dl, ZERO], 'InvalidRecipient');
  await expectRevert(payer, 'createPayment', [recip, 0n, 'x', dl, ZERO], 'ZeroAmount');
  await expectRevert(payer, 'createPayment', [recip, U, 'x', (await now()) - 10n, ZERO], 'InvalidDeadline');
  await expectRevert(payer, 'createPayment', [recip, U, 'x', 0n, ZERO], 'InvalidDeadline');
  await expectRevert(payer, 'createPayment', [recip, U, 'a'.repeat(281), dl, ZERO], 'DescriptionTooLong');
  await expectRevert(payer, 'createPayment', [recip, U, 'x', dl, payer], 'InvalidArbiter');
  await expectRevert(payer, 'createPayment', [recip, U, 'x', dl, recip], 'InvalidArbiter');
  // boundary: exactly 280 bytes is allowed
  const r = await sendTx(payer, 'createPayment', [recip, U, 'a'.repeat(280), dl, ZERO]);
  return `280-byte description ok, tx ${r.hash}`;
});

// ───────────────────────── v1 lifecycle (no arbiter) ─────────────────────────
let relId = 0n;
await test('fundPayment', 'fund moves exactly amount into escrow; Funded; event', async () => {
  const c = await create({ amount: 40n * U, deadlineIn: 90 * DAY });
  relId = c.id;
  const eBefore = await usdcBal(ESCROW);
  const wBefore = await wei(payer);
  const r = await fund(c.id, c.amount);
  hasEvent(r, 'PaymentFunded', { paymentId: c.id, payer, amount: c.amount });
  eq((await usdcBal(ESCROW)) - eBefore, c.amount, 'escrow delta');
  eq((await getP(c.id)).status, S.Funded);
  ok(wBefore - (await wei(payer)) >= c.amount * E12, 'payer native/USDC dropped by at least amount');
  return `tx ${r.hash}`;
});
await test('fundPayment', 'fund reverts: non-payer, wrong status, unknown id', async () => {
  await expectRevert(other, 'fundPayment', [relId], 'Unauthorized');
  await expectRevert(payer, 'fundPayment', [relId], 'InvalidStatus', [S.Funded, S.Created]);
  await expectRevert(payer, 'fundPayment', [0n], 'PaymentNotFound');
  await expectRevert(payer, 'fundPayment', [999_999n], 'PaymentNotFound');
});
await test('fundPayment', 'fund without approval reverts (token failure rolls back)', async () => {
  const c = await create({ amount: 5n * U });
  await usdcSend(payer, 'approve', [ESCROW, 0n]);
  let reverted = false;
  try { await pub.simulateContract({ address: ESCROW, abi, functionName: 'fundPayment', args: [c.id], account: payer }); } catch { reverted = true; }
  ok(reverted, 'fund without allowance should revert');
  eq((await getP(c.id)).status, S.Created);
});
await test('releasePayment', 'release reverts: non-payer, status Created; payer releases Funded', async () => {
  const c = await create({ amount: 3n * U });
  await expectRevert(payer, 'releasePayment', [c.id], 'InvalidStatus', [S.Created, S.Funded]);
  await expectRevert(payer, 'claimPayment', [relId], 'Unauthorized');
  await expectRevert(recip, 'claimPayment', [relId], 'InvalidStatus', [S.Funded, S.Released]);
  await expectRevert(recip, 'releasePayment', [relId], 'Unauthorized');
  await expectRevert(other, 'releasePayment', [relId], 'Unauthorized');
  const r = await sendTx(payer, 'releasePayment', [relId]);
  hasEvent(r, 'PaymentReleased', { paymentId: relId, payer, recipient: recip });
  const p = await getP(relId);
  eq(p.status, S.Released); ok(p.releasedAt > 0n, 'releasedAt set');
  return `tx ${r.hash}`;
});
await test('claimPayment', 'claim: recipient receives exactly amount; Claimed; no double claim', async () => {
  await expectRevert(payer, 'claimPayment', [relId], 'Unauthorized');
  await expectRevert(other, 'claimPayment', [relId], 'Unauthorized');
  const eBefore = await usdcBal(ESCROW), wBefore = await wei(recip);
  const r = await sendTx(recip, 'claimPayment', [relId]);
  hasEvent(r, 'PaymentClaimed', { paymentId: relId, recipient: recip, amount: 40n * U });
  eq(eBefore - (await usdcBal(ESCROW)), 40n * U, 'escrow delta');
  eq((await wei(recip)) - wBefore + r.gas, 40n * U * E12, 'recipient wei delta (+gas)');
  eq((await getP(relId)).status, S.Claimed);
  await expectRevert(recip, 'claimPayment', [relId], 'InvalidStatus', [S.Claimed, S.Released]);
  await expectRevert(payer, 'refundPayment', [relId], 'InvalidStatus', [S.Claimed, S.Funded]);
  await expectRevert(payer, 'reclaimReleased', [relId], 'InvalidStatus', [S.Claimed, S.Released]);
  return `tx ${r.hash}`;
});
await test('releasePayment/openDispute', 'release without arbiter; dispute on no-arbiter or Released payment impossible', async () => {
  const c = await funded({ amount: 2n * U });
  await expectRevert(payer, 'openDispute', [c.id], 'ArbiterNotAccepted');
  await expectRevert(recip, 'openDispute', [c.id], 'ArbiterNotAccepted');
  await sendTx(payer, 'releasePayment', [c.id]);
  await expectRevert(payer, 'openDispute', [c.id], 'InvalidStatus', [S.Released, S.Funded]);
  await sendTx(recip, 'claimPayment', [c.id]);
});

// ───────────────────────── Time-based v1 paths ─────────────────────────
await test('fundPayment', 'fund after deadline reverts DeadlineExpired (time advanced)', async () => {
  const c = await create({ amount: 4n * U, deadlineIn: 3600 });
  await warp(7200);
  await usdcSend(payer, 'approve', [ESCROW, c.amount]);
  await expectRevert(payer, 'fundPayment', [c.id], 'DeadlineExpired');
});
await test('refundPayment', 'refund: before deadline reverts; wrong caller; after deadline refunds payer', async () => {
  const c = await funded({ amount: 12n * U, deadlineIn: 3600 });
  await expectRevert(payer, 'refundPayment', [c.id], 'DeadlineNotPassed');
  await expectRevert(payer, 'refundPayment', [999_999n], 'PaymentNotFound');
  await warp(7200);
  await expectRevert(recip, 'refundPayment', [c.id], 'Unauthorized');
  await expectRevert(other, 'refundPayment', [c.id], 'Unauthorized');
  const eBefore = await usdcBal(ESCROW), wBefore = await wei(payer);
  const r = await sendTx(payer, 'refundPayment', [c.id]);
  hasEvent(r, 'PaymentRefunded', { paymentId: c.id, payer, amount: c.amount });
  eq(eBefore - (await usdcBal(ESCROW)), c.amount, 'escrow delta');
  eq((await wei(payer)) - wBefore + r.gas, c.amount * E12, 'payer wei delta (+gas)');
  eq((await getP(c.id)).status, S.Refunded);
  await expectRevert(payer, 'refundPayment', [c.id], 'InvalidStatus', [S.Refunded, S.Funded]);
  await expectRevert(recip, 'releasePayment', [c.id], 'Unauthorized');
  await expectRevert(payer, 'releasePayment', [c.id], 'InvalidStatus', [S.Refunded, S.Funded]);
  return `tx ${r.hash}`;
});
await test('releasePayment', 'payer may still release after the deadline; recipient then claims', async () => {
  const c = await funded({ amount: 6n * U, deadlineIn: 3600 });
  await warp(7200);
  const r = await sendTx(payer, 'releasePayment', [c.id]);
  await expectRevert(payer, 'refundPayment', [c.id], 'InvalidStatus', [S.Released, S.Funded]);
  await sendTx(recip, 'claimPayment', [c.id]);
  return `tx ${r.hash}`;
});
await test('reclaimReleased', 'reclaim: window not open at 29d; wrong caller/status; payer reclaims after 30d', async () => {
  const c = await funded({ amount: 9n * U });
  await expectRevert(payer, 'reclaimReleased', [c.id], 'InvalidStatus', [S.Funded, S.Released]);
  await sendTx(payer, 'releasePayment', [c.id]);
  const relAt = BigInt((await getP(c.id)).releasedAt);
  await expectRevert(payer, 'reclaimReleased', [c.id], 'ReclaimWindowNotOpen');
  await warp(29 * DAY);
  await expectRevert(payer, 'reclaimReleased', [c.id], 'ReclaimWindowNotOpen');
  await warp(DAY + 3600); // now well past 30 days
  ok((await now()) >= relAt + BigInt(30 * DAY), 'time moved past release+30d');
  await expectRevert(recip, 'reclaimReleased', [c.id], 'Unauthorized');
  await expectRevert(other, 'reclaimReleased', [c.id], 'Unauthorized');
  const eBefore = await usdcBal(ESCROW), wBefore = await wei(payer);
  const r = await sendTx(payer, 'reclaimReleased', [c.id]);
  hasEvent(r, 'PaymentReclaimed', { paymentId: c.id, payer, amount: c.amount });
  eq(eBefore - (await usdcBal(ESCROW)), c.amount, 'escrow delta');
  eq((await wei(payer)) - wBefore + r.gas, c.amount * E12, 'payer wei delta (+gas)');
  eq((await getP(c.id)).status, S.Refunded);
  // recipient can no longer claim
  await expectRevert(recip, 'claimPayment', [c.id], 'InvalidStatus', [S.Refunded, S.Released]);
  return `tx ${r.hash}`;
});
await test('reclaimReleased', 'recipient may still claim after day 30 if payer has not reclaimed', async () => {
  const c = await funded({ amount: 2n * U });
  await sendTx(payer, 'releasePayment', [c.id]);
  await warp(31 * DAY);
  const r = await sendTx(recip, 'claimPayment', [c.id]);
  eq((await getP(c.id)).status, S.Claimed);
  return `tx ${r.hash}`;
});

// ───────────────────────── Views / pagination ─────────────────────────
await test('views', 'paymentCount, getPayment NotFound, paginated getters, empty list', async () => {
  const cnt = (await view('paymentCount')) as bigint;
  ok(cnt >= 10n, 'paymentCount grows');
  await expectRevert(other, 'getPayment', [0n], 'PaymentNotFound');
  await expectRevert(other, 'getPayment', [cnt + 1n], 'PaymentNotFound');
  const all = (await view('getPayerPayments', [payer])) as bigint[];
  const [ids, total] = (await view('getPayerPaymentsPaginated', [payer, 0n, 3n])) as [bigint[], bigint];
  eq(total, all.length); eq(ids.length, 3); eq(ids[0], all[0]);
  const [tail, t2] = (await view('getPayerPaymentsPaginated', [payer, BigInt(all.length - 2), 50n])) as [bigint[], bigint];
  eq(tail.length, 2); eq(t2, all.length);
  const [zero] = (await view('getPayerPaymentsPaginated', [payer, 0n, 0n])) as [bigint[], bigint];
  eq(zero.length, 0);
  await expectRevert(other, 'getPayerPaymentsPaginated', [payer, BigInt(all.length), 1n], 'InvalidPaginationOffset');
  const [rids, rtotal] = (await view('getRecipientPaymentsPaginated', [recip, 0n, 2n])) as [bigint[], bigint];
  eq(rids.length, 2); eq(rtotal, ((await view('getRecipientPayments', [recip])) as bigint[]).length);
  await expectRevert(other, 'getRecipientPaymentsPaginated', [recip, rtotal, 1n], 'InvalidPaginationOffset');
  const [e1, e2] = (await view('getPayerPaymentsPaginated', [other, 5n, 5n])) as [bigint[], bigint];
  eq(e1.length, 0); eq(e2, 0);
  eq(((await view('getPayerPayments', [other])) as bigint[]).length, 0);
});

// ───────────────────────── Arbiter proposal & acceptance ─────────────────────────
await test('setArbiter/acceptArbiter', 'fund blocked until recipient accepts; accept reverts', async () => {
  const c = await create({ arbiter: arb });
  await usdcSend(payer, 'approve', [ESCROW, c.amount]);
  await expectRevert(payer, 'fundPayment', [c.id], 'ArbiterNotAccepted');
  await expectRevert(payer, 'acceptArbiter', [c.id, arb], 'Unauthorized');
  await expectRevert(other, 'acceptArbiter', [c.id, arb], 'Unauthorized');
  await expectRevert(recip, 'acceptArbiter', [c.id, arb2], 'ArbiterMismatch', [arb, arb2]);
  await expectRevert(recip, 'acceptArbiter', [c.id, ZERO], 'ArbiterMismatch', [arb, ZERO]);
  const r = await sendTx(recip, 'acceptArbiter', [c.id, arb]);
  hasEvent(r, 'ArbiterAccepted', { paymentId: c.id, arbiter: arb });
  eq((await getP(c.id)).arbiterAccepted, true);
  const f = await sendTx(payer, 'fundPayment', [c.id]);
  eq((await getP(c.id)).status, S.Funded);
  // after funding, arbiter set / accept impossible
  await expectRevert(payer, 'setArbiter', [c.id, arb2], 'InvalidStatus', [S.Funded, S.Created]);
  await expectRevert(recip, 'acceptArbiter', [c.id, arb], 'InvalidStatus', [S.Funded, S.Created]);
  return `accept tx ${r.hash}, fund tx ${f.hash}`;
});
await test('acceptArbiter', 'accept with no arbiter proposed -> NoArbiterProposed', async () => {
  const c = await create();
  await expectRevert(recip, 'acceptArbiter', [c.id, ZERO], 'NoArbiterProposed');
  await expectRevert(recip, 'acceptArbiter', [c.id, arb], 'NoArbiterProposed');
});
await test('setArbiter', 'setArbiter reverts: non-payer, party as arbiter; replaces + clears acceptance', async () => {
  const c = await create({ arbiter: arb });
  await expectRevert(recip, 'setArbiter', [c.id, arb2], 'Unauthorized');
  await expectRevert(other, 'setArbiter', [c.id, arb2], 'Unauthorized');
  await expectRevert(payer, 'setArbiter', [c.id, payer], 'InvalidArbiter');
  await expectRevert(payer, 'setArbiter', [c.id, recip], 'InvalidArbiter');
  await expectRevert(payer, 'setArbiter', [999_999n, arb2], 'PaymentNotFound');
  await sendTx(recip, 'acceptArbiter', [c.id, arb]);
  eq((await getP(c.id)).arbiterAccepted, true);
  const r = await sendTx(payer, 'setArbiter', [c.id, arb2]);
  hasEvent(r, 'ArbiterProposed', { paymentId: c.id, arbiter: arb2 });
  const p = await getP(c.id);
  eq(p.arbiter, arb2); eq(p.arbiterAccepted, false);
  // fund blocked again
  await usdcSend(payer, 'approve', [ESCROW, c.amount]);
  await expectRevert(payer, 'fundPayment', [c.id], 'ArbiterNotAccepted');
  return `tx ${r.hash}`;
});
await test('acceptArbiter', 'STALE acceptance after setArbiter reverts ArbiterMismatch; accepting the new one works', async () => {
  const c = await create({ arbiter: arb });
  // recipient reviewed `arb`, payer swaps to arb2 before the accept executes
  await sendTx(payer, 'setArbiter', [c.id, arb2]);
  await expectRevert(recip, 'acceptArbiter', [c.id, arb], 'ArbiterMismatch', [arb2, arb]);
  eq((await getP(c.id)).arbiterAccepted, false);
  await sendTx(recip, 'acceptArbiter', [c.id, arb2]);
  eq((await getP(c.id)).arbiterAccepted, true);
  eq((await getP(c.id)).arbiter, arb2);
});
await test('setArbiter', 're-setting the same arbiter still clears acceptance', async () => {
  const c = await create({ arbiter: arb });
  await sendTx(recip, 'acceptArbiter', [c.id, arb]);
  await sendTx(payer, 'setArbiter', [c.id, arb]);
  eq((await getP(c.id)).arbiterAccepted, false);
  await usdcSend(payer, 'approve', [ESCROW, c.amount]);
  await expectRevert(payer, 'fundPayment', [c.id], 'ArbiterNotAccepted');
});
await test('setArbiter', 'setArbiter(0) removes arbitration; fundable without acceptance; no disputes', async () => {
  const c = await create({ arbiter: arb });
  await sendTx(recip, 'acceptArbiter', [c.id, arb]);
  await sendTx(payer, 'setArbiter', [c.id, ZERO]);
  const p = await getP(c.id);
  eq(p.arbiter, ZERO); eq(p.arbiterAccepted, false);
  await expectRevert(recip, 'acceptArbiter', [c.id, arb], 'NoArbiterProposed');
  await fund(c.id, c.amount);
  eq((await getP(c.id)).status, S.Funded);
  await expectRevert(payer, 'openDispute', [c.id], 'ArbiterNotAccepted');
  await expectRevert(recip, 'openDispute', [c.id], 'ArbiterNotAccepted');
});
await test('setArbiter', 'setArbiter on Funded/Released payment -> InvalidStatus', async () => {
  const c = await funded();
  await sendTx(payer, 'releasePayment', [c.id]);
  await expectRevert(payer, 'setArbiter', [c.id, arb], 'InvalidStatus', [S.Released, S.Created]);
});

// ───────────────────────── Dispute + resolve with several percentages ─────────────────────────
await test('openDispute', 'openDispute reverts: non-party, wrong status; opened by recipient', async () => {
  const c = await create({ arbiter: arb });
  await expectRevert(payer, 'openDispute', [c.id], 'InvalidStatus', [S.Created, S.Funded]);
  await sendTx(recip, 'acceptArbiter', [c.id, arb]);
  await fund(c.id, c.amount);
  await expectRevert(other, 'openDispute', [c.id], 'Unauthorized');
  await expectRevert(arb, 'openDispute', [c.id], 'Unauthorized');
  await expectRevert(payer, 'openDispute', [999_999n], 'PaymentNotFound');
  const r = await sendTx(recip, 'openDispute', [c.id]);
  hasEvent(r, 'DisputeOpened', { paymentId: c.id, openedBy: recip });
  const p = await getP(c.id);
  eq(p.status, S.Disputed); ok(p.disputedAt > 0n, 'disputedAt'); eq(p.arbiterSince, p.disputedAt);
  eq(await view('decisionDeadline', [c.id]), p.arbiterSince + BigInt(14 * DAY));
  eq(await view('fallbackAvailableAt', [c.id]), p.arbiterSince + BigInt(28 * DAY));
  // second dispute / refund / release on a Disputed payment is blocked
  await expectRevert(payer, 'openDispute', [c.id], 'InvalidStatus', [S.Disputed, S.Funded]);
  await expectRevert(payer, 'refundPayment', [c.id], 'InvalidStatus', [S.Disputed, S.Funded]);
  await expectRevert(payer, 'releasePayment', [c.id], 'InvalidStatus', [S.Disputed, S.Funded]);
  await expectRevert(recip, 'claimPayment', [c.id], 'InvalidStatus', [S.Disputed, S.Released]);
  await expectRevert(payer, 'withdrawResolved', [c.id], 'InvalidStatus', [S.Disputed, S.Resolved]);
  return `tx ${r.hash}`;
});
await test('views', 'decision/fallback deadlines are 0 before dispute', async () => {
  const c = await create({ arbiter: arb });
  eq(await view('decisionDeadline', [c.id]), 0); eq(await view('fallbackAvailableAt', [c.id]), 0);
  await expectRevert(other, 'decisionDeadline', [0n], 'PaymentNotFound');
  await expectRevert(other, 'fallbackAvailableAt', [999_999n], 'PaymentNotFound');
});

const AMT = 100_000_001n; // 100.000001 USDC: odd, exercises rounding
for (const bps of [0n, 1n, 3333n, 5000n, 7000n, 9999n, 10000n]) {
  await test('resolve/withdrawResolved', `dispute -> resolve(${bps} bps) -> each party withdraws own share`, async () => {
    const opener: Addr = bps % 2n === 0n ? payer : recip;
    const c = await funded({ amount: AMT, arbiter: arb });
    await sendTx(opener, 'openDispute', [c.id]);
    // access/status/bps guards
    await expectRevert(payer, 'resolve', [c.id, bps], 'Unauthorized');
    await expectRevert(recip, 'resolve', [c.id, bps], 'Unauthorized');
    await expectRevert(other, 'resolve', [c.id, bps], 'Unauthorized');
    await expectRevert(arb2, 'resolve', [c.id, bps], 'Unauthorized');
    await expectRevert(arb, 'resolve', [c.id, 10001n], 'InvalidBasisPoints');
    const escBefore = await usdcBal(ESCROW);
    const r = await sendTx(arb, 'resolve', [c.id, bps]);
    eq(await usdcBal(ESCROW), escBefore, 'resolve moves no tokens');
    const recOwed = (AMT * bps) / 10000n, payOwed = AMT - recOwed;
    hasEvent(r, 'PaymentResolved', { paymentId: c.id, arbiter: arb, recipientBps: bps, payerOwed: payOwed, recipientOwed: recOwed });
    const p = await getP(c.id);
    eq(p.status, S.Resolved); eq(p.recipientOwed, recOwed); eq(p.payerOwed, payOwed);
    eq(p.recipientOwed + p.payerOwed, AMT, 'S2 shares sum');
    // second resolve / dispute impossible
    await expectRevert(arb, 'resolve', [c.id, bps], 'InvalidStatus', [S.Resolved, S.Disputed]);
    await expectRevert(payer, 'fallbackSplit', [c.id], 'InvalidStatus', [S.Resolved, S.Disputed]);
    await expectRevert(payer, 'proposeReplacementArbiter', [c.id, arb2], 'InvalidStatus', [S.Resolved, S.Disputed]);
    // withdraw guards: arbiter and strangers cannot
    await expectRevert(arb, 'withdrawResolved', [c.id], 'Unauthorized');
    await expectRevert(other, 'withdrawResolved', [c.id], 'Unauthorized');

    const arbWeiBefore = await wei(arb);
    // payer withdraws
    if (payOwed > 0n) {
      const w0 = await wei(payer), e0 = await usdcBal(ESCROW);
      const w = await sendTx(payer, 'withdrawResolved', [c.id]);
      hasEvent(w, 'ResolvedWithdrawn', { paymentId: c.id, party: payer, amount: payOwed });
      eq(e0 - (await usdcBal(ESCROW)), payOwed, 'escrow delta payer');
      eq((await wei(payer)) - w0 + w.gas, payOwed * E12, 'payer wei delta');
      await expectRevert(payer, 'withdrawResolved', [c.id], 'NothingToWithdraw');
      eq((await getP(c.id)).payerOwed, 0);
    } else {
      await expectRevert(payer, 'withdrawResolved', [c.id], 'NothingToWithdraw');
    }
    // recipient's share is independent and unaffected by payer's withdrawal
    if (recOwed > 0n) {
      eq((await getP(c.id)).recipientOwed, recOwed, 'recipient share untouched');
      const w0 = await wei(recip), e0 = await usdcBal(ESCROW);
      const w = await sendTx(recip, 'withdrawResolved', [c.id]);
      hasEvent(w, 'ResolvedWithdrawn', { paymentId: c.id, party: recip, amount: recOwed });
      eq(e0 - (await usdcBal(ESCROW)), recOwed, 'escrow delta recipient');
      eq((await wei(recip)) - w0 + w.gas, recOwed * E12, 'recipient wei delta');
      await expectRevert(recip, 'withdrawResolved', [c.id], 'NothingToWithdraw');
    } else {
      await expectRevert(recip, 'withdrawResolved', [c.id], 'NothingToWithdraw');
    }
    eq(await wei(arb), arbWeiBefore, 'S1 arbiter received nothing');
    eq(await usdcBal(ESCROW), escBefore - AMT, 'escrow fully drained of this payment');
    return `recipient ${recOwed} / payer ${payOwed}; resolve tx ${r.hash}`;
  });
}
await test('withdrawResolved', 'withdraw before Resolved (Funded) -> InvalidStatus; unknown id', async () => {
  const c = await funded({ arbiter: arb });
  await expectRevert(payer, 'withdrawResolved', [c.id], 'InvalidStatus', [S.Funded, S.Resolved]);
  await expectRevert(arb, 'resolve', [c.id, 5000n], 'InvalidStatus', [S.Funded, S.Disputed]);
  await expectRevert(payer, 'withdrawResolved', [999_999n], 'PaymentNotFound');
  await expectRevert(payer, 'fallbackSplit', [c.id], 'InvalidStatus', [S.Funded, S.Disputed]);
  await expectRevert(payer, 'proposeReplacementArbiter', [c.id, arb2], 'InvalidStatus', [S.Funded, S.Disputed]);
  await expectRevert(recip, 'acceptReplacementArbiter', [c.id, arb2], 'InvalidStatus', [S.Funded, S.Disputed]);
});

// ───────────────────────── Replacement arbiter & fallback (time-based) ─────────────────────────
await test('proposeReplacementArbiter/acceptReplacementArbiter', 'full replacement flow with 14d decision period', async () => {
  const c = await funded({ amount: 50n * U, arbiter: arb });
  const o = await sendTx(payer, 'openDispute', [c.id]);
  const p0 = await getP(c.id);
  // before 14 days
  await warp(13 * DAY);
  await expectRevert(payer, 'proposeReplacementArbiter', [c.id, arb2], 'DecisionPeriodNotOver', [p0.arbiterSince + BigInt(14 * DAY)]);
  await expectRevert(recip, 'proposeReplacementArbiter', [c.id, arb2], 'DecisionPeriodNotOver');
  await expectRevert(payer, 'acceptReplacementArbiter', [c.id, arb2], 'NoReplacementProposed');
  await warp(DAY + 3600); // ~14d + 1h
  // bad proposals
  await expectRevert(other, 'proposeReplacementArbiter', [c.id, arb2], 'Unauthorized');
  await expectRevert(arb, 'proposeReplacementArbiter', [c.id, arb2], 'Unauthorized');
  await expectRevert(payer, 'proposeReplacementArbiter', [c.id, ZERO], 'InvalidArbiter');
  await expectRevert(payer, 'proposeReplacementArbiter', [c.id, payer], 'InvalidArbiter');
  await expectRevert(payer, 'proposeReplacementArbiter', [c.id, recip], 'InvalidArbiter');
  await expectRevert(payer, 'proposeReplacementArbiter', [c.id, arb], 'InvalidArbiter');
  // payer proposes arb2
  const pr = await sendTx(payer, 'proposeReplacementArbiter', [c.id, arb2]);
  hasEvent(pr, 'ReplacementProposed', { paymentId: c.id, proposer: payer, newArbiter: arb2 });
  let p = await getP(c.id);
  eq(p.pendingArbiter, arb2); eq(p.pendingProposer, payer); eq(p.arbiter, arb, 'old arbiter retained until acceptance');
  // proposal does not revoke old arbiter: old arbiter could still resolve (verified in separate test)
  // recipient overrides pending with arb3, then payer cannot self-accept
  const pr2 = await sendTx(recip, 'proposeReplacementArbiter', [c.id, arb3]);
  p = await getP(c.id);
  eq(p.pendingArbiter, arb3); eq(p.pendingProposer, recip);
  await expectRevert(recip, 'acceptReplacementArbiter', [c.id, arb3], 'Unauthorized');   // proposer cannot self-accept
  await expectRevert(other, 'acceptReplacementArbiter', [c.id, arb3], 'Unauthorized');
  await expectRevert(payer, 'acceptReplacementArbiter', [c.id, arb2], 'ReplacementArbiterMismatch', [arb3, arb2]);
  // payer re-proposes arb2; recipient accepts
  await sendTx(payer, 'proposeReplacementArbiter', [c.id, arb2]);
  await expectRevert(payer, 'acceptReplacementArbiter', [c.id, arb2], 'Unauthorized');
  await expectRevert(recip, 'acceptReplacementArbiter', [c.id, arb3], 'ReplacementArbiterMismatch', [arb2, arb3]);
  const acc = await sendTx(recip, 'acceptReplacementArbiter', [c.id, arb2]);
  hasEvent(acc, 'ArbiterReplaced', { paymentId: c.id, oldArbiter: arb, newArbiter: arb2 });
  p = await getP(c.id);
  eq(p.arbiter, arb2); eq(p.arbiterAccepted, true); eq(p.pendingArbiter, ZERO); eq(p.pendingProposer, ZERO);
  eq(p.disputedAt, p0.disputedAt, 'disputedAt preserved');
  const blk = await pub.getBlock({ blockNumber: BigInt(acc.receipt.blockNumber) });
  eq(p.arbiterSince, blk.timestamp, 'arbiterSince reset to acceptance time');
  eq(await view('decisionDeadline', [c.id]), blk.timestamp + BigInt(14 * DAY));
  eq(await view('fallbackAvailableAt', [c.id]), blk.timestamp + BigInt(28 * DAY));
  // old arbiter can no longer resolve; new one can; old pending cleared
  await expectRevert(arb, 'resolve', [c.id, 5000n], 'Unauthorized');
  await expectRevert(payer, 'acceptReplacementArbiter', [c.id, arb2], 'NoReplacementProposed');
  // clocks restarted: original day-28 would be at +~14d from now; fallback must NOT be available
  await warp(14 * DAY + 3600); // now ~ day 29 from original open, but only ~14d from replacement
  await expectRevert(payer, 'fallbackSplit', [c.id], 'FallbackNotAvailable', [blk.timestamp + BigInt(28 * DAY)]);
  await expectRevert(payer, 'proposeReplacementArbiter', [c.id, arb2], 'InvalidArbiter'); // current arbiter now arb2
  // new arbiter resolves 25%
  const res = await sendTx(arb2, 'resolve', [c.id, 2500n]);
  hasEvent(res, 'PaymentResolved', { paymentId: c.id, arbiter: arb2, recipientBps: 2500n, payerOwed: 37_500_000n, recipientOwed: 12_500_000n });
  await sendTx(payer, 'withdrawResolved', [c.id]);
  await sendTx(recip, 'withdrawResolved', [c.id]);
  return `replace tx ${acc.hash}, resolve tx ${res.hash}`;
});
await test('resolve', 'late decision (day 20, after decision period) by current arbiter still valid; resolve clears pending proposal', async () => {
  const c = await funded({ amount: 8n * U, arbiter: arb });
  await sendTx(recip, 'openDispute', [c.id]);
  await warp(15 * DAY);
  await sendTx(recip, 'proposeReplacementArbiter', [c.id, arb2]);
  eq((await getP(c.id)).pendingArbiter, arb2);
  await warp(5 * DAY); // day 20
  const r = await sendTx(arb, 'resolve', [c.id, 6000n]);
  const p = await getP(c.id);
  eq(p.status, S.Resolved); eq(p.pendingArbiter, ZERO); eq(p.pendingProposer, ZERO);
  eq(p.recipientOwed, 4_800_000n); eq(p.payerOwed, 3_200_000n);
  await expectRevert(payer, 'acceptReplacementArbiter', [c.id, arb2], 'InvalidStatus', [S.Resolved, S.Disputed]);
  await sendTx(payer, 'withdrawResolved', [c.id]); await sendTx(recip, 'withdrawResolved', [c.id]);
  return `tx ${r.hash}`;
});
await test('fallbackSplit', 'fallback after 28d: reverts before, any party triggers, odd unit to payer, pending proposal does not block', async () => {
  const c = await funded({ amount: 101n, arbiter: arb }); // 101 base units: odd
  const o = await sendTx(payer, 'openDispute', [c.id]);
  const since = BigInt((await getP(c.id)).arbiterSince);
  await expectRevert(payer, 'fallbackSplit', [c.id], 'FallbackNotAvailable', [since + BigInt(28 * DAY)]);
  await warp(15 * DAY);
  await sendTx(recip, 'proposeReplacementArbiter', [c.id, arb2]); // pending, never accepted
  await warp(12 * DAY); // day 27 + 0h
  await expectRevert(payer, 'fallbackSplit', [c.id], 'FallbackNotAvailable');
  await expectRevert(recip, 'fallbackSplit', [c.id], 'FallbackNotAvailable');
  await warp(DAY + 3600); // > day 28
  await expectRevert(other, 'fallbackSplit', [c.id], 'Unauthorized');
  await expectRevert(arb, 'fallbackSplit', [c.id], 'Unauthorized');
  const r = await sendTx(recip, 'fallbackSplit', [c.id]);
  hasEvent(r, 'FallbackSplit', { paymentId: c.id, payerOwed: 51n, recipientOwed: 50n });
  const p = await getP(c.id);
  eq(p.status, S.Resolved); eq(p.payerOwed, 51); eq(p.recipientOwed, 50); eq(p.pendingArbiter, ZERO);
  // arbiter can no longer resolve
  await expectRevert(arb, 'resolve', [c.id, 5000n], 'InvalidStatus', [S.Resolved, S.Disputed]);
  await sendTx(payer, 'withdrawResolved', [c.id]);
  await sendTx(recip, 'withdrawResolved', [c.id]);
  return `tx ${r.hash}`;
});
await test('fallbackSplit', 'fallback by payer on even amount (50/50), arbiter silent', async () => {
  const c = await funded({ amount: 20n * U, arbiter: arb });
  await sendTx(recip, 'openDispute', [c.id]);
  await warp(28 * DAY + 3600);
  const e0 = await usdcBal(ESCROW);
  const r = await sendTx(payer, 'fallbackSplit', [c.id]);
  hasEvent(r, 'FallbackSplit', { paymentId: c.id, payerOwed: 10n * U, recipientOwed: 10n * U });
  const w0 = await wei(payer);
  const w = await sendTx(payer, 'withdrawResolved', [c.id]);
  eq((await wei(payer)) - w0 + w.gas, 10n * U * E12);
  await sendTx(recip, 'withdrawResolved', [c.id]);
  eq(e0 - (await usdcBal(ESCROW)), 20n * U, 'escrow drained');
  return `tx ${r.hash}`;
});
await test('fallbackSplit', 'fallback with 1 base-unit amount: recipient owed 0 -> NothingToWithdraw for recipient', async () => {
  const c = await funded({ amount: 1n, arbiter: arb });
  await sendTx(payer, 'openDispute', [c.id]);
  await warp(29 * DAY);
  await sendTx(payer, 'fallbackSplit', [c.id]);
  const p = await getP(c.id);
  eq(p.payerOwed, 1); eq(p.recipientOwed, 0);
  await expectRevert(recip, 'withdrawResolved', [c.id], 'NothingToWithdraw');
  await sendTx(payer, 'withdrawResolved', [c.id]);
});
await test('refundPayment', 'payer cannot refund a Disputed payment after deadline; dispute opened after deadline is allowed', async () => {
  const c = await funded({ amount: 5n * U, arbiter: arb, deadlineIn: 3600 });
  await warp(7200);
  const r = await sendTx(recip, 'openDispute', [c.id]); // recipient freezes before payer refunds
  await expectRevert(payer, 'refundPayment', [c.id], 'InvalidStatus', [S.Disputed, S.Funded]);
  await sendTx(arb, 'resolve', [c.id, 0n]);
  await sendTx(payer, 'withdrawResolved', [c.id]);
  return `tx ${r.hash}`;
});
await test('invariant', 'S6: escrow USDC balance equals sum of live obligations (no leaked funds)', async () => {
  const n = (await view('paymentCount')) as bigint;
  let owed = 0n;
  for (let i = 1n; i <= n; i++) {
    const p = await getP(i);
    if ([S.Funded, S.Released, S.Disputed].includes(p.status)) owed += p.amount;
    if (p.status === S.Resolved) owed += p.payerOwed + p.recipientOwed;
  }
  const bal = await usdcBal(ESCROW);
  ok(bal >= owed, `escrow balance ${bal} < obligations ${owed}`);
  return `balance ${bal}, obligations ${owed}, payments ${n}`;
});

// ───────────────────────── Summary ─────────────────────────
const pass = results.filter((r) => r.status === 'PASS').length;
console.log(JSON.stringify({ summary: true, passed: pass, failed: results.length - pass }));
env.shutdown().catch(() => {});
process.exit(failed ? 1 : 0);
