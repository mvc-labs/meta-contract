import ProtoHeader = require('./protoheader')
import Common = require('./common')
import { mvc } from 'mvc-scrypt'
import { NFT_SELL_SPACE_V2_CODE_HASH, NFT_V3_CODE_HASH } from './artifacts'

/**
 * NftSellSpaceV2Proto - Fixed 159-byte OP_RETURN data tail for NftSellForSpaceV2.
 *
 * Body field order (front -> back):
 *   salt(8) | feeAmount(u64le) | feeAddr(20) | priceSats(u64le) | sellerAddr(20)
 *   | tokenIndex(u64le) | nftGenesis(20) | nftID(20) | nftCodeHash(20)
 *   | protoVersion(u32le=1) | protoType(u32le=107) | 'metacontract'(12)
 */
export const PROTO_TYPE = 107
export const PROTO_VERSION = 1

export const DUST_LIMIT = 546
export const MAX_UINT64 = BigInt('18446744073709551615')
export const MAX_SPACE_SATS = BigInt('2100000000000000')
export const SALT_LEN = 8
export const OP_PUSH_LEN = 2

export const NFT_CODE_HASH_OFFSET = ProtoHeader.PROTO_HEADER_OFFSET + ProtoHeader.HASH_LEN // 45
export const NFT_ID_OFFSET = NFT_CODE_HASH_OFFSET + ProtoHeader.UNIQUE_ID_LEN              // 65
export const NFT_GENESIS_OFFSET = NFT_ID_OFFSET + ProtoHeader.HASH_LEN                     // 85
export const TOKEN_INDEX_OFFSET = NFT_GENESIS_OFFSET + ProtoHeader.AMOUNT_LEN              // 93
export const SELLER_ADDR_OFFSET = TOKEN_INDEX_OFFSET + ProtoHeader.ADDRESS_LEN             // 113
export const PRICE_SATS_OFFSET = SELLER_ADDR_OFFSET + ProtoHeader.AMOUNT_LEN               // 121
export const FEE_ADDR_OFFSET = PRICE_SATS_OFFSET + ProtoHeader.ADDRESS_LEN                 // 141
export const FEE_AMOUNT_OFFSET = FEE_ADDR_OFFSET + ProtoHeader.AMOUNT_LEN                  // 149
export const SALT_OFFSET = FEE_AMOUNT_OFFSET + SALT_LEN                                    // 157

export const RAW_DATA_LEN = SALT_OFFSET                                                    // 157
export const DATA_LEN = RAW_DATA_LEN + OP_PUSH_LEN                                         // 159

export const NULL_ADDRESS = Buffer.alloc(20, 0)
export const DATA_TAIL = Buffer.from('9a000000ff', 'hex')
export const SCRIPT_CODE_HASH = NFT_SELL_SPACE_V2_CODE_HASH
export const CANONICAL_NFT_V3_CODE_HASH = NFT_V3_CODE_HASH

export interface NftSellSpaceV2Data {
  salt: Buffer          // 8 bytes
  feeAmount: bigint     // u64 SPACE sats (0 iff feeAddr is NULL_ADDRESS; >= 546 otherwise)
  feeAddr: Buffer       // 20 bytes (NULL_ADDRESS iff feeAmount == 0)
  priceSats: bigint     // u64 SPACE sats paid to seller (>= 546)
  sellerAddr: Buffer    // 20 bytes (non-zero P2PKH hash160)
  tokenIndex: bigint    // u64 NFT index within collection
  nftGenesis: Buffer    // 20 bytes collection genesisHash
  nftID: Buffer         // 20 bytes NFT ID
  nftCodeHash: Buffer   // 20 bytes (must equal NFT_V3_CODE_HASH for sell())
}

function validateSpaceFee(feeAddr: Buffer, feeAmount: bigint, priceSats: bigint): void {
  if (feeAmount < BigInt(0) || feeAmount > MAX_SPACE_SATS) {
    throw new Error('feeAmount out of SPACE supply bounds')
  }
  if (feeAddr.equals(NULL_ADDRESS)) {
    if (feeAmount !== BigInt(0)) {
      throw new Error('feeAmount must be 0 when feeAddr is NULL_ADDRESS')
    }
  } else {
    if (feeAmount < BigInt(DUST_LIMIT)) {
      throw new Error(`feeAmount must be >= ${DUST_LIMIT} when feeAddr is non-zero`)
    }
    if (priceSats + feeAmount > MAX_SPACE_SATS) {
      throw new Error('priceSats + feeAmount exceeds MAX_SPACE_SATS')
    }
  }
}

