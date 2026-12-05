import { ExternalLink } from 'lucide-react'
import { PAYFLOW_ESCROW, TARGET_CHAIN_ID, USDC_ADDRESS } from '../contract'
import { NETWORK } from '../network'
import { V2_ENABLED } from '../contractV2'
import { explorerAddress, explorerTx } from '../utils'
import { REPO_URL } from '../links'
import { ARBITER_FLOW, ARBITER_LIMIT, IDEAS, LIMITS, RULES, STATES } from '../docsContent'
import CopyButton from './CopyButton'
import ProtocolStats from './ProtocolStats'

const RETIRED_CONTRACT = '0x2b3176f8D3d0C5D1D58e662c5a7180E4E9fEf71B'

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="display text-xl font-bold" style={{ color: 'var(--ink)' }}>
        {title}
      </h2>
      <div className="mt-4">{children}</div>
    </section>
  )
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="overflow-hidden rounded-2xl"
      style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
    >
      {children}
    </div>
  )
}

function ExtLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 hover:underline"
      style={{ color: 'var(--accent)' }}
    >
      {children} <ExternalLink className="size-3" />
    </a>
  )
}

function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3 text-sm last:border-b-0"
      style={{ borderColor: 'var(--border)' }}
    >
      <span style={{ color: 'var(--subtle)' }}>{label}</span>
      <span className="min-w-0 text-right" style={{ color: 'var(--ink-2)' }}>
        {children}
      </span>
    </div>
  )
}

export default function Docs() {
  return (
    <div className="space-y-10">
      <div>
        <h1 className="display text-3xl font-bold" style={{ color: 'var(--ink)' }}>
          Documentation
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
          PayFlow is a USDC escrow on Arc. A payer locks USDC in a smart contract, releases it when the work is
          done, and the recipient claims it. This page describes exactly what the contract allows.
        </p>
      </div>

      <Section title="Live numbers">
        <ProtocolStats />
      </Section>

      <Section title="Payment lifecycle">
        <Card>
          {STATES.map((s) => (
            <div
              key={s.name}
              className="grid gap-1 border-b px-5 py-4 last:border-b-0 sm:grid-cols-[11rem_1fr]"
              style={{ borderColor: 'var(--border)' }}
            >
              <div>
                <div className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>
                  {s.name}
                </div>
                <div className="mono text-xs" style={{ color: 'var(--subtle)' }}>
                  onchain: {s.onchain}
                </div>
              </div>
              <div className="text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
                {s.meaning} <span style={{ color: 'var(--ink-2)' }}>Next: {s.next}</span>
              </div>
            </div>
          ))}
        </Card>
      </Section>

      <Section title="Who can do what">
        <Card>
          {RULES.map((r) => (
            <div
              key={r.fn}
              className="grid gap-1 border-b px-5 py-4 last:border-b-0 sm:grid-cols-[11rem_1fr]"
              style={{ borderColor: 'var(--border)' }}
            >
              <div>
                <div className="mono text-sm font-medium" style={{ color: 'var(--ink)' }}>
                  {r.fn}
                </div>
                <div className="text-xs" style={{ color: 'var(--subtle)' }}>
                  {r.who}
                </div>
              </div>
              <div className="text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
                {r.when}
              </div>
            </div>
          ))}
        </Card>
      </Section>

      <Section title="Limits and risks">
        <ul className="space-y-2">
          {LIMITS.map((text, index) => (index === 0 && V2_ENABLED ? ARBITER_LIMIT : text)).map((text) => (
            <li
              key={text}
              className="rounded-2xl px-5 py-3 text-sm leading-relaxed"
              style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--muted)' }}
            >
              {text}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Contract">
        <Card>
          <InfoRow label="Network">{NETWORK.label}, chain ID {TARGET_CHAIN_ID}{NETWORK.realMoney ? '' : ' (test USDC, no real value)'}</InfoRow>
          <InfoRow label="PayFlowEscrow">
            <span className="mono break-all text-xs">{PAYFLOW_ESCROW.address}</span>{' '}
            <CopyButton value={PAYFLOW_ESCROW.address} label="contract address" />
          </InfoRow>
          <InfoRow label="USDC token">
            <span className="mono break-all text-xs">{USDC_ADDRESS}</span>
          </InfoRow>
          <InfoRow label="Deployment transaction">
            <ExtLink href={explorerTx(NETWORK.deployTx)}>View on explorer</ExtLink>
          </InfoRow>
          <InfoRow label="Build">Solidity 0.8.28, OpenZeppelin 5.1.0, 87 automated tests</InfoRow>
          <InfoRow label="Links">
            <span className="flex flex-wrap justify-end gap-x-4 gap-y-1">
              <ExtLink href={explorerAddress(PAYFLOW_ESCROW.address)}>Explorer</ExtLink>
              <ExtLink href={REPO_URL}>Source code</ExtLink>
              <ExtLink href={`${REPO_URL}/blob/main/src/abi/PayFlowEscrow.abi.json`}>ABI</ExtLink>
              <ExtLink href={`${REPO_URL}/blob/main/docs/SECURITY_CONCERNS.md`}>Security notes</ExtLink>
            </span>
          </InfoRow>
        </Card>
        {NETWORK.realMoney && (
          <p className="mt-3 text-xs leading-relaxed" style={{ color: 'var(--subtle)' }}>
            An earlier first version of the contract (
            <span className="mono">{RETIRED_CONTRACT}</span>) is retired and no longer used by this app. It held no
            funds when it was retired.
          </p>
        )}
        {NETWORK.escrowV2 && (
          <div className="mt-3 rounded-2xl px-5 py-4 text-sm leading-relaxed" style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--muted)' }}>
            <div className="font-semibold" style={{ color: 'var(--ink)' }}>
              Arbiter version (V2)
            </div>
            <p className="mt-1">
              A second contract adds optional dispute resolution. New payments on this network use it. Payments made
              with the first contract stay available in My Payments.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="mono break-all text-xs">{NETWORK.escrowV2}</span>
              <CopyButton value={NETWORK.escrowV2} label="V2 contract address" />
              <ExtLink href={explorerAddress(NETWORK.escrowV2)}>Explorer</ExtLink>
            </div>
          </div>
        )}
      </Section>

      {V2_ENABLED && (
        <Section title="Disputes and the arbiter">
          <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
            {ARBITER_FLOW.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Under consideration">
        <p className="mb-3 text-sm" style={{ color: 'var(--muted)' }}>
          These are ideas, not promises. Anything that changes the contract would be a new, separately reviewed
          deployment.
        </p>
        <ul className="list-disc space-y-1 pl-5 text-sm" style={{ color: 'var(--muted)' }}>
          {IDEAS.map((idea) => (
            <li key={idea}>{idea}</li>
          ))}
        </ul>
      </Section>
    </div>
  )
}
