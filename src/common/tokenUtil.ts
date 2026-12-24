import * as mvc from '../mvc'
import { Bytes } from 'mvc-scrypt'
import BN = require('../bn.js')
import { CodeError, ErrCode } from './error'

export const RABIN_SIG_LEN = 384
export const MAX_UINT64 = new BN('18446744073709551615')

export let toBufferLE = function (num: number | string, width: number) {
  const hex = num.toString(16)
  const buffer = Buffer.from(hex.padStart(width * 2, '0').slice(0, width * 2), 'hex')
  buffer.reverse()
  return buffer
}

export let getUInt8Buf = function (amount: number) {
  const buf = Buffer.alloc(1, 0)
  buf.writeUInt8(amount)
  return buf
}

export let getUInt16Buf = function (amount: number) {
  const buf = Buffer.alloc(2, 0)
  buf.writeUInt16LE(amount)
  return buf
}

export let getUInt32Buf = function (index: number) {
  const buf = Buffer.alloc(4, 0)
  buf.writeUInt32LE(index)
  return buf
}

export let getUInt64Buf = function (amount: number) {
  return new BN(amount.toString()).toBuffer({ endian: 'little', size: 8 })
}

// Encodes a BN as a fixed 8-byte little-endian uint64 buffer. bn.js silently encodes negative
// values as zeros and returns more than 8 bytes for values >= 2^64, so both are rejected here
// instead of being truncated and corrupting the fixed-width protocol data part.
export const getUInt64BufFromBN = function (amount: BN): Buffer {
  if (amount.isNeg() || amount.gt(MAX_UINT64)) {
    throw new CodeError(
      ErrCode.EC_INVALID_ARGUMENT,
      `amount must be within the uint64 range [0, ${MAX_UINT64.toString(10)}] but got ${amount.toString(10)}`
    )
  }
  return amount.toBuffer({ endian: 'little', size: 8 })
}

// Parses a user supplied token amount. bn.js evaluates dirty strings arithmetically
// (new BN('100.5') === 9985), so the decimal format is checked before parsing.
export const parseTokenAmount = function (amount: string | BN | number, name: string): BN {
  const amountStr = amount.toString().trim()
  if (!/^\d+$/.test(amountStr)) {
    throw new CodeError(
      ErrCode.EC_INVALID_ARGUMENT,
      `${name} must be an unsigned integer string but got ${amount}`
    )
  }
  const parsed = new BN(amountStr)
  if (parsed.lten(0)) {
    throw new CodeError(
      ErrCode.EC_INVALID_ARGUMENT,
      `${name} must be greater than 0 but now is ${amount}`
    )
  }
  if (parsed.gt(MAX_UINT64)) {
    throw new CodeError(
      ErrCode.EC_INVALID_ARGUMENT,
      `${name} must not exceed the uint64 maximum ${MAX_UINT64.toString(10)} but now is ${amount}`
    )
  }
  return parsed
}

export let getTxIdBuf = function (txid: string) {
  const buf = Buffer.from(txid, 'hex').reverse()
  return buf
}

export let getScriptHashBuf = function (scriptBuf: Buffer) {
  const buf = Buffer.from(mvc.crypto.Hash.sha256ripemd160(scriptBuf))
  return buf
}

export let writeVarint = function (buf: Buffer) {
  const n = buf.length
  let header: Buffer
  let res = Buffer.alloc(0)
  if (n < 0xfd) {
    header = getUInt8Buf(n)
  } else if (n < 0x10000) {
    header = Buffer.concat([Buffer.from('fd', 'hex'), getUInt16Buf(n)])
  } else if (n < 0x100000000) {
    header = Buffer.concat([Buffer.from('fe', 'hex'), getUInt32Buf(n)])
  } else if (n < 0x10000000000000000) {
    header = Buffer.concat([Buffer.from('ff', 'hex'), getUInt64Buf(n)])
  }

  return Buffer.concat([header, buf])
}

export let getLockingScriptFromPreimage = function (buf: Buffer) {
  if (!buf) {
    return
  }
  const offset = 4 + 32 + 32 + 32 + 4
  buf = buf.slice(offset, buf.length)
  const n = buf[0]
  buf = buf.slice(1, buf.length)
  let lockingScriptBuf
  if (n < 0xfd) {
    let len = n
    lockingScriptBuf = buf.slice(0, len)
  } else if (n == 0xfd) {
    let len = buf.slice(0, 2).readUInt16LE(0)
    lockingScriptBuf = buf.slice(2, len + 2)
  } else if (n == 0xfe) {
    let len = buf.slice(0, 4).readUInt32LE(0)
    lockingScriptBuf = buf.slice(4, len + 4)
  } else if (n == 0xff) {
    let lenBig = BigInt(0)
    for (let i = 7; i >= 0; i--) {
      lenBig = (lenBig << BigInt(8)) | BigInt(buf[i])
    }
    let len = Number(lenBig)
    lockingScriptBuf = buf.slice(8, len + 8)
  }
  return lockingScriptBuf
}