export function buildNftSellSpaceV2DataPart(d: NftSellSpaceV2Data): Buffer {
  if (d.salt.length !== SALT_LEN) throw new Error('salt must be 8 bytes')
  for (const [name, buf] of [
    ['feeAddr', d.feeAddr],
    ['sellerAddr', d.sellerAddr],
    ['nftGenesis', d.nftGenesis],
    ['nftID', d.nftID],
    ['nftCodeHash', d.nftCodeHash],
  ] as [string, Buffer][]) {
    if (buf.length !== 20) throw new Error(`${name} must be 20 bytes`)
  }
  if (d.sellerAddr.equals(NULL_ADDRESS)) throw new Error('sellerAddr cannot be zero/burn address')
  if (d.nftID.equals(NULL_ADDRESS)) throw new Error('nftID cannot be zero')
  if (d.nftCodeHash.equals(NULL_ADDRESS)) throw new Error('nftCodeHash cannot be zero')
  if (d.tokenIndex < BigInt(0) || d.tokenIndex > MAX_UINT64) {
    throw new Error('tokenIndex out of uint64 bounds')
  }
  if (d.priceSats < BigInt(DUST_LIMIT) || d.priceSats > MAX_SPACE_SATS) {
    throw new Error(`priceSats must be between ${DUST_LIMIT} and MAX_SPACE_SATS`)
  }
  validateSpaceFee(d.feeAddr, d.feeAmount, d.priceSats)

  const body = Buffer.concat([
    d.salt,
    Common.getUInt64Buf(d.feeAmount),
    d.feeAddr,
    Common.getUInt64Buf(d.priceSats),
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
    throw new Error(`NftSellSpaceV2Proto dataPart length mismatch: got ${dataPart.length}, expected ${RAW_DATA_LEN}`)
  }
  return dataPart
}

export function parseNftSellSpaceV2Script(script: Buffer): NftSellSpaceV2Data {
  const slen = script.length
  if (slen <= DATA_LEN + 1) throw new Error('script too short for NftSellSpaceV2Proto')
  if (
    script[slen - DATA_LEN - 1] !== 0x6a ||
    script[slen - DATA_LEN] !== 0x4c ||
    script[slen - DATA_LEN + 1] !== RAW_DATA_LEN
  ) {
    throw new Error('invalid NftSellSpaceV2Proto OP_RETURN/OP_PUSHDATA1 envelope')
  }
  if (!script.slice(slen - ProtoHeader.DATA_VERSION_LEN).equals(DATA_TAIL)) {
    throw new Error('invalid NftSellSpaceV2Proto dataVersion trailer')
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
    throw new Error('invalid NftSellSpaceV2Proto header')
  }
  const data: NftSellSpaceV2Data = {
    salt: Buffer.from(script.slice(slen - SALT_OFFSET, slen - FEE_AMOUNT_OFFSET)),
    feeAmount: Common.readBigUInt64LE(script, slen - FEE_AMOUNT_OFFSET),
    feeAddr: Buffer.from(script.slice(slen - FEE_ADDR_OFFSET, slen - PRICE_SATS_OFFSET)),
    priceSats: Common.readBigUInt64LE(script, slen - PRICE_SATS_OFFSET),
    sellerAddr: Buffer.from(script.slice(slen - SELLER_ADDR_OFFSET, slen - TOKEN_INDEX_OFFSET)),
    tokenIndex: Common.readBigUInt64LE(script, slen - TOKEN_INDEX_OFFSET),
    nftGenesis: Buffer.from(script.slice(slen - NFT_GENESIS_OFFSET, slen - NFT_ID_OFFSET)),
    nftID: Buffer.from(script.slice(slen - NFT_ID_OFFSET, slen - NFT_CODE_HASH_OFFSET)),
    nftCodeHash: Buffer.from(script.slice(slen - NFT_CODE_HASH_OFFSET, slen - ProtoHeader.PROTO_HEADER_OFFSET)),
  }
  if (data.sellerAddr.equals(NULL_ADDRESS)) throw new Error('NftSellSpaceV2Proto zero sellerAddr')
  if (data.nftID.equals(NULL_ADDRESS)) throw new Error('NftSellSpaceV2Proto zero nftID')
  if (data.nftCodeHash.equals(NULL_ADDRESS)) throw new Error('NftSellSpaceV2Proto zero nftCodeHash')
  if (data.priceSats < BigInt(DUST_LIMIT) || data.priceSats > MAX_SPACE_SATS) {
    throw new Error('NftSellSpaceV2Proto priceSats out of SPACE supply bounds')
  }
  validateSpaceFee(data.feeAddr, data.feeAmount, data.priceSats)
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

export function verifyNftSellSpaceV2Script(
  script: Buffer,
  options: { expectedCodeHashHex?: string; requireCanonicalNftV3?: boolean } = {}
): NftSellSpaceV2Data {
  const data = parseNftSellSpaceV2Script(script)
  const expected = (options.expectedCodeHashHex || SCRIPT_CODE_HASH).toLowerCase()
  const actual = getScriptCodeHash(script).toString('hex')
  if (actual !== expected) {
    throw new Error(`NftSellForSpaceV2 codeHash mismatch: got ${actual}, expected ${expected}`)
  }
  if (options.requireCanonicalNftV3 !== false) {
    if (data.nftCodeHash.toString('hex') !== CANONICAL_NFT_V3_CODE_HASH) {
      throw new Error(
        `NftSellSpaceV2Proto nftCodeHash ${data.nftCodeHash.toString('hex')} != canonical NFT v3 ${CANONICAL_NFT_V3_CODE_HASH}`
      )
    }
  }
  return data
}
