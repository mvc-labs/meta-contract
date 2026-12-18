import ProtoHeader = require('./protoheader')
import Common = require('./common')
import { mvc } from 'mvc-scrypt'
import { NFT_SELL_FT_V2_CODE_HASH, NFT_V3_CODE_HASH, FT_V3_CODE_HASH } from './artifacts'

/**
 * NftSellFtV2Proto - Fixed 199-byte OP_RETURN data tail for NftSellForTokenV2.
 *
 * Body field order (front -> back):
 *   salt(8) | feeAmount(u64le) | feeAddr(20) | tokenAmount(u64le)
 *   | tokenCodeHash(20) | tokenID(20) | sellerAddr(20)
 *   | tokenIndex(u64le) | nftGenesis(20) | nftID(20) | nftCodeHash(20)
 *   | protoVersion(u32le=1) | protoType(u32le=108) | 'metacontract'(12)
 */
export const PROTO_TYPE = 108
export const PROTO_VERSION = 1

export const DUST_LIMIT = 546
export const MAX_UINT64 = BigInt('18446744073709551615')
export const SALT_LEN = 8
export const OP_PUSH_LEN = 2

export const NFT_CODE_HASH_OFFSET = ProtoHeader.PROTO_HEADER_OFFSET + ProtoHeader.HASH_LEN // 45
export const NFT_ID_OFFSET = NFT_CODE_HASH_OFFSET + ProtoHeader.UNIQUE_ID_LEN              // 65
export const NFT_GENESIS_OFFSET = NFT_ID_OFFSET + ProtoHeader.HASH_LEN                     // 85
export const TOKEN_INDEX_OFFSET = NFT_GENESIS_OFFSET + ProtoHeader.AMOUNT_LEN              // 93
export const SELLER_ADDR_OFFSET = TOKEN_INDEX_OFFSET + ProtoHeader.ADDRESS_LEN             // 113
export const TOKEN_ID_OFFSET = SELLER_ADDR_OFFSET + ProtoHeader.UNIQUE_ID_LEN              // 133
export const TOKEN_CODE_HASH_OFFSET = TOKEN_ID_OFFSET + ProtoHeader.HASH_LEN               // 153
export const TOKEN_AMOUNT_OFFSET = TOKEN_CODE_HASH_OFFSET + ProtoHeader.AMOUNT_LEN         // 161
export const FEE_ADDR_OFFSET = TOKEN_AMOUNT_OFFSET + ProtoHeader.ADDRESS_LEN               // 181
export const FEE_AMOUNT_OFFSET = FEE_ADDR_OFFSET + ProtoHeader.AMOUNT_LEN                  // 189
export const SALT_OFFSET = FEE_AMOUNT_OFFSET + SALT_LEN                                    // 197

export const RAW_DATA_LEN = SALT_OFFSET                                                    // 197
export const DATA_LEN = RAW_DATA_LEN + OP_PUSH_LEN                                         // 199

export const NULL_ADDRESS = Buffer.alloc(20, 0)
export const DATA_TAIL = Buffer.from('c2000000ff', 'hex')
export const SCRIPT_CODE_HASH = NFT_SELL_FT_V2_CODE_HASH
export const CANONICAL_NFT_V3_CODE_HASH = NFT_V3_CODE_HASH
export const CANONICAL_FT_V3_CODE_HASH = FT_V3_CODE_HASH

export interface NftSellFtV2Data {
  salt: Buffer          // 8 bytes
  feeAmount: bigint     // u64 FT raw units (0 iff feeAddr is NULL_ADDRESS; > 0 otherwise)
  feeAddr: Buffer       // 20 bytes (NULL_ADDRESS iff feeAmount == 0)
  tokenAmount: bigint   // u64 FT raw units paid to seller (> 0)
  tokenCodeHash: Buffer // 20 bytes (must equal FT_V3_CODE_HASH for sell())
  tokenID: Buffer       // 20 bytes
  sellerAddr: Buffer    // 20 bytes (non-zero P2PKH hash160)
  tokenIndex: bigint    // u64 NFT index
  nftGenesis: Buffer    // 20 bytes collection genesisHash
  nftID: Buffer         // 20 bytes NFT ID
  nftCodeHash: Buffer   // 20 bytes (must equal NFT_V3_CODE_HASH for sell())
}

