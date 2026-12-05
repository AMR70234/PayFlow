/**
 * Checks that the interface offers exactly what the deployed PayFlowEscrowV2 contract allows.
 * Runs on a local fork of Arc Testnet, so nothing is written to the live chain.
 * For each step of several payment lifecycles and for every person involved, it takes the actions the
 * interface logic reports (src/paymentActions.ts) and simulates every possible call against the real contract:
 *   - an action the interface enables must succeed,
 *   - an action the interface disables, or leaves out, must be rejected (money-moving ones are strict).
 * It uses the same ABI file as the interface (src/abi/PayFlowEscrowV2.abi.json) and the same argument order.
 */
import { createEvmEnv } from '@circlefin/compass-testing/evm';
import { createPublicClient, http, encodeFunctionData, decodeEventLog, parseAbi } from 'viem';
import abiJson from '../../src/abi/PayFlowEscrowV2.abi.json' with { type: 'json' };
import metadata from '../../contracts/contract-metadata/PayFlowEscrowV2.json' with { type: 'json' };
import { availableActions, type ActionId, type PaymentV2 } from '../../src/paymentActions.ts';
import { PaymentStatus } from '../../src/status.ts';

type Addr = `0x${string}`;
const abi: any = abiJson;
const ESCROW = (metadata as any).contractAddress as Addr;
const USDC: Addr = '0x3600000000000000000000000000000000000000';
const ZERO: Addr = '0x0000000000000000000000000000000000000000';
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);
const DAY = 86400;
const U = 1_000_000n;

const proxyChains = (process.env.RPC_PROXY_CHAINS ?? '').split(',');
const RPC_URL =
  process.env.RPC_PROXY_BASE_URL && proxyChains.includes('Arc_Testnet')
    ? `${process.env.RPC_PROXY_BASE_URL}/api/rpc/Arc_Testnet?_rpc_token=${process.env.RPC_PROXY_TOKEN}`
    : undefined;
const env = await createEvmEnv({ chain: 'Arc_Testnet', products: ['usdc'], rpcUrl: RPC_URL });
const pub = createPublicClient({ transport: http(env.rpcUrl) });

const A = { payer: env.account(0), recip: env.account(2), arb: env.account(3), arb2: env.account(4), other: env.account(5) };
const addr = (k: keyof typeof A) => A[k].address as Addr;
const payer = addr('payer'), recip = addr('recip'), arb = addr('arb'), arb2 = addr('arb2'), other = addr('other');
const NAMES: Record<string, string> = { [payer]: 'payer', [recip]: 'recipient', [arb]: 'arbiter', [arb2]: 'arbiter2', [other]: 'stranger' };

async function waitReceipt(hash: string): Promise<any> {
  for (let i = 0; i < 100; i++) {
    const r: any = await env.handle.rpc('eth_getTransactionReceipt', [hash]);
    if (r) return r;
    await new Promise((res) => setTimeout(res, 150));
  }
  throw new Error('no receipt ' + hash);
}
async function send(from: Addr, functionName: string, args: any[] = []) {
  const hash = await env.send({ from, to: ESCROW, data: encodeFunctionData({ abi, functionName, args }) });
  const r = await waitReceipt(hash);
  if (r.status !== '0x1') throw new Error(`${functionName} reverted`);
  return r;
}
async function usdcApprove(from: Addr, amount: bigint) {
  const hash = await env.send({ from, to: USDC, data: encodeFunctionData({ abi: erc20, functionName: 'approve', args: [ESCROW, amount] }) });
  await waitReceipt(hash);
}
const retry = async <T,>(f: () => Promise<T>): Promise<T> => { let last: any; for (let i = 0; i < 4; i++) { try { return await f(); } catch (e) { last = e; await new Promise((r) => setTimeout(r, 1500)); } } throw last; };
const getP = async (id: bigint) => (await retry(() => pub.readContract({ address: ESCROW, abi, functionName: 'getPayment', args: [id] }))) as PaymentV2;
const chainNow = async () => Number((await pub.getBlock()).timestamp);
async function warp(seconds: number) {
  await env.handle.rpc('evm_increaseTime', [seconds]);
  await env.handle.rpc('evm_mine', []);
}
const usdcBal = (a: Addr) => pub.readContract({ address: USDC, abi: erc20, functionName: 'balanceOf', args: [a] }) as Promise<bigint>;

