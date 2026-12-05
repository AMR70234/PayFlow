/**
 * Checks the first contract (the one live on Mainnet) with the same ABI file and argument order the interface uses.
 * Runs on a LOCAL fork, so nothing is written to the live chain. Choose the chain with CHAIN=Arc_Testnet or CHAIN=Arc.
 */
import { createEvmEnv } from '@circlefin/compass-testing/evm';
import { createPublicClient, http, encodeFunctionData, parseAbi } from 'viem';
import abiJson from '../../src/abi/PayFlowEscrow.abi.json' with { type: 'json' };
import { PaymentStatus } from '../../src/status.ts';

type Addr = `0x${string}`;
const abi: any = abiJson;
const CHAIN = (process.env.CHAIN ?? 'Arc_Testnet') as 'Arc_Testnet' | 'Arc';
const ADDRESSES: Record<string, Addr> = {
  Arc_Testnet: '0x9135e6ae0aabd77fc8c0aaadeb5070703b87b494',
  Arc: '0xf5ACcFF6670CAE3AEFDcC849C51eF7296201eaE0',
};
const ESCROW = ADDRESSES[CHAIN];
const USDC: Addr = '0x3600000000000000000000000000000000000000';
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);
const DAY = 86400;
const U = 1_000_000n;

const proxyChains = (process.env.RPC_PROXY_CHAINS ?? '').split(',');
const RPC_URL =
  process.env.RPC_PROXY_BASE_URL && proxyChains.includes(CHAIN)
    ? `${process.env.RPC_PROXY_BASE_URL}/api/rpc/${CHAIN}?_rpc_token=${process.env.RPC_PROXY_TOKEN}`
    : undefined;
const env = await createEvmEnv({ chain: CHAIN, products: ['usdc'], rpcUrl: RPC_URL });
const pub = createPublicClient({ transport: http(env.rpcUrl) });

const payer = env.account(0).address as Addr;
const recip = env.account(2).address as Addr;
const stranger = env.account(3).address as Addr;

let checks = 0;
const problems: string[] = [];
const ok = (cond: boolean, msg: string) => { checks++; if (!cond) problems.push(msg); };
const retry = async <T,>(f: () => Promise<T>): Promise<T> => {
  let last: any;
  for (let i = 0; i < 4; i++) { try { return await f(); } catch (e) { last = e; await new Promise((r) => setTimeout(r, 1500)); } }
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
}
async function approve(from: Addr, amount: bigint) {
  await waitReceipt(await env.send({ from, to: USDC, data: encodeFunctionData({ abi: erc20, functionName: 'approve', args: [ESCROW, amount] }) }));
}
const rejects = async (label: string, from: Addr, fn: string, args: any[]) => {
  let failed = false;
  try { await pub.simulateContract({ address: ESCROW, abi, functionName: fn, args, account: from }); } catch { failed = true; }
  ok(failed, `${label}: ${fn} should revert`);
};
const bal = (a: Addr) => retry(() => pub.readContract({ address: USDC, abi: erc20, functionName: 'balanceOf', args: [a] }) as Promise<bigint>);
const count = () => retry(() => pub.readContract({ address: ESCROW, abi, functionName: 'paymentCount' }) as Promise<bigint>);
const status = async (id: bigint) => PaymentStatus[Number(((await retry(() => pub.readContract({ address: ESCROW, abi, functionName: 'getPayment', args: [id] }))) as any).status)];
const now = async () => Number((await pub.getBlock()).timestamp);
async function warp(seconds: number) {
  await env.handle.rpc('evm_increaseTime', [seconds]);
  await env.handle.rpc('evm_mine', []);
}
async function create(amount: bigint, deadlineIn = 3 * DAY, description = 'v1-check') {
  const deadline = BigInt((await now()) + deadlineIn);
  await send(payer, 'createPayment', [recip, amount, description, deadline]);
  return count();
}

