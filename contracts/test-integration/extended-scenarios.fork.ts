/**
 * Extended end-to-end scenarios for PayFlowEscrowV2, run on a local fork of Arc Testnet
 * (nothing is written to the live chain). Uses the same ABI file as the interface.
 *   E1 payment without an arbiter, full cycle
 *   E2 percentage splits, including odd amounts and the 0% and 100% edges
 *   E3 replacing the arbiter twice, with the clocks restarting each time
 *   E4 race between a late arbiter decision and the 50/50 fallback
 *   E5 real USDC blocklist cases: a party, the recipient of a released payment, and the escrow itself
 *   E6 conservation: the escrow's balance equals what it owes
 */
import { createEvmEnv } from '@circlefin/compass-testing/evm';
import { createPublicClient, http, encodeFunctionData, decodeEventLog, parseAbi } from 'viem';
import abiJson from '../../src/abi/PayFlowEscrowV2.abi.json' with { type: 'json' };
import metadata from '../../contracts/contract-metadata/PayFlowEscrowV2.json' with { type: 'json' };
import { PaymentStatus } from '../../src/status.ts';

type Addr = `0x${string}`;
const abi: any = abiJson;
const ESCROW = (metadata as any).contractAddress as Addr;
const USDC: Addr = '0x3600000000000000000000000000000000000000';
const ZERO: Addr = '0x0000000000000000000000000000000000000000';
const usdcAbi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
  'function blacklister() view returns (address)',
  'function blacklist(address)',
  'function unBlacklist(address)',
]);
const DAY = 86400;
const U = 1_000_000n;

const proxyChains = (process.env.RPC_PROXY_CHAINS ?? '').split(',');
const RPC_URL =
  process.env.RPC_PROXY_BASE_URL && proxyChains.includes('Arc_Testnet')
    ? `${process.env.RPC_PROXY_BASE_URL}/api/rpc/Arc_Testnet?_rpc_token=${process.env.RPC_PROXY_TOKEN}`
    : undefined;
const env = await createEvmEnv({ chain: 'Arc_Testnet', products: ['usdc'], rpcUrl: RPC_URL });
const pub = createPublicClient({ transport: http(env.rpcUrl) });

const payer = env.account(0).address as Addr;
const recip = env.account(2).address as Addr;
const arb = env.account(3).address as Addr;
const arb2 = env.account(4).address as Addr;
const arb3 = env.account(6).address as Addr; // account 1 is blocklisted on the real chain, so it is skipped

const only = process.env.ONLY ? process.env.ONLY.split(',') : undefined;
const run = (name: string) => !only || only.includes(name);
let checks = 0;
const problems: string[] = [];
const ok = (cond: boolean, msg: string) => {
  checks++;
  if (!cond) problems.push(msg);
};
const retry = async <T,>(f: () => Promise<T>): Promise<T> => {
  let last: any;
  for (let i = 0; i < 4; i++) {
    try { return await f(); } catch (e) { last = e; await new Promise((r) => setTimeout(r, 1500)); }
  }
  throw last;
};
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
async function sendToken(from: Addr, functionName: string, args: any[]) {
  const hash = await env.send({ from, to: USDC, data: encodeFunctionData({ abi: usdcAbi, functionName, args }) });
  const r = await waitReceipt(hash);
  if (r.status !== '0x1') throw new Error(`token ${functionName} reverted`);
}
const rejects = async (label: string, from: Addr, fn: string, args: any[]) => {
  let failed = false;
  try { await pub.simulateContract({ address: ESCROW, abi, functionName: fn, args, account: from }); } catch { failed = true; }
  ok(failed, `${label}: expected ${fn} to revert but it would succeed`);
};
const getP = async (id: bigint): Promise<any> => retry(() => pub.readContract({ address: ESCROW, abi, functionName: 'getPayment', args: [id] }));
const bal = (a: Addr) => retry(() => pub.readContract({ address: USDC, abi: usdcAbi, functionName: 'balanceOf', args: [a] }) as Promise<bigint>);
const now = async () => Number((await pub.getBlock()).timestamp);
async function warp(seconds: number) {
  await env.handle.rpc('evm_increaseTime', [seconds]);
  await env.handle.rpc('evm_mine', []);
}

