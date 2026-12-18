import ProtoHeader = require('./protoheader')
import Common = require('./common')
import { mvc } from 'mvc-scrypt'
import { TOKEN_BUY_NFT_V2_CODE_HASH, FT_V3_CODE_HASH } from './artifacts'

/**
 * TokenBuyNftV2Proto - Fixed 239-byte OP_RETURN data tail for TokenBuyForNftV2.
 *
 * Body field order (front -> back):
 *   salt(8) | buyerAddr(20) | sellerAddr(20) | feeAddr(20)
 *   | tokenCodeHash(20) | tokenID(20)
 *   | listingOutpoint(36, wire txid + u32le vout)
 *   | nftOutpoint(36, wire txid + u32le vout)
 *   | expectedHashOutputs(32)
 *   | protoVersion(u32le=1) | protoType(u32le=109) | 'metacontract'(12)
 */
export const PROTO_TYPE = 109
export const PROTO_VERSION = 1

export const DUST_LIMIT = 546
export const SALT_LEN = 8
export const OUTPOINT_LEN = 36
export const OP_PUSH_LEN = 2

export const EXPECTED_HASH_OUTPUTS_OFFSET = ProtoHeader.PROTO_HEADER_OFFSET + 32    // 57
export const NFT_OUTPOINT_OFFSET = EXPECTED_HASH_OUTPUTS_OFFSET + OUTPOINT_LEN      // 93
export const LISTING_OUTPOINT_OFFSET = NFT_OUTPOINT_OFFSET + OUTPOINT_LEN           // 129
export const TOKEN_ID_OFFSET = LISTING_OUTPOINT_OFFSET + ProtoHeader.UNIQUE_ID_LEN  // 149
export const TOKEN_CODE_HASH_OFFSET = TOKEN_ID_OFFSET + ProtoHeader.HASH_LEN        // 169
export const FEE_ADDR_OFFSET = TOKEN_CODE_HASH_OFFSET + ProtoHeader.ADDRESS_LEN     // 189
export const SELLER_ADDR_OFFSET = FEE_ADDR_OFFSET + ProtoHeader.ADDRESS_LEN         // 209
export const BUYER_ADDR_OFFSET = SELLER_ADDR_OFFSET + ProtoHeader.ADDRESS_LEN       // 229
export const SALT_OFFSET = BUYER_ADDR_OFFSET + SALT_LEN                             // 237

export const RAW_DATA_LEN = SALT_OFFSET                                             // 237
export const DATA_LEN = RAW_DATA_LEN + OP_PUSH_LEN                                  // 239

export const NULL_ADDRESS = Buffer.alloc(20, 0)
export const DATA_TAIL = Buffer.from('ea000000ff', 'hex')
export const SCRIPT_CODE_HASH = TOKEN_BUY_NFT_V2_CODE_HASH
export const CANONICAL_FT_V3_CODE_HASH = FT_V3_CODE_HASH

export interface TokenBuyNftV2Data {
  salt: Buffer                // 8 bytes
  buyerAddr: Buffer           // 20 bytes
  sellerAddr: Buffer          // 20 bytes
  feeAddr: Buffer             // 20 bytes (NULL_ADDRESS if no fee)
  tokenCodeHash: Buffer       // 20 bytes (must equal FT_V3_CODE_HASH for settle())
  tokenID: Buffer             // 20 bytes
  listingOutpoint: Buffer     // 36 bytes (wire txid + u32le vout)
  nftOutpoint: Buffer         // 36 bytes (wire txid + u32le vout)
  expectedHashOutputs: Buffer // 32 bytes
}

export function buildTokenBuyNftV2DataPart(d: TokenBuyNftV2Data): Buffer {
  if (d.salt.length !== SALT_LEN) throw new Error('salt must be 8 bytes')
  for (const [name, buf] of [
    ['buyerAddr', d.buyerAddr],
    ['sellerAddr', d.sellerAddr],
    ['feeAddr', d.feeAddr],
    ['tokenCodeHash', d.tokenCodeHash],
    ['tokenID', d.tokenID],
  ] as [string, Buffer][]) {
    if (buf.length !== 20) throw new Error(`${name} must be 20 bytes`)
  }
  if (d.listingOutpoint.length !== OUTPOINT_LEN) throw new Error('listingOutpoint must be 36 bytes')
  if (d.nftOutpoint.length !== OUTPOINT_LEN) throw new Error('nftOutpoint must be 36 bytes')
  if (d.expectedHashOutputs.length !== 32) throw new Error('expectedHashOutputs must be 32 bytes')
  if (d.buyerAddr.equals(NULL_ADDRESS)) throw new Error('buyerAddr cannot be zero/burn address')
  if (d.sellerAddr.equals(NULL_ADDRESS)) throw new Error('sellerAddr cannot be zero/burn address')
  if (d.tokenID.equals(NULL_ADDRESS)) throw new Error('tokenID cannot be zero')
  if (d.tokenCodeHash.equals(NULL_ADDRESS)) throw new Error('tokenCodeHash cannot be zero')

  const body = Buffer.concat([
    d.salt,
    d.buyerAddr,
    d.sellerAddr,
    d.feeAddr,
    d.tokenCodeHash,
    d.tokenID,
    d.listingOutpoint,
    d.nftOutpoint,
    d.expectedHashOutputs,
    Common.getUInt32Buf(PROTO_VERSION),
    Common.getUInt32Buf(PROTO_TYPE),
    ProtoHeader.PROTO_FLAG,
  ])
  const dataPart = Common.buildScriptData(body)
  if (dataPart.length !== RAW_DATA_LEN) {
    throw new Error(`TokenBuyNftV2Proto dataPart length mismatch: got ${dataPart.length}, expected ${RAW_DATA_LEN}`)
  }
  return dataPart
}