export let getGenesisHashFromLockingScript = function (lockingScript: any): Buffer {
  let genesisHash: Buffer
  let c = 0
  for (let i = 0; i < lockingScript.chunks.length; i++) {
    let chunk = lockingScript.chunks[i]
    if (chunk.buf && chunk.buf.length == 20) {
      c++
      if (c == 11) {
        genesisHash = chunk.buf
        break
      }
    }
  }
  return genesisHash
}

export let getRabinPubKeyHashArray = function (rabinPubKeys: BN[]) {
  let buf = Buffer.alloc(0)
  for (let i = 0; i < rabinPubKeys.length; i++) {
    buf = Buffer.concat([
      buf,
      mvc.crypto.Hash.sha256ripemd160(this.toBufferLE(rabinPubKeys[i].toString(16), this.RABIN_SIG_LEN)),
    ])
  }
  return buf
}

export function getOutpointBuf(txid: string, index: number): Buffer {
  const txidBuf = Buffer.from(txid, 'hex').reverse()
  const indexBuf = Buffer.alloc(4, 0)
  indexBuf.writeUInt32LE(index)
  let buf = Buffer.concat([txidBuf, indexBuf])
  return buf
}

export const getEmptyTxOutputProof = function () {
  const data = {
    txHeader: new Bytes(''),
    hashProof: new Bytes(''),
    satoshiBytes: new Bytes(''),
    scriptHash: new Bytes(''),
  }
  return data
}

export const buildScriptData = function (data: Buffer) {
  let res = Buffer.concat([data, getUInt32Buf(0), getUInt8Buf(255)])
  const pushDataLen = getOpPushDataLen(res.length)
  res.writeUInt32LE(pushDataLen + data.length, data.length)
  return res
}

export const getOpPushDataLen = function (dataLen: number) {
  if (dataLen <= 75) {
    return 1
  } else if (dataLen <= 255) {
    return 2
  } else if (dataLen <= 65535) {
    return 3
  } else {
    return 5
  }
}

export function getTxidInfo(tx: mvc.Transaction) {
  const writer: any = new mvc.encoding.BufferWriter()
  writer.writeUInt32LE(tx.version)
  writer.writeUInt32LE(tx.nLockTime)
  writer.writeUInt32LE(tx.inputs.length)
  writer.writeUInt32LE(tx.outputs.length)

  const inputWriter: any = new mvc.encoding.BufferWriter()
  const inputWriter2: any = new mvc.encoding.BufferWriter()
  for (const input of tx.inputs) {
    inputWriter.writeReverse(input.prevTxId)
    inputWriter.writeUInt32LE(input.outputIndex)
    inputWriter.writeUInt32LE(input.sequenceNumber)

    inputWriter2.write(mvc.crypto.Hash.sha256(input.script.toBuffer()))
  }
  const inputHashProof = inputWriter.toBuffer()
  writer.write(mvc.crypto.Hash.sha256(inputHashProof))
  writer.write(mvc.crypto.Hash.sha256(inputWriter2.toBuffer()))

  const outputWriter: any = new mvc.encoding.BufferWriter()
  for (const output of tx.outputs) {
    outputWriter.writeUInt64LEBN(output.satoshisBN)
    outputWriter.write(mvc.crypto.Hash.sha256(output.script.toBuffer()))
  }
  const outputHashProof = outputWriter.toBuffer()
  writer.write(mvc.crypto.Hash.sha256(outputHashProof))

  const txHeader = writer.toBuffer().toString('hex')

  return {
    txHeader,
    inputHashProof: inputHashProof.toString('hex'),
    outputHashProof: outputHashProof.toString('hex'),
  }
}

export const getTxInputProof = function (tx: mvc.Transaction, inputIndex: number) {
  const info = getTxidInfo(tx)
  const txHeader = new Bytes(info.txHeader)
  const input = tx.inputs[inputIndex]
  const res = {
    hashProof: new Bytes(info.inputHashProof),
    txHash: new Bytes(
      Buffer.from(input.prevTxId as any, 'hex')
        .reverse()
        .toString('hex')
    ),
    outputIndexBytes: new Bytes(getUInt32Buf(input.outputIndex).toString('hex')),
    sequenceBytes: new Bytes(getUInt32Buf(input.sequenceNumber).toString('hex')),
  }
  return [res, txHeader]
}

export const getTxOutputProof = function (tx: mvc.Transaction, outputIndex: number) {
  const info = getTxidInfo(tx)
  const output = tx.outputs[outputIndex]
  const res = {
    txHeader: new Bytes(info.txHeader),
    hashProof: new Bytes(info.outputHashProof),
    satoshiBytes: new Bytes(getUInt64Buf(output.satoshis).toString('hex')),
    scriptHash: new Bytes(mvc.crypto.Hash.sha256(output.script.toBuffer()).toString('hex')),
  }
  return res
}

export const getTxInfoHex = function (tx: mvc.Transaction, outputIndex: number) {
  const info = getTxidInfo(tx)
  const output = tx.outputs[outputIndex]

  return {
    txHeader: info.txHeader,
    txHashProof: info.outputHashProof,
    txSatoshi: getUInt64Buf(output.satoshis).toString('hex'),
  }
}