const created: bigint[] = [];
async function create(opts: { arbiter?: Addr; amount?: bigint; deadlineIn?: number } = {}) {
  const amount = opts.amount ?? 10n * U;
  const deadline = BigInt((await now()) + (opts.deadlineIn ?? 90 * DAY));
  const r = await send(payer, 'createPayment', [recip, amount, 'extended', deadline, opts.arbiter ?? ZERO]);
  for (const l of r.logs) {
    if (String(l.address).toLowerCase() !== ESCROW.toLowerCase()) continue;
    try {
      const d: any = decodeEventLog({ abi, data: l.data, topics: l.topics });
      if (d.eventName === 'PaymentCreated') { created.push(d.args.paymentId); return d.args.paymentId as bigint; }
    } catch { /* not this event */ }
  }
  throw new Error('no PaymentCreated event');
}
async function fund(id: bigint, amount: bigint) {
  await sendToken(payer, 'approve', [ESCROW, amount]);
  await send(payer, 'fundPayment', [id]);
}
/** Create, let the recipient accept the arbiter, deposit, and open a dispute. Returns the payment id. */
async function disputed(arbiter: Addr, amount: bigint): Promise<bigint> {
  const id = await create({ arbiter, amount });
  await send(recip, 'acceptArbiter', [id, arbiter]);
  await fund(id, amount);
  await send(recip, 'openDispute', [id]);
  return id;
}
const stat = async (id: bigint) => PaymentStatus[(await getP(id)).status];

await env.handle.rpc('anvil_setBalance', [arb3, '0xde0b6b3a7640000']);
const base0 = await bal(ESCROW);

// ---- E1: no arbiter, full cycle -------------------------------------------------------------------
if (run('E1')) {
  const amount = 2_500_000n; // 2.5 USDC
  const b = await bal(ESCROW);
  const id = await create({ amount });
  await fund(id, amount);
  ok((await bal(ESCROW)) === b + amount, 'E1 escrow should hold the deposit');
  await rejects('E1 dispute without an arbiter', recip, 'openDispute', [id]);
  await send(payer, 'releasePayment', [id]);
  await rejects('E1 payer cannot claim', payer, 'claimPayment', [id]);
  await send(recip, 'claimPayment', [id]);
  ok((await stat(id)) === 'Claimed', 'E1 status should be Claimed');
  ok((await bal(ESCROW)) === b, 'E1 escrow should be back to its starting balance');
  await rejects('E1 second claim', recip, 'claimPayment', [id]);
  console.log('E1 done: payment without an arbiter, full cycle');
}

// ---- E2: percentage splits ------------------------------------------------------------------------
if (run('E2')) {
  const amounts = [1n, 3n, 101n, 1_000_000_001n, 7n * U + 3n];
  const bpsList = [0n, 1n, 3333n, 5000n, 9999n, 10000n];
  let n = 0;
  for (const amount of amounts) {
    for (const bps of bpsList) {
      const b = await bal(ESCROW);
      const id = await disputed(arb, amount);
      await rejects('E2 recipient cannot decide', recip, 'resolve', [id, bps]);
      await send(arb, 'resolve', [id, bps]);
      const p = await getP(id);
      const rShare = (amount * bps) / 10000n;
      const pShare = amount - rShare;
      ok(p.recipientOwed === rShare && p.payerOwed === pShare, `E2 shares for amount ${amount}, bps ${bps}`);
      ok(p.recipientOwed + p.payerOwed === amount, `E2 shares add up for amount ${amount}, bps ${bps}`);
      ok((await bal(ESCROW)) === b + amount, 'E2 resolve must not move tokens');
      ok((await bal(arb)) >= 0n, 'E2 arbiter balance read');
      if (rShare > 0n) await send(recip, 'withdrawResolved', [id]); else await rejects('E2 zero share', recip, 'withdrawResolved', [id]);
      if (pShare > 0n) await send(payer, 'withdrawResolved', [id]); else await rejects('E2 zero share', payer, 'withdrawResolved', [id]);
      ok((await bal(ESCROW)) === b, `E2 escrow back to start for amount ${amount}, bps ${bps}`);
      await rejects('E2 double withdraw', recip, 'withdrawResolved', [id]);
      n++;
    }
  }
  console.log(`E2 done: ${n} percentage splits`);
}

