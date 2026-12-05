import { useEffect, useRef } from 'react'
import { useWriteContract, useWaitForTransactionReceipt } from 'wagmi'
import { toast } from 'sonner'
import type { Abi } from 'viem'
import { TARGET_CHAIN_ID } from '../contract'
import { parseOnchainError } from '../utils'

interface Call {
  address: `0x${string}`
  abi: Abi
  functionName: string
  args?: readonly unknown[]
}

/**
 * One contract call with its wallet prompt and confirmation.
 * `onConfirmed` runs once after the transaction is confirmed onchain, never before.
 * Errors from the wallet or the contract are turned into a readable message.
 */
export function useContractAction(onConfirmed?: () => void) {
  const { writeContract, data: hash, isPending, error, reset } = useWriteContract()
  const { isLoading: isConfirming, isSuccess, error: receiptError } = useWaitForTransactionReceipt({ hash })

  const doneRef = useRef(false)
  const callback = useRef(onConfirmed)
  useEffect(() => {
    callback.current = onConfirmed
  })

  useEffect(() => {
    if (isSuccess && !doneRef.current) {
      doneRef.current = true
      callback.current?.()
    }
  }, [isSuccess])

  function run(call: Call) {
    doneRef.current = false
    reset()
    writeContract(
      { ...call, chainId: TARGET_CHAIN_ID },
      {
        onError: (e) => {
          const text = parseOnchainError(e)
          if (text !== 'Transaction cancelled.') toast.error(text)
        },
      },
    )
  }

  const failure = error ?? receiptError
  return {
    run,
    reset,
    hash,
    isPending,
    isConfirming,
    isSuccess,
    errorText: failure ? parseOnchainError(failure) : '',
  }
}