export function parseTokenBuyNftV2Script(script: Buffer): TokenBuyNftV2Data {
  const slen = script.length
  if (slen <= DATA_LEN + 1) throw new Error('script too short for TokenBuyNftV2Proto')
  if (
    script[slen - DATA_LEN - 1] !== 0x6a ||
    script[slen - DATA_LEN] !== 0x4c ||
    script[slen - DATA_LEN + 1] !== RAW_DATA_LEN
  ) {
    throw new Error('invalid TokenBuyNftV2Proto OP_RETURN/OP_PUSHDATA1 envelope')
  }
  if (!script.slice(slen - ProtoHeader.DATA_VERSION_LEN).equals(DATA_TAIL)) {
    throw new Error('invalid TokenBuyNftV2Proto dataVersion trailer')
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
    throw new Error('invalid TokenBuyNftV2Proto header')
  }
  const data: TokenBuyNftV2Data = {
    salt: Buffer.from(script.slice(slen - SALT_OFFSET, slen - BUYER_ADDR_OFFSET)),
    buyerAddr: Buffer.from(script.slice(slen - BUYER_ADDR_OFFSET, slen - SELLER_ADDR_OFFSET)),
    sellerAddr: Buffer.from(script.slice(slen - SELLER_ADDR_OFFSET, slen - FEE_ADDR_OFFSET)),
    feeAddr: Buffer.from(script.slice(slen - FEE_ADDR_OFFSET, slen - TOKEN_CODE_HASH_OFFSET)),
    tokenCodeHash: Buffer.from(script.slice(slen - TOKEN_CODE_HASH_OFFSET, slen - TOKEN_ID_OFFSET)),
    tokenID: Buffer.from(script.slice(slen - TOKEN_ID_OFFSET, slen - LISTING_OUTPOINT_OFFSET)),
    listingOutpoint: Buffer.from(script.slice(slen - LISTING_OUTPOINT_OFFSET, slen - NFT_OUTPOINT_OFFSET)),
    nftOutpoint: Buffer.from(script.slice(slen - NFT_OUTPOINT_OFFSET, slen - EXPECTED_HASH_OUTPUTS_OFFSET)),
    expectedHashOutputs: Buffer.from(
      script.slice(slen - EXPECTED_HASH_OUTPUTS_OFFSET, slen - ProtoHeader.PROTO_HEADER_OFFSET)
    ),
  }
  if (data.buyerAddr.equals(NULL_ADDRESS)) throw new Error('TokenBuyNftV2Proto zero buyerAddr')
  if (data.sellerAddr.equals(NULL_ADDRESS)) throw new Error('TokenBuyNftV2Proto zero sellerAddr')
  if (data.tokenID.equals(NULL_ADDRESS)) throw new Error('TokenBuyNftV2Proto zero tokenID')
  if (data.tokenCodeHash.equals(NULL_ADDRESS)) throw new Error('TokenBuyNftV2Proto zero tokenCodeHash')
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

export function verifyTokenBuyNftV2Script(
  script: Buffer,
  options: { expectedCodeHashHex?: string; requireCanonicalFtV3?: boolean } = {}
): TokenBuyNftV2Data {
  const data = parseTokenBuyNftV2Script(script)
  const expected = (options.expectedCodeHashHex || SCRIPT_CODE_HASH).toLowerCase()
  const actual = getScriptCodeHash(script).toString('hex')
  if (actual !== expected) {
    throw new Error(`TokenBuyForNftV2 codeHash mismatch: got ${actual}, expected ${expected}`)
  }
  if (options.requireCanonicalFtV3 !== false) {
    if (data.tokenCodeHash.toString('hex') !== CANONICAL_FT_V3_CODE_HASH) {
      throw new Error(
        `TokenBuyNftV2Proto tokenCodeHash ${data.tokenCodeHash.toString('hex')} != canonical FT v3 ${CANONICAL_FT_V3_CODE_HASH}`
      )
    }
  }
  return data
}