// ---- E3: replacing the arbiter twice ----------------------------------------------------------------
if (run('E3')) {
  const amount = 12n * U;
  const id = await disputed(arb, amount);
  console.log('E3 dispute opened', id);
  await warp(15 * DAY);
  console.log('E3 warped');
  await send(payer, 'proposeReplacementArbiter', [id, arb2]);
  console.log('E3 proposed');
  await rejects('E3 proposer cannot accept their own proposal', payer, 'acceptReplacementArbiter', [id, arb2]);
  await send(recip, 'acceptReplacementArbiter', [id, arb2]);
  await rejects('E3 old arbiter has no power', arb, 'resolve', [id, 5000n]);
  await rejects('E3 replacement needs another 14 days', recip, 'proposeReplacementArbiter', [id, arb3]);
  await warp(15 * DAY);
  await send(recip, 'proposeReplacementArbiter', [id, arb3]);
  await send(payer, 'acceptReplacementArbiter', [id, arb3]);
  await rejects('E3 second arbiter replaced', arb2, 'resolve', [id, 5000n]);
  await rejects('E3 fallback clock restarted', payer, 'fallbackSplit', [id]);
  await send(arb3, 'resolve', [id, 2500n]);
  const p = await getP(id);
  ok(p.recipientOwed === 3n * U && p.payerOwed === 9n * U, 'E3 25% split of 12 USDC');
  await send(recip, 'withdrawResolved', [id]);
  await send(payer, 'withdrawResolved', [id]);
  console.log('E3 done: arbiter replaced twice');
}

// ---- E4: late decision versus fallback --------------------------------------------------------------
if (run('E4')) {
  const amount = 9n * U + 1n;
  const a = await disputed(arb, amount);
  await warp(27 * DAY);
  await rejects('E4 fallback not open at day 27', payer, 'fallbackSplit', [a]);
  await send(arb, 'resolve', [a, 7000n]); // a late decision is still valid
  await warp(2 * DAY);
  await rejects('E4 fallback after the arbiter decided', payer, 'fallbackSplit', [a]);
  ok((await stat(a)) === 'Resolved', 'E4 arbiter decision stands');

  const b = await disputed(arb, amount);
  await warp(29 * DAY);
  await send(recip, 'fallbackSplit', [b]);
  const p = await getP(b);
  ok(p.recipientOwed === amount / 2n && p.payerOwed === amount - amount / 2n, 'E4 odd unit goes to the payer');
  await rejects('E4 late arbiter after fallback', arb, 'resolve', [b, 10000n]);
  await send(payer, 'withdrawResolved', [b]);
  await send(recip, 'withdrawResolved', [b]);
  await send(payer, 'withdrawResolved', [a]);
  await send(recip, 'withdrawResolved', [a]);
  console.log('E4 done: late decision and fallback');
}