/** The contract call each interface action makes (function name and argument order as in the UI code). */
function call(id: ActionId, p: PaymentV2): { fn: string; args: any[] } {
  switch (id) {
    case 'setArbiter': return { fn: 'setArbiter', args: [p.id, arb2] };
    case 'acceptArbiter': return { fn: 'acceptArbiter', args: [p.id, p.arbiter] };
    case 'fund': return { fn: 'fundPayment', args: [p.id] };
    case 'release': return { fn: 'releasePayment', args: [p.id] };
    case 'refund': return { fn: 'refundPayment', args: [p.id] };
    case 'claim': return { fn: 'claimPayment', args: [p.id] };
    case 'reclaim': return { fn: 'reclaimReleased', args: [p.id] };
    case 'openDispute': return { fn: 'openDispute', args: [p.id] };
    case 'resolve': return { fn: 'resolve', args: [p.id, 4000n] };
    case 'proposeReplacement': return { fn: 'proposeReplacementArbiter', args: [p.id, arb2] };
    case 'acceptReplacement': return { fn: 'acceptReplacementArbiter', args: [p.id, p.pendingArbiter] };
    case 'fallbackSplit': return { fn: 'fallbackSplit', args: [p.id] };
    case 'withdraw': return { fn: 'withdrawResolved', args: [p.id] };
  }
}
const ALL: ActionId[] = ['setArbiter', 'acceptArbiter', 'fund', 'release', 'refund', 'claim', 'reclaim', 'openDispute', 'resolve', 'proposeReplacement', 'acceptReplacement', 'fallbackSplit', 'withdraw'];
/** Calls that move money or change who is paid. If the interface hides one of these, the contract must reject it too. */
const STRICT = new Set<ActionId>(['fund', 'release', 'refund', 'claim', 'reclaim', 'openDispute', 'resolve', 'fallbackSplit', 'withdraw']);

async function succeeds(from: Addr, fn: string, args: any[]): Promise<boolean> {
  try {
    await pub.simulateContract({ address: ESCROW, abi, functionName: fn, args, account: from });
    return true;
  } catch {
    return false;
  }
}

let checks = 0;
const problems: string[] = [];
const notes: string[] = [];

/** Compare the interface's view with the contract's, for everybody, at the current moment. */
async function compare(label: string, id: bigint) {
  const p = await getP(id);
  const now = await chainNow();
  // Fund needs an allowance for the simulation to be meaningful
  await usdcApprove(payer, p.amount);
  for (const who of [payer, recip, arb, arb2, other] as Addr[]) {
    const listed = availableActions(p, who, now);
    const byId = new Map(listed.map((a) => [a.id, a]));
    for (const actionId of ALL) {
      const { fn, args } = call(actionId, p);
      const ok = await succeeds(who, fn, args);
      const a = byId.get(actionId);
      checks++;
      if (a?.enabled && !ok) problems.push(`${label} | ${NAMES[who]}: UI offers "${actionId}" but the contract rejects it`);
      else if (a && !a.enabled && ok) problems.push(`${label} | ${NAMES[who]}: UI disables "${actionId}" but the contract allows it`);
      else if (!a && ok) {
        const text = `${label} | ${NAMES[who]}: UI omits "${actionId}" but the contract allows it`;
        if (STRICT.has(actionId)) problems.push(text);
        else notes.push(text);
      }
    }
  }
  console.log(`checked  ${label}  (status ${PaymentStatus[p.status]})`);
}

async function create(opts: { arbiter?: Addr; deadlineIn?: number; amount?: bigint } = {}) {
  const amount = opts.amount ?? 10n * U;
  const deadline = BigInt((await chainNow()) + (opts.deadlineIn ?? 90 * DAY));
  const r = await send(payer, 'createPayment', [recip, amount, 'ui-check', deadline, opts.arbiter ?? ZERO]);
  for (const l of r.logs) {
    if (String(l.address).toLowerCase() !== ESCROW.toLowerCase()) continue;
    try {
      const d: any = decodeEventLog({ abi, data: l.data, topics: l.topics });
      if (d.eventName === 'PaymentCreated') return d.args.paymentId as bigint;
    } catch { /* not ours */ }
  }
  throw new Error('no PaymentCreated event');
}