function validateFtFee(feeAddr: Buffer, feeAmount: bigint, tokenAmount: bigint): void {
  if (feeAmount < BigInt(0) || feeAmount > MAX_UINT64) {
    throw new Error('feeAmount out of uint64 bounds')
  }
  if (feeAddr.equals(NULL_ADDRESS)) {
    if (feeAmount !== BigInt(0)) {
      throw new Error('feeAmount must be 0 when feeAddr is NULL_ADDRESS')
    }
  } else {
    if (feeAmount <= BigInt(0)) {
      throw new Error('feeAmount must be > 0 when feeAddr is non-zero')
    }
    if (tokenAmount + feeAmount > MAX_UINT64) {
      throw new Error('tokenAmount + feeAmount exceeds MAX_UINT64')
    }
  }
}

export function buildNftSellFtV2DataPart(d: NftSellFtV2Data): Buffer {
  if (d.salt.length !== SALT_LEN) throw new Error('salt must be 8 bytes')
  for (const [name, buf] of [
    ['feeAddr', d.feeAddr],
    ['tokenCodeHash', d.tokenCodeHash],
    ['tokenID', d.tokenID],
    ['sellerAddr', d.sellerAddr],
    ['nftGenesis', d.nftGenesis],
    ['nftID', d.nftID],
    ['nftCodeHash', d.nftCodeHash],
  ] as [string, Buffer][]) {
    if (buf.length !== 20) throw new Error(`${name} must be 20 bytes`)
  }
  if (d.sellerAddr.equals(NULL_ADDRESS)) throw new Error('sellerAddr cannot be zero/burn address')
  if (d.tokenID.equals(NULL_ADDRESS)) throw new Error('tokenID cannot be zero')
  if (d.tokenCodeHash.equals(NULL_ADDRESS)) throw new Error('tokenCodeHash cannot be zero')
  if (d.nftID.equals(NULL_ADDRESS)) throw new Error('nftID cannot be zero')
  if (d.nftCodeHash.equals(NULL_ADDRESS)) throw new Error('nftCodeHash cannot be zero')
  if (d.tokenAmount <= BigInt(0) || d.tokenAmount > MAX_UINT64) {
    throw new Error('tokenAmount must be positive uint64')
  }
  if (d.tokenIndex < BigInt(0) || d.tokenIndex > MAX_UINT64) {
    throw new Error('tokenIndex out of uint64 bounds')
  }
  validateFtFee(d.feeAddr, d.feeAmount, d.tokenAmount)

  const body = Buffer.concat([
    d.salt,
    Common.getUInt64Buf(d.feeAmount),
    d.feeAddr,
    Common.getUInt64Buf(d.tokenAmount),
    d.tokenCodeHash,
    d.tokenID,
    d.sellerAddr,
    Common.getUInt64Buf(d.tokenIndex),
    d.nftGenesis,
    d.nftID,
    d.nftCodeHash,
    Common.getUInt32Buf(PROTO_VERSION),
    Common.getUInt32Buf(PROTO_TYPE),
    ProtoHeader.PROTO_FLAG,
  ])
  const dataPart = Common.buildScriptData(body)
  if (dataPart.length !== RAW_DATA_LEN) {
    throw new Error(`NftSellFtV2Proto dataPart length mismatch: got ${dataPart.length}, expected ${RAW_DATA_LEN}`)
  }
  return dataPart
}

