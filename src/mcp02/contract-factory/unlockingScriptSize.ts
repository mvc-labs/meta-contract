import * as mvc from '../../mvc'
import { buildTypeClasses, Bytes, SigHashPreimage, getPreimage, toHex } from '../../scryptlib'
import { sighashType } from '../../common/utils'
import { Prevouts } from '../../common/Prevouts'
import * as TokenUtil from '../../common/tokenUtil'
import { dummyAddress, dummyTxId } from '../../common/dummy'

const { TxInputProof, TxOutputProof } = buildTypeClasses(require('../contract-desc/txUtil_desc.json'))

export { TxInputProof, TxOutputProof }

// Bytes of one entry of the input / output hash proofs of a transaction
export const TX_INPUT_PROOF_ENTRY_LEN = 32 + 4 + 4
export const TX_OUTPUT_PROOF_ENTRY_LEN = 8 + 32
export const TX_HEADER_LEN = 4 + 4 + 4 + 4 + 32 + 32 + 32

/**
 * Counts behind a token input that the tx proofs of its unlocking script scale with:
 * the inputs and outputs of the transaction that created it, and the outputs of the
 * transaction that created the token input before it.
 */
export type TokenInputShape = {
  txInputCount: number
  txOutputCount: number
  prevTxOutputCount: number
}

// The shape of a token input spent by a transfer or a mint with a handful of fee utxos
const DEFAULT_TOKEN_INPUT_SHAPE: TokenInputShape = { txInputCount: 4, txOutputCount: 4, prevTxOutputCount: 4 }

export function toTokenInputShapes(tokenInputs: number | TokenInputShape[]): TokenInputShape[] {
  if (typeof tokenInputs === 'number') {
    return new Array(Math.max(tokenInputs, 0)).fill(DEFAULT_TOKEN_INPUT_SHAPE)
  }
  return tokenInputs
}

// The largest count of every kind, so a single size covers all token inputs
export function maxTokenInputShape(shapes: TokenInputShape[]): TokenInputShape {
  return shapes.reduce(
    (max, shape) => ({
      txInputCount: Math.max(max.txInputCount, shape.txInputCount),
      txOutputCount: Math.max(max.txOutputCount, shape.txOutputCount),
      prevTxOutputCount: Math.max(max.prevTxOutputCount, shape.prevTxOutputCount),
    }),
    { txInputCount: 0, txOutputCount: 0, prevTxOutputCount: 0 }
  )
}

/**
 * A transaction spending `lockingScript`, large enough to derive sighash preimages and
 * tx proofs of the same lengths as those of a real transaction.
 */
export function txSpending(
  lockingScript: mvc.Script,
  inputCount: number = 1,
  outputCount: number = 1
): mvc.Transaction {
  const tx = new mvc.Transaction()
  tx.version = 10
  for (let i = 0; i < inputCount; i++) {
    tx.addInput(
      new mvc.Transaction.Input({
        output: new mvc.Transaction.Output({ script: lockingScript, satoshis: 1 }),
        prevTxId: dummyTxId,
        outputIndex: i,
        script: mvc.Script.empty(),
      })
    )
  }
  for (let i = 0; i < outputCount; i++) {
    tx.addOutput(
      new mvc.Transaction.Output({
        script: mvc.Script.buildPublicKeyHashOut(dummyAddress),
        satoshis: 1,
      })
    )
  }
  return tx
}

/**
 * The scriptCode signed for an amount check input: the data part that follows the code
 * separator of the contract locking script (the same call the tx builders make)
 */
export function dataPartScriptCode(lockingScript: mvc.Script): mvc.Script {
  return (lockingScript as any).subScript(0) as mvc.Script
}

/**
 * Sighash preimage of the first input of a transaction spending `lockingScript`
 */
export function dummyPreimage(lockingScript: mvc.Script, scriptCode: mvc.Script): SigHashPreimage {
  return new SigHashPreimage(toHex(getPreimage(txSpending(lockingScript), scriptCode, 1, 0, sighashType)))
}

/**
 * prevouts argument covering every input of the transaction
 */
export function dummyPrevouts(inputCount: number): Bytes {
  const prevouts = new Prevouts()
  for (let i = 0; i < inputCount; i++) {
    prevouts.addVout(dummyTxId, i)
  }
  return new Bytes(prevouts.toHex())
}

/**
 * tokenTxHeader and tokenTxInputProof of a token input created by `shape.txInputCount` inputs
 */
export function dummyTokenInputProof(lockingScript: mvc.Script, shape: TokenInputShape) {
  const inputProof = TokenUtil.getTxInputProof(txSpending(lockingScript, shape.txInputCount), 0)
  return {
    txHeader: inputProof[1] as Bytes,
    txInputProof: new TxInputProof(inputProof[0]),
  }
}

/**
 * prevTokenTxOutputProof of a token input whose previous token transaction has
 * `outputCount` outputs
 */
export function dummyTxOutputProof(lockingScript: mvc.Script, outputCount: number) {
  return new TxOutputProof(TokenUtil.getTxOutputProof(txSpending(lockingScript, 1, outputCount), 0))
}

/**
 * Argument data of the given byte length
 */
export function sizedBytes(size: number): Bytes {
  return new Bytes(Buffer.alloc(size).toString('hex'))
}
