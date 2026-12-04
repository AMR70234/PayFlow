import { useEffect, useState } from 'react'
import Layout from './components/Layout'
import Dashboard from './components/Dashboard'
import CreatePayment from './components/CreatePayment'
import PaymentDetail from './components/PaymentDetail'
import MyPayments from './components/MyPayments'
import RequestLink from './components/RequestLink'
import Landing from './components/Landing'
import { useAccount } from 'wagmi'
import { parsePaymentRequest, type PaymentRequest } from './paymentRequest'

type View =
  | { page: 'dashboard' }
  | { page: 'create' }
  | { page: 'request' }
  | { page: 'detail'; paymentId: bigint }
  | { page: 'my-payments' }

export default function App() {
  // Visitors without a connected wallet see the explainer instead of an empty dashboard.
  // 'connecting' and 'reconnecting' are excluded so a returning user does not see a flash of it.
  const { status } = useAccount()

  // A shared request link (?to=&amount=&note=) opens the create form prefilled.
  const [request, setRequest] = useState<PaymentRequest | undefined>(() =>
    parsePaymentRequest(window.location.search),
  )
  const [view, setView] = useState<View>(() => (request ? { page: 'create' } : { page: 'dashboard' }))

  // Drop the query from the address bar once it has been read.
  useEffect(() => {
    if (request) window.history.replaceState(null, '', window.location.pathname)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function go(next: View) {
    // The prefill only applies to the first visit to the create form.
    if (next.page !== 'create') setRequest(undefined)
    setView(next)
  }

  function goToDetail(id: bigint) {
    if (id > 0n) {
      go({ page: 'detail', paymentId: id })
    } else {
      go({ page: 'my-payments' })
    }
  }

  function getTitle(): string | undefined {
    switch (view.page) {
      case 'create': return 'New Payment'
      case 'request': return 'Request Payment'
      case 'detail': return `Payment #${Number((view).paymentId)}`
      case 'my-payments': return 'My Payments'
      default: return undefined
    }
  }

  function getOnBack(): (() => void) | undefined {
    if (view.page === 'dashboard') return undefined
    return () => go({ page: 'dashboard' })
  }

  return (
    <Layout title={getTitle()} onBack={getOnBack()}>
      {view.page === 'dashboard' && status === 'disconnected' && <Landing />}

      {view.page === 'dashboard' && status !== 'disconnected' && (
        <Dashboard
          onCreatePayment={() => go({ page: 'create' })}
          onRequestPayment={() => go({ page: 'request' })}
          onViewPayment={(id) => go({ page: 'detail', paymentId: id })}
          onMyPayments={() => go({ page: 'my-payments' })}
        />
      )}

      {view.page === 'create' && (
        <CreatePayment prefill={request} onSuccess={(id) => goToDetail(id)} />
      )}

      {view.page === 'request' && <RequestLink />}

      {view.page === 'detail' && (
        <PaymentDetail
          paymentId={(view).paymentId}
          onBack={() => go({ page: 'dashboard' })}
        />
      )}

      {view.page === 'my-payments' && (
        <MyPayments
          onViewPayment={(id) => go({ page: 'detail', paymentId: id })}
        />
      )}
    </Layout>
  )
}