export function parseNftSellFtV2Script(script: Buffer): NftSellFtV2Data {
  const slen = script.length
  if (slen <= DATA_LEN + 1) throw new Error('script too short for NftSellFtV2Proto')
  if (
    script[slen - DATA_LEN - 1] !== 0x6a ||
    script[slen - DATA_LEN] !== 0x4c ||
    script[slen - DATA_LEN + 1] !== RAW_DATA_LEN
  ) {
    throw new Error('invalid NftSellFtV2Proto OP_RETURN/OP_PUSHDATA1 envelope')
  }
  if (!script.slice(slen - ProtoHeader.DATA_VERSION_LEN).equals(DATA_TAIL)) {
    throw new Error('invalid NftSellFtV2Proto dataVersion trailer')
  }
  const expectedHeader = Buffer.concat([
    Common.getUInt32Buf(PROTO_VERSION),
    Common.getUInt32Buf(PROTO_TYPE),
    ProtoHeader.PROTO_FLAG,
  ])
  const actualHeader = script.slice(
    slen - ProtoHeader.PROTO_HEADER_OFFSET,
    slen - ProtoHeader.PROTO_HEADER_OFFSET + ProtoHeader.HEADER_LEN
  )
  if (!actualHeader.equals(expectedHeader)) {
    throw new Error('invalid NftSellFtV2Proto header')
  }
  const data: NftSellFtV2Data = {
    salt: Buffer.from(script.slice(slen - SALT_OFFSET, slen - FEE_AMOUNT_OFFSET)),
    feeAmount: Common.readBigUInt64LE(script, slen - FEE_AMOUNT_OFFSET),
    feeAddr: Buffer.from(script.slice(slen - FEE_ADDR_OFFSET, slen - TOKEN_AMOUNT_OFFSET)),
    tokenAmount: Common.readBigUInt64LE(script, slen - TOKEN_AMOUNT_OFFSET),
    tokenCodeHash: Buffer.from(script.slice(slen - TOKEN_CODE_HASH_OFFSET, slen - TOKEN_ID_OFFSET)),
    tokenID: Buffer.from(script.slice(slen - TOKEN_ID_OFFSET, slen - SELLER_ADDR_OFFSET)),
    sellerAddr: Buffer.from(script.slice(slen - SELLER_ADDR_OFFSET, slen - TOKEN_INDEX_OFFSET)),
    tokenIndex: Common.readBigUInt64LE(script, slen - TOKEN_INDEX_OFFSET),
    nftGenesis: Buffer.from(script.slice(slen - NFT_GENESIS_OFFSET, slen - NFT_ID_OFFSET)),
    nftID: Buffer.from(script.slice(slen - NFT_ID_OFFSET, slen - NFT_CODE_HASH_OFFSET)),
    nftCodeHash: Buffer.from(script.slice(slen - NFT_CODE_HASH_OFFSET, slen - ProtoHeader.PROTO_HEADER_OFFSET)),
  }
  if (data.sellerAddr.equals(NULL_ADDRESS)) throw new Error('NftSellFtV2Proto zero sellerAddr')
  if (data.tokenID.equals(NULL_ADDRESS)) throw new Error('NftSellFtV2Proto zero tokenID')
  if (data.tokenCodeHash.equals(NULL_ADDRESS)) throw new Error('NftSellFtV2Proto zero tokenCodeHash')
  if (data.nftID.equals(NULL_ADDRESS)) throw new Error('NftSellFtV2Proto zero nftID')
  if (data.nftCodeHash.equals(NULL_ADDRESS)) throw new Error('NftSellFtV2Proto zero nftCodeHash')
  if (data.tokenAmount <= BigInt(0)) throw new Error('NftSellFtV2Proto non-positive tokenAmount')
  validateFtFee(data.feeAddr, data.feeAmount, data.tokenAmount)
  return data
}

export function getScriptCode(script: Buffer): Buffer {
  return script.slice(0, script.length - DATA_LEN)
}

export function getScriptCodeHash(script: Buffer): Buffer {
  return mvc.crypto.Hash.sha256ripemd160(getScriptCode(script))
}

export function getScriptHash(script: Buffer): Buffer {
  return mvc.crypto.Hash.sha256ripemd160(script)
}

export function verifyNftSellFtV2Script(
  script: Buffer,
  options: { expectedCodeHashHex?: string; requireCanonicalV3Assets?: boolean } = {}
): NftSellFtV2Data {
  const data = parseNftSellFtV2Script(script)
  const expected = (options.expectedCodeHashHex || SCRIPT_CODE_HASH).toLowerCase()
  const actual = getScriptCodeHash(script).toString('hex')
  if (actual !== expected) {
    throw new Error(`NftSellForTokenV2 codeHash mismatch: got ${actual}, expected ${expected}`)
  }
  if (options.requireCanonicalV3Assets !== false) {
    if (data.nftCodeHash.toString('hex') !== CANONICAL_NFT_V3_CODE_HASH) {
      throw new Error(
        `NftSellFtV2Proto nftCodeHash ${data.nftCodeHash.toString('hex')} != canonical NFT v3 ${CANONICAL_NFT_V3_CODE_HASH}`
      )
    }
    if (data.tokenCodeHash.toString('hex') !== CANONICAL_FT_V3_CODE_HASH) {
      throw new Error(
        `NftSellFtV2Proto tokenCodeHash ${data.tokenCodeHash.toString('hex')} != canonical FT v3 ${CANONICAL_FT_V3_CODE_HASH}`
      )
    }
  }
  return data
}