// ---- E5: real USDC blocklist ------------------------------------------------------------------------
const blacklister = (await retry(() => pub.readContract({ address: USDC, abi: usdcAbi, functionName: 'blacklister' }))) as Addr;
await env.handle.rpc('anvil_impersonateAccount', [blacklister]);
await env.handle.rpc('anvil_setBalance', [blacklister, '0xde0b6b3a7640000']);
const block = (a: Addr) => sendToken(blacklister, 'blacklist', [a]);
const unblock = (a: Addr) => sendToken(blacklister, 'unBlacklist', [a]);
if (run('E5')) {
  // (a) recipient blocked after a decision: the payer is not affected
  const amount = 10n * U;
  const b = await bal(ESCROW);
  const id = await disputed(arb, amount);
  await send(arb, 'resolve', [id, 5000n]);
  await block(recip);
  await rejects('E5a blocked recipient cannot withdraw', recip, 'withdrawResolved', [id]);
  await send(payer, 'withdrawResolved', [id]);
  ok((await bal(ESCROW)) === b + 5n * U, 'E5a recipient share is still held');
  await unblock(recip);
  await send(recip, 'withdrawResolved', [id]);
  ok((await bal(ESCROW)) === b, 'E5a escrow back to start after unblocking');

  // (b) recipient blocked on a released payment: claim fails, the payer reclaims after 30 days
  const rid = await create({ amount });
  await fund(rid, amount);
  await send(payer, 'releasePayment', [rid]);
  await block(recip);
  await rejects('E5b blocked recipient cannot claim', recip, 'claimPayment', [rid]);
  ok((await stat(rid)) === 'Released', 'E5b status unchanged after the failed claim');
  await rejects('E5b reclaim not open yet', payer, 'reclaimReleased', [rid]);
  await warp(31 * DAY);
  await send(payer, 'reclaimReleased', [rid]);
  ok((await stat(rid)) === 'Refunded', 'E5b payer recovered the funds');
  ok((await bal(ESCROW)) === b, 'E5b escrow back to start');
  await unblock(recip);

  // (c) the escrow address itself is blocked: everything fails safely and recovers afterwards
  const cid = await create({ amount });
  await fund(cid, amount);
  await send(payer, 'releasePayment', [cid]);
  const did = await disputed(arb, amount);
  await send(arb, 'resolve', [did, 5000n]);
  await block(ESCROW);
  await rejects('E5c claim while the escrow is blocked', recip, 'claimPayment', [cid]);
  await rejects('E5c withdraw while the escrow is blocked', payer, 'withdrawResolved', [did]);
  ok((await stat(cid)) === 'Released' && (await stat(did)) === 'Resolved', 'E5c nothing changed while blocked');
  await unblock(ESCROW);
  await send(recip, 'claimPayment', [cid]);
  await send(payer, 'withdrawResolved', [did]);
  await send(recip, 'withdrawResolved', [did]);
  ok((await bal(ESCROW)) === b, 'E5c escrow back to start after the block is lifted');
  console.log('E5 done: real USDC blocklist cases');
}

// ---- E6: conservation -------------------------------------------------------------------------------
if (run('E6')) {
  const open = await create({ amount: 4n * U });
  await fund(open, 4n * U);
  const rel = await create({ amount: 3n * U });
  await fund(rel, 3n * U);
  await send(payer, 'releasePayment', [rel]);
  const dis = await disputed(arb, 6n * U);
  const res = await disputed(arb, 8n * U);
  await send(arb, 'resolve', [res, 2500n]);
  await send(recip, 'withdrawResolved', [res]); // only one side withdrew
  let owed = 0n;
  for (const id of created) {
    const p = await getP(id);
    const s = PaymentStatus[p.status];
    if (s === 'Funded' || s === 'Released' || s === 'Disputed') owed += p.amount;
    if (s === 'Resolved') owed += p.payerOwed + p.recipientOwed;
  }
  ok((await bal(ESCROW)) - base0 === owed, `E6 escrow holds ${(await bal(ESCROW)) - base0} but owes ${owed}`);
  ok(dis > 0n && open > 0n, 'E6 setup');
  console.log('E6 done: balance equals what the escrow owes');
}

console.log(JSON.stringify({ checks, problems: problems.length }));
for (const p of problems) console.log('PROBLEM', p);
console.log(problems.length === 0 ? 'RESULT: all scenarios passed' : 'RESULT: PROBLEMS FOUND');
await env.stop?.();