try {
  for (const a of Object.values(A)) await env.fund(a, 'native', 10n ** 18n);
  await env.fund(A.payer, 'usdc', 100_000n * U);
  await env.fund(A.recip, 'usdc', 10n * U);
  const code = await pub.getCode({ address: ESCROW });
  if (!code || code === '0x') throw new Error('no contract code at the deployed address on the fork');

  // ── Scenario 1: arbiter, dispute, replacement, resolution, withdrawals ──
  let id = await create({ arbiter: arb });
  await compare('S1 created, arbiter proposed', id);
  await send(recip, 'acceptArbiter', [id, (await getP(id)).arbiter]);
  await compare('S1 arbiter accepted', id);
  await usdcApprove(payer, 10n * U);
  await send(payer, 'fundPayment', [id]);
  await compare('S1 funded', id);
  await send(recip, 'openDispute', [id]);
  await compare('S1 dispute, day 0', id);
  await warp(15 * DAY);
  await compare('S1 dispute, day 15 (replacement open)', id);
  await send(payer, 'proposeReplacementArbiter', [id, arb2]);
  await compare('S1 replacement proposed by payer', id);
  await warp(14 * DAY);
  await compare('S1 day 29 (fallback open, replacement pending)', id);
  await send(recip, 'acceptReplacementArbiter', [id, arb2]);
  await compare('S1 replacement accepted (clock restarted)', id);
  await send(arb2, 'resolve', [id, 4000n]);
  await compare('S1 resolved 40% to the recipient', id);
  const recipBefore = await usdcBal(recip);
  await send(recip, 'withdrawResolved', [id]);
  // Gas on Arc is paid in USDC, so the balance rises by the share minus a small fee
  const gotR = (await usdcBal(recip)) - recipBefore;
  if (gotR > 4n * U || gotR < 4n * U - U / 10n) problems.push(`S1 recipient received ${gotR} instead of about 4 USDC`);
  await compare('S1 recipient withdrew', id);
  const payerBefore = await usdcBal(payer);
  await send(payer, 'withdrawResolved', [id]);
  const gotP = (await usdcBal(payer)) - payerBefore;
  if (gotP > 6n * U || gotP < 6n * U - U / 10n) problems.push(`S1 payer received ${gotP} instead of about 6 USDC`);
  await compare('S1 both withdrew', id);

  // ── Scenario 2: silent arbiter, 50/50 fallback ──
  id = await create({ arbiter: arb, amount: 101n });
  await send(recip, 'acceptArbiter', [id, arb]);
  await usdcApprove(payer, 101n);
  await send(payer, 'fundPayment', [id]);
  await send(payer, 'openDispute', [id]);
  await warp(20 * DAY);
  await compare('S2 dispute, day 20', id);
  await warp(9 * DAY);
  await compare('S2 dispute, day 29 (fallback open)', id);
  await send(recip, 'fallbackSplit', [id]);
  const p2 = await getP(id);
  if (p2.recipientOwed !== 50n || p2.payerOwed !== 51n) problems.push(`S2 fallback shares wrong: payer ${p2.payerOwed}, recipient ${p2.recipientOwed}`);
  await compare('S2 split 50/50', id);

  // ── Scenario 3: no arbiter, release, claim window and reclaim ──
  id = await create();
  await compare('S3 created, no arbiter', id);
  await usdcApprove(payer, 10n * U);
  await send(payer, 'fundPayment', [id]);
  await compare('S3 funded, no arbiter (no disputes)', id);
  await send(payer, 'releasePayment', [id]);
  await compare('S3 released', id);
  await warp(31 * DAY);
  await compare('S3 released, day 31 (reclaim open)', id);
  await send(payer, 'reclaimReleased', [id]);
  await compare('S3 reclaimed', id);

  // ── Scenario 4: deadline passes ──
  id = await create({ deadlineIn: 3600 });
  await warp(2 * 3600);
  await compare('S4 created, deadline passed', id);
  id = await create({ deadlineIn: 2 * DAY });
  await usdcApprove(payer, 10n * U);
  await send(payer, 'fundPayment', [id]);
  await warp(3 * DAY);
  await compare('S4 funded, deadline passed (refund open)', id);
  await send(payer, 'refundPayment', [id]);
  await compare('S4 refunded', id);

  // ── Scenario 5: released payment can be claimed and cannot be disputed ──
  id = await create({ arbiter: arb });
  await send(recip, 'acceptArbiter', [id, arb]);
  await usdcApprove(payer, 10n * U);
  await send(payer, 'fundPayment', [id]);
  await send(payer, 'releasePayment', [id]);
  await compare('S5 released with arbiter (no dispute allowed)', id);
  await send(recip, 'claimPayment', [id]);
  await compare('S5 claimed', id);

  console.log(JSON.stringify({ checks, problems: problems.length, notes: notes.length }));
  for (const p of problems) console.log('PROBLEM', p);
  for (const n of notes.slice(0, 15)) console.log('NOTE', n);
  console.log(problems.length === 0 ? 'RESULT: interface and contract agree on every checked case' : 'RESULT: MISMATCHES FOUND');
  await env.shutdown().catch(() => {});
  process.exit(problems.length === 0 ? 0 : 1);
} catch (e: any) {
  console.log(JSON.stringify({ status: 'HARNESS ISSUE', error: String(e?.stack ?? e).slice(0, 800) }));
  env.shutdown().catch(() => {});
  process.exit(2);
}