console.log(`Checking the first contract on a local fork of ${CHAIN} at ${ESCROW}`);
const before = await count();
const base = await bal(ESCROW);

// Full cycle: create, deposit, release, claim
{
  const amount = 3_250_000n;
  const id = await create(amount);
  ok(id === before + 1n, 'payment ids count up by one');
  ok((await status(id)) === 'Created', 'starts Created');
  await rejects('deposit without allowance', payer, 'fundPayment', [id]);
  await approve(payer, amount);
  await send(payer, 'fundPayment', [id]);
  ok((await bal(ESCROW)) === base + amount, 'escrow holds the deposit');
  await rejects('stranger releases', stranger, 'releasePayment', [id]);
  await rejects('recipient releases', recip, 'releasePayment', [id]);
  await send(payer, 'releasePayment', [id]);
  await rejects('payer claims', payer, 'claimPayment', [id]);
  await rejects('stranger claims', stranger, 'claimPayment', [id]);
  await send(recip, 'claimPayment', [id]);
  ok((await status(id)) === 'Claimed', 'ends Claimed');
  ok((await bal(ESCROW)) === base, 'escrow is empty again');
  await rejects('second claim', recip, 'claimPayment', [id]);
  await rejects('refund after claim', payer, 'refundPayment', [id]);
}
console.log('full cycle done');

// Refund after the deadline
{
  const amount = 1n * U;
  const id = await create(amount, 2 * DAY);
  await approve(payer, amount);
  await send(payer, 'fundPayment', [id]);
  await rejects('refund before the deadline', payer, 'refundPayment', [id]);
  await warp(3 * DAY);
  await rejects('stranger refunds', stranger, 'refundPayment', [id]);
  await send(payer, 'refundPayment', [id]);
  ok((await status(id)) === 'Refunded', 'refunded');
  ok((await bal(ESCROW)) === base, 'escrow empty after the refund');
  await rejects('second refund', payer, 'refundPayment', [id]);
}
console.log('refund done');

// A released payment the recipient never claims: the payer can take it back after 30 days
{
  const amount = 2n * U;
  const id = await create(amount, 40 * DAY);
  await approve(payer, amount);
  await send(payer, 'fundPayment', [id]);
  await send(payer, 'releasePayment', [id]);
  await rejects('reclaim too early', payer, 'reclaimReleased', [id]);
  await warp(31 * DAY);
  await rejects('stranger reclaims', stranger, 'reclaimReleased', [id]);
  await send(payer, 'reclaimReleased', [id]);
  ok((await status(id)) === 'Refunded', 'reclaimed');
  await rejects('claim after reclaim', recip, 'claimPayment', [id]);
  ok((await bal(ESCROW)) === base, 'escrow empty after the reclaim');
}
console.log('reclaim done');

// Input checks and the deadline guard
{
  const d = BigInt((await now()) + 5 * DAY);
  await rejects('zero amount', payer, 'createPayment', [recip, 0n, 'x', d]);
  await rejects('pay yourself', payer, 'createPayment', [payer, U, 'x', d]);
  await rejects('zero address recipient', payer, 'createPayment', ['0x0000000000000000000000000000000000000000', U, 'x', d]);
  await rejects('deadline in the past', payer, 'createPayment', [recip, U, 'x', BigInt((await now()) - 1)]);
  await rejects('description too long', payer, 'createPayment', [recip, U, 'x'.repeat(281), d]);
  const id = await create(U, 1 * DAY);
  await warp(2 * DAY);
  await approve(payer, U);
  await rejects('deposit after the deadline', payer, 'fundPayment', [id]);
}
console.log('input checks done');

console.log(JSON.stringify({ chain: CHAIN, checks, problems: problems.length }));
for (const p of problems) console.log('PROBLEM', p);
console.log(problems.length === 0 ? 'RESULT: first contract behaves as the interface expects' : 'RESULT: PROBLEMS FOUND');
