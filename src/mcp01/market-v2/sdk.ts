import {
  mvc,
  buildContractClass,
  buildTypeClasses,
  getPreimage,
  toHex,
  SigHashPreimage,
  signTx,
  PubKey,
  Sig,
  Bytes,
  Ripemd160,
} from 'mvc-scrypt'
import Common = require('./common')
import ProtoHeader = require('./protoheader')
import NftProto = require('./nftProto')
import TokenProto = require('./tokenProto')
import NftSellSpaceV2Proto = require('./nftSellSpaceV2Proto')
import NftSellFtV2Proto = require('./nftSellFtV2Proto')
import TokenBuyNftV2Proto = require('./tokenBuyNftV2Proto')
import {
  NFT_V3_CODE_HASH,
  NFT_GENESIS_V3_CODE_HASH,
  NFT_V3_MAX_BATCH,
  NFT_V3_UNLOCK_CHECK_CODE_HASHES,
  NFT_V3_UNLOCK_CHECK_MAX_OUTPUTS,
  FT_V3_CODE_HASH,
  FT_V3_UNLOCK_CHECK_2TO5_CODE_HASH,
  FT_V3_UNLOCK_CHECK_4TO8_CODE_HASH,
  FT_V3_UNLOCK_CHECK_8TO12_CODE_HASH,
  NFT_SELL_SPACE_V2_CODE_HASH,
  NFT_SELL_FT_V2_CODE_HASH,
  TOKEN_BUY_NFT_V2_CODE_HASH,
  NFT_V3_DESC,
  NFT_GENESIS_V3_DESC,
  NFT_UNLOCK_CHECK_V3_3_DESC,
  NFT_UNLOCK_CHECK_V3_6_DESC,
  NFT_UNLOCK_CHECK_V3_10_DESC,
  NFT_UNLOCK_CHECK_V3_20_DESC,
  NFT_UNLOCK_CHECK_V3_100_DESC,
  TX_UTIL_DESC,
  NFT_SELL_FOR_SPACE_V2_DESC,
  NFT_SELL_FOR_TOKEN_V2_DESC,
  TOKEN_BUY_FOR_NFT_V2_DESC,
} from './artifacts'

/**
 * Portable, zero-fs, zero-compiler TypeScript SDK for MCP01 NFT v3 + SIGHASH_ALL NFT Market V2.
 * Supports:
 *   - MCP01 NFT v3 genesis initialization (`buildGenesisInitTx`, enforcing MVC v10 via `assertGenesisInitTxV10`),
 *     minting (single `unlock` and batch `unlockBatch` up to MAX_BATCH=10),
 *     P2PKH transfer (`OP_TRANSFER`), and contract unlock (`OP_UNLOCK_FROM_CONTRACT` with >65B script).
 *   - NftSellForSpaceV2 (`sell` / `cancel` / `reclaimOrphan`, Proto-107):
 *     On-chain `sell()` enforces 4..8 inputs; this SDK additionally enforces dust-only `inputs[2]`
 *     (`buildSpaceCheckPrepTx`, satoshis <= nftOutputSatoshis) and buyer-signed 25B P2PKH `inputs[3..]`
 *     so unsigned check UTXOs can never be profitably front-run (Audit NF-A / R3-01).
 *   - NftSellForTokenV2 (`sell` / `cancel` / `reclaimOrphan`, Proto-108) paired with
 *     TokenBuyForNftV2 (`settle` / `refund`, Proto-109) and frozen mainnet MCP02 FT v3.
 *     Operational note (Audit NF-D): 6/7-input FT SettleTx inherits witness TXID malleability from
 *     frozen mainnet FT v3; wait for on-chain confirmation before building child txs spending SettleTx outputs.
 */

export {
  NFT_V3_CODE_HASH,
  NFT_GENESIS_V3_CODE_HASH,
  NFT_V3_MAX_BATCH,
  NFT_V3_UNLOCK_CHECK_CODE_HASHES,
  NFT_V3_UNLOCK_CHECK_MAX_OUTPUTS,
  FT_V3_CODE_HASH,
  FT_V3_UNLOCK_CHECK_2TO5_CODE_HASH,
  FT_V3_UNLOCK_CHECK_4TO8_CODE_HASH,
  FT_V3_UNLOCK_CHECK_8TO12_CODE_HASH,
  NFT_SELL_SPACE_V2_CODE_HASH,
  NFT_SELL_FT_V2_CODE_HASH,
  TOKEN_BUY_NFT_V2_CODE_HASH,
}

export const TX_VERSION = Common.TX_VERSION
export const SIG_HASH_ALL = Common.SIG_HASH_ALL
export const DUST_LIMIT = Common.DUST_LIMIT
export const MIN_SPACE_INPUTS = 4
export const MAX_SPACE_INPUTS = 8
export const MAX_FT_INPUTS = 7
export const OP_FALSE_OP_RETURN_SCRIPT_BUF = Buffer.from('006a', 'hex')
export const OP_FALSE_OP_RETURN_OUTPUT_BUF = Common.buildOutput(OP_FALSE_OP_RETURN_SCRIPT_BUF, 0)
const NULL_ADDRESS = Buffer.alloc(20, 0)

let cachedClasses: ReturnType<typeof buildClasses> | null = null

function buildClasses() {
  const NftV3 = buildContractClass(NFT_V3_DESC as any)
  const NftGenesisV3 = buildContractClass(NFT_GENESIS_V3_DESC as any)
  const NftUnlockCheckV3_3 = buildContractClass(NFT_UNLOCK_CHECK_V3_3_DESC as any)
  const NftUnlockCheckV3_6 = buildContractClass(NFT_UNLOCK_CHECK_V3_6_DESC as any)
  const NftUnlockCheckV3_10 = buildContractClass(NFT_UNLOCK_CHECK_V3_10_DESC as any)
  const NftUnlockCheckV3_20 = buildContractClass(NFT_UNLOCK_CHECK_V3_20_DESC as any)
  const NftUnlockCheckV3_100 = buildContractClass(NFT_UNLOCK_CHECK_V3_100_DESC as any)
  const NftSellForSpaceV2 = buildContractClass(NFT_SELL_FOR_SPACE_V2_DESC as any)
  const NftSellForTokenV2 = buildContractClass(NFT_SELL_FOR_TOKEN_V2_DESC as any)
  const TokenBuyForNftV2 = buildContractClass(TOKEN_BUY_FOR_NFT_V2_DESC as any)
  const { TxInputProof, TxOutputProof } = buildTypeClasses(TX_UTIL_DESC as any)

  return {
    NftV3,
    NftGenesisV3,
    NftUnlockCheckV3Variants: [
      NftUnlockCheckV3_3,
      NftUnlockCheckV3_6,
      NftUnlockCheckV3_10,
      NftUnlockCheckV3_20,
      NftUnlockCheckV3_100,
    ],
    NftSellForSpaceV2,
    NftSellForTokenV2,
    TokenBuyForNftV2,
    TxInputProof,
    TxOutputProof,
  }
}

export function loadNftV3AndMarketV2Classes() {
  if (!cachedClasses) {
    cachedClasses = buildClasses()
  }
  return cachedClasses
}

export function getPrevoutsBuf(tx: mvc.Transaction): Buffer {
  const parts: Buffer[] = []
  for (const input of tx.inputs) {
    const txidWire = Buffer.from(input.prevTxId).reverse()
    const voutBuf = Common.getUInt32Buf(input.outputIndex)
    parts.push(txidWire, voutBuf)
  }
  return Buffer.concat(parts)
}

export function serializeOutputs(tx: mvc.Transaction, startIndex = 0, endIndex?: number): Buffer {
  const parts: Buffer[] = []
  const end = endIndex === undefined ? tx.outputs.length : endIndex
  for (let i = startIndex; i < end; i++) {
    const out = tx.outputs[i]
    parts.push(Common.buildOutput(out.script.toBuffer(), out.satoshis))
  }
  return Buffer.concat(parts)
}

/**
 * Guard against fee-stuffing phishing listings (Audit B-03): verifies that
 * price + fee does not exceed the buyer's explicit maxTotalSpend ceiling.
 */
export function assertMaxTotalSpend(
  price: bigint,
  fee: bigint,
  maxTotalSpend: bigint,
  label = 'totalSpend'
): bigint {
  if (price < BigInt(0) || fee < BigInt(0)) {
    throw new Error(`${label}: negative price or fee`)
  }
  const total = price + fee
  if (total > maxTotalSpend) {
    throw new Error(
      `${label} ${total.toString()} (price=${price.toString()} + fee=${fee.toString()}) exceeds buyer maxTotalSpend=${maxTotalSpend.toString()}`
    )
  }
  return total
}

/**
 * Assert that the transaction creating an initial NftGenesisV3 (O0 / sensibleID) UTXO uses
 * MVC v10 (tx.version === 10). Under Option A, O0's creating txHeader is verified via C-1
 * TxUtil on the first NFT spend and second genesis hop; a default v1 gen0Tx would let Tx1
 * succeed silently while permanently bricking O1 and first-batch NFTs (Audit R2-02).
 */
export function assertGenesisInitTxV10(gen0Tx: mvc.Transaction): void {
  if (!gen0Tx || typeof (gen0Tx as any).toBuffer !== 'function' || gen0Tx.version !== TX_VERSION) {
    throw new Error(
      `Initial NftGenesisV3 (O0) funding tx MUST be an MVC Transaction with tx.version === ${TX_VERSION} (got ${
        gen0Tx && typeof (gen0Tx as any).toBuffer === 'function' ? gen0Tx.version : 'invalid-tx'
      }); non-v10 O0 permanently bricks O1 and first-batch NFTs`
    )
  }
}

/**
 * Cross-validate a buyer TokenBuyForNftV2 (Proto-109) escrow against its target
 * NftSellForTokenV2 (Proto-108) listing before broadcasting PrepTx/DepositTx (Audit N-06 / K-04).
 */
export function assertEscrowMatchesListing(
  listing: NftSellFtV2Proto.NftSellFtV2Data,
  escrow: TokenBuyNftV2Proto.TokenBuyNftV2Data
): void {
  if (
    !listing ||
    !Buffer.isBuffer(listing.sellerAddr) ||
    !Buffer.isBuffer(listing.feeAddr) ||
    !Buffer.isBuffer(listing.tokenID) ||
    !Buffer.isBuffer(listing.tokenCodeHash)
  ) {
    throw new Error('assertEscrowMatchesListing: invalid or incomplete targetListing fields')
  }
  if (!escrow.sellerAddr.equals(listing.sellerAddr)) {
    throw new Error('TokenBuyForNftV2 sellerAddr does not match target NftSellForTokenV2 listing')
  }
  if (!escrow.feeAddr.equals(listing.feeAddr)) {
    throw new Error('TokenBuyForNftV2 feeAddr does not match target NftSellForTokenV2 listing')
  }
  if (!escrow.tokenID.equals(listing.tokenID)) {
    throw new Error('TokenBuyForNftV2 tokenID does not match target NftSellForTokenV2 listing')
  }
  if (!escrow.tokenCodeHash.equals(listing.tokenCodeHash)) {
    throw new Error('TokenBuyForNftV2 tokenCodeHash does not match target NftSellForTokenV2 listing')
  }
}

/**
 * Pick the smallest NftUnlockContractCheckV3 variant index [0..4] whose MAX_OUTPUT >= nOutputs.
 */
export function selectNftUnlockCheckVariant(nOutputs: number): { index: number; maxOutputs: number; codeHash: string } {
  for (let i = 0; i < NFT_V3_UNLOCK_CHECK_MAX_OUTPUTS.length; i++) {
    if (nOutputs <= NFT_V3_UNLOCK_CHECK_MAX_OUTPUTS[i]) {
      return {
        index: i,
        maxOutputs: NFT_V3_UNLOCK_CHECK_MAX_OUTPUTS[i],
        codeHash: NFT_V3_UNLOCK_CHECK_CODE_HASHES[i],
      }
    }
  }
  throw new Error(`No NftUnlockContractCheckV3 variant supports ${nOutputs} outputs (max 100)`)
}

/**
 * Pick the canonical TokenUnlockContractCheckV3 slot for TokenBuyForNftV2.settle() & NftSellForTokenV2.sell():
 *   slot 0 = 4to8  (nOutputs <= 8)
 *   slot 1 = 8to12 (9 <= nOutputs <= 12)
 */
export function selectTokenUnlockCheckSlotForSettle(nOutputs: number): {
  slotIndex: 0 | 1
  codeHash: string
  maxOutputs: number
} {
  if (nOutputs <= 8) {
    return { slotIndex: 0, codeHash: FT_V3_UNLOCK_CHECK_4TO8_CODE_HASH, maxOutputs: 8 }
  }
  if (nOutputs <= 12) {
    return { slotIndex: 1, codeHash: FT_V3_UNLOCK_CHECK_8TO12_CODE_HASH, maxOutputs: 12 }
  }
  throw new Error(`TokenBuyForNftV2.settle supports at most 12 outputs (got ${nOutputs})`)
}

// ============================================================================
// MCP01 NFT v3 Contract Builders
// ============================================================================

export function buildNftDataPart(params: {
  metaOutpoint?: Buffer
  address: Buffer
  totalSupply: bigint
  tokenIndex: bigint
  genesisHash: Buffer
  sensibleID: Buffer
}): Buffer {
  const metaOutpoint = params.metaOutpoint || Buffer.alloc(36, 0)
  if (metaOutpoint.length !== 36) throw new Error('metaOutpoint must be 36 bytes')
  if (params.address.length !== 20) throw new Error('address must be 20 bytes')
  if (params.genesisHash.length !== 20) throw new Error('genesisHash must be 20 bytes')
  if (params.sensibleID.length !== 36) throw new Error('sensibleID must be 36 bytes')
  const body = Buffer.concat([
    metaOutpoint,
    params.address,
    Common.getUInt64Buf(params.totalSupply),
    Common.getUInt64Buf(params.tokenIndex),
    params.genesisHash,
    params.sensibleID,
    Common.getUInt32Buf(NftProto.PROTO_VERSION),
    Common.getUInt32Buf(NftProto.PROTO_TYPE),
    ProtoHeader.PROTO_FLAG,
  ])
  return Common.buildScriptData(body)
}

export function createNftGenesisV3Instance(params: {
  issuerAddr: Buffer
  totalSupply: bigint
  tokenIndex: bigint
  sensibleID?: Buffer
  metaOutpoint?: Buffer
}) {
  const { NftGenesisV3 } = loadNftV3AndMarketV2Classes()
  const inst = new NftGenesisV3()
  const data = buildNftDataPart({
    metaOutpoint: params.metaOutpoint,
    address: params.issuerAddr,
    totalSupply: params.totalSupply,
    tokenIndex: params.tokenIndex,
    genesisHash: Buffer.alloc(20, 0),
    sensibleID: params.sensibleID || Buffer.alloc(36, 0),
  })
  inst.setDataPart(data.toString('hex'))
  return inst
}

export function computeGenesisHash(genesisScriptBuf: Buffer, sensibleID: Buffer): Buffer {
  const canonicalZero = NftProto.getNewGenesisScript(genesisScriptBuf, sensibleID, BigInt(0))
  return Common.hash160(canonicalZero)
}

export function createNftV3Instance(params: {
  metaOutpoint?: Buffer
  address: Buffer
  totalSupply: bigint
  tokenIndex: bigint
  genesisHash: Buffer
  sensibleID: Buffer
}) {
  const { NftV3 } = loadNftV3AndMarketV2Classes()
  const inst = new NftV3(
    NFT_V3_UNLOCK_CHECK_CODE_HASHES.map((h) => new Bytes(h)),
    new Bytes(NFT_GENESIS_V3_CODE_HASH)
  )
  const data = buildNftDataPart(params)
  inst.setDataPart(data.toString('hex'))
  return inst
}

export function createNftUnlockCheckV3Instance(nftCodeHash: Buffer, nftID: Buffer, variantIndex: number) {
  const { NftUnlockCheckV3Variants } = loadNftV3AndMarketV2Classes()
  const Cls = NftUnlockCheckV3Variants[variantIndex]
  if (!Cls) throw new Error(`Invalid NftUnlockCheckV3 variantIndex: ${variantIndex}`)
  const inst = new Cls()
  const data = Common.buildScriptData(Buffer.concat([nftCodeHash, nftID]))
  inst.setDataPart(data.toString('hex'))
  return inst
}

export interface P2pkhFundingUtxo {
  txId: string
  outputIndex: number
  satoshis: number
  script: mvc.Script | Buffer | string
}

function toMvcScript(script: mvc.Script | Buffer | string): mvc.Script {
  if (Buffer.isBuffer(script)) return mvc.Script.fromBuffer(script)
  if (typeof script === 'string') return mvc.Script.fromHex(script)
  return script
}

function signFundingP2pkhInputs(
  tx: mvc.Transaction,
  fundingPrivKey: mvc.PrivateKey,
  count: number
): void {
  const pubKeyBuf = fundingPrivKey.publicKey.toBuffer()
  for (let i = 0; i < count; i++) {
    const out = tx.inputs[i].output
    const sig = mvc.Transaction.Sighash.sign(
      tx,
      fundingPrivKey,
      SIG_HASH_ALL,
      i,
      out.script,
      new mvc.crypto.BN(out.satoshis)
    )
    const sigBuf = Buffer.concat([sig.toDER(), Buffer.from([SIG_HASH_ALL])])
    tx.inputs[i].setScript(mvc.Script.empty().add(sigBuf).add(pubKeyBuf))
  }
}

/**
 * Build the initial NftGenesisV3 (O0 / sensibleID) funding transaction, hard-pinning MVC v10
 * (tx.version === 10) and validating via assertGenesisInitTxV10() (Audit R2-02 / R3-02).
 * Output 0 is the canonical initial NftGenesisV3 UTXO (tokenIndex = 0, sensibleID = 36 zero bytes);
 * its outpoint (tx.id, 0) becomes the collection's permanent sensibleID.
 */
export function buildGenesisInitTx(params: {
  issuerAddr: Buffer
  totalSupply: bigint
  metaOutpoint?: Buffer
  genesisSatoshis?: number
  fundingUtxos: P2pkhFundingUtxo[]
  changeAddress: mvc.Address
  feeSatoshis: number
  fundingPrivKey?: mvc.PrivateKey
}): {
  tx: mvc.Transaction
  genesisInst: any
  genesisOutputIndex: 0
  sensibleID: Buffer
  genesisHash: Buffer
} {
  const genesisSatoshis = params.genesisSatoshis ?? 1000
  if (params.totalSupply <= BigInt(0)) {
    throw new Error('buildGenesisInitTx: totalSupply must be > 0')
  }
  if (!Number.isInteger(genesisSatoshis) || genesisSatoshis < DUST_LIMIT) {
    throw new Error(`buildGenesisInitTx: genesisSatoshis (${genesisSatoshis}) must be >= ${DUST_LIMIT}`)
  }
  if (!params.fundingUtxos || params.fundingUtxos.length === 0) {
    throw new Error('buildGenesisInitTx: at least one funding UTXO is required')
  }
  if (!Number.isInteger(params.feeSatoshis) || params.feeSatoshis < 0) {
    throw new Error(`buildGenesisInitTx: invalid feeSatoshis (${params.feeSatoshis})`)
  }

  const genesisInst = createNftGenesisV3Instance({
    issuerAddr: params.issuerAddr,
    totalSupply: params.totalSupply,
    tokenIndex: BigInt(0),
    sensibleID: Buffer.alloc(36, 0),
    metaOutpoint: params.metaOutpoint,
  })

  const tx = new mvc.Transaction()
  tx.version = TX_VERSION
  let totalIn = 0
  for (const u of params.fundingUtxos) {
    const s = toMvcScript(u.script)
    if (!s.isPublicKeyHashOut() || s.toBuffer().length !== 25) {
      throw new Error('buildGenesisInitTx: fundingUtxos must be standard 25-byte P2PKH scripts')
    }
    Common.addTxInput(tx, u.txId, u.outputIndex, s, u.satoshis, true)
    totalIn += u.satoshis
  }
  Common.addTxOutput(tx, genesisInst.lockingScript, genesisSatoshis)
  const change = totalIn - genesisSatoshis - params.feeSatoshis
  if (change < 0) {
    throw new Error(
      `buildGenesisInitTx: insufficient funding (${totalIn} < ${genesisSatoshis + params.feeSatoshis})`
    )
  }
  if (change >= DUST_LIMIT) {
    Common.addTxOutput(tx, mvc.Script.buildPublicKeyHashOut(params.changeAddress), change)
  }
  if (params.fundingPrivKey) {
    signFundingP2pkhInputs(tx, params.fundingPrivKey, params.fundingUtxos.length)
  }
  assertGenesisInitTxV10(tx)

  const sensibleID = Common.getOutpoint(tx.id, 0)
  const genesisHash = computeGenesisHash(genesisInst.lockingScript.toBuffer(), sensibleID)
  return {
    tx,
    genesisInst,
    genesisOutputIndex: 0,
    sensibleID,
    genesisHash,
  }
}

/**
 * Build an MVC v10 dust-only PrepTx creating the NftUnlockContractCheckV3 UTXO for
 * NftSellForSpaceV2.sell() (Audit NF-A / R3-01).
 * Strictly bounds checkSatoshis within [DUST_LIMIT, nftOutputSatoshis] so the unsigned
 * check UTXO is never over-funded and cannot be profitably front-run in the mempool.
 * Buyer SPACE purchase price and miner fees MUST be provided via signed P2PKH inputs[3..].
 */
export function buildSpaceCheckPrepTx(params: {
  nftCodeHash?: Buffer
  nftID: Buffer
  nOutputs: number
  nftOutputSatoshis: number
  checkSatoshis?: number
  fundingUtxos: P2pkhFundingUtxo[]
  changeAddress: mvc.Address
  feeSatoshis: number
  fundingPrivKey?: mvc.PrivateKey
}): {
  tx: mvc.Transaction
  checkInst: any
  variantIndex: number
  checkOutputIndex: 0
} {
  const checkSatoshis = params.checkSatoshis ?? params.nftOutputSatoshis
  if (!Number.isInteger(params.nftOutputSatoshis) || params.nftOutputSatoshis < DUST_LIMIT) {
    throw new Error(`buildSpaceCheckPrepTx: nftOutputSatoshis (${params.nftOutputSatoshis}) must be >= ${DUST_LIMIT}`)
  }
  if (!Number.isInteger(checkSatoshis) || checkSatoshis < DUST_LIMIT || checkSatoshis > params.nftOutputSatoshis) {
    throw new Error(
      `buildSpaceCheckPrepTx: checkSatoshis (${checkSatoshis}) MUST stay within [${DUST_LIMIT}, ${params.nftOutputSatoshis}] (dust-only); never pre-fund SPACE buy price into unsigned check UTXOs (Audit NF-A / R3-01)`
    )
  }
  if (!params.fundingUtxos || params.fundingUtxos.length === 0) {
    throw new Error('buildSpaceCheckPrepTx: at least one funding UTXO is required')
  }
  if (!Number.isInteger(params.feeSatoshis) || params.feeSatoshis < 0) {
    throw new Error(`buildSpaceCheckPrepTx: invalid feeSatoshis (${params.feeSatoshis})`)
  }

  const variant = selectNftUnlockCheckVariant(params.nOutputs)
  const nftCodeHash = params.nftCodeHash || Buffer.from(NFT_V3_CODE_HASH, 'hex')
  const checkInst = createNftUnlockCheckV3Instance(nftCodeHash, params.nftID, variant.index)

  const tx = new mvc.Transaction()
  tx.version = TX_VERSION
  let totalIn = 0
  for (const u of params.fundingUtxos) {
    const s = toMvcScript(u.script)
    if (!s.isPublicKeyHashOut() || s.toBuffer().length !== 25) {
      throw new Error('buildSpaceCheckPrepTx: fundingUtxos must be standard 25-byte P2PKH scripts')
    }
    Common.addTxInput(tx, u.txId, u.outputIndex, s, u.satoshis, true)
    totalIn += u.satoshis
  }
  Common.addTxOutput(tx, checkInst.lockingScript, checkSatoshis)
  const change = totalIn - checkSatoshis - params.feeSatoshis
  if (change < 0) {
    throw new Error(
      `buildSpaceCheckPrepTx: insufficient funding (${totalIn} < ${checkSatoshis + params.feeSatoshis})`
    )
  }
  if (change >= DUST_LIMIT) {
    Common.addTxOutput(tx, mvc.Script.buildPublicKeyHashOut(params.changeAddress), change)
  }
  if (params.fundingPrivKey) {
    signFundingP2pkhInputs(tx, params.fundingPrivKey, params.fundingUtxos.length)
  }
  return {
    tx,
    checkInst,
    variantIndex: variant.index,
    checkOutputIndex: 0,
  }
}

// ============================================================================
// Market V2 Contract Builders (Zero-Constructor)
// ============================================================================

export function createNftSellForSpaceV2Instance(data: NftSellSpaceV2Proto.NftSellSpaceV2Data) {
  const { NftSellForSpaceV2 } = loadNftV3AndMarketV2Classes()
  const inst = new NftSellForSpaceV2()
  inst.setDataPart(NftSellSpaceV2Proto.buildNftSellSpaceV2DataPart(data).toString('hex'))
  return inst
}

export function createNftSellForTokenV2Instance(data: NftSellFtV2Proto.NftSellFtV2Data) {
  const { NftSellForTokenV2 } = loadNftV3AndMarketV2Classes()
  const inst = new NftSellForTokenV2()
  inst.setDataPart(NftSellFtV2Proto.buildNftSellFtV2DataPart(data).toString('hex'))
  return inst
}

export function createTokenBuyForNftV2Instance(
  data: TokenBuyNftV2Proto.TokenBuyNftV2Data,
  targetListing: NftSellFtV2Proto.NftSellFtV2Data
) {
  if (!targetListing) {
    throw new Error(
      'createTokenBuyForNftV2Instance: targetListing is required to cross-validate escrow against NftSellForTokenV2 listing (Audit N-06 / CK08)'
    )
  }
  assertEscrowMatchesListing(targetListing, data)
  const { TokenBuyForNftV2 } = loadNftV3AndMarketV2Classes()
  const inst = new TokenBuyForNftV2()
  inst.setDataPart(TokenBuyNftV2Proto.buildTokenBuyNftV2DataPart(data).toString('hex'))
  return inst
}

/**
 * Append exact `paddingCount` safe non-contract outputs to `tx`:
 * if `buyerSpaceChange` is provided (`satoshis >= DUST_LIMIT`), it becomes the first padding
 * output (34B P2PKH), and the remaining `paddingCount - 1` outputs are 11-byte 0-sat `006a` outputs.
 */
export function appendPaddingOutputs(
  tx: mvc.Transaction,
  paddingCount: number,
  buyerSpaceChange?: { address: mvc.Address; satoshis: number }
): Buffer {
  if (paddingCount < 0) throw new Error('paddingCount must be >= 0')
  const startIdx = tx.outputs.length
  let remaining = paddingCount
  if (buyerSpaceChange && buyerSpaceChange.satoshis >= DUST_LIMIT) {
    if (remaining === 0) throw new Error('paddingCount is 0 but buyerSpaceChange requested')
    Common.addTxOutput(tx, mvc.Script.buildPublicKeyHashOut(buyerSpaceChange.address), buyerSpaceChange.satoshis)
    remaining -= 1
  }
  const opRetScript = mvc.Script.fromBuffer(OP_FALSE_OP_RETURN_SCRIPT_BUF)
  for (let i = 0; i < remaining; i++) {
    Common.addTxOutput(tx, opRetScript, 0)
  }
  return serializeOutputs(tx, startIdx, startIdx + paddingCount)
}

/**
 * Precompute the exact `expectedHashOutputs` for a TokenBuyForNftV2 / NftSellForTokenV2 SettleTx
 * so the buyer can lock it into Proto-109 during PrepTx before funding DepositTx.
 */
export function computeExpectedSettleHashOutputs(params: {
  nftScript: Buffer
  buyerAddr: Buffer
  nftOutputSatoshis: number
  paddingOutputs: Buffer
  tokenScript: Buffer
  sellerAddr: Buffer
  tokenAmount: bigint
  feeAddr: Buffer
  feeAmount: bigint
  buyerChangeFtAmount?: bigint
  tokenOutputSatoshis: number
}): { expectedHashOutputs: Buffer; nftDeliveryOut: Buffer; restOutputs: Buffer } {
  const buyerChangeFtAmount = params.buyerChangeFtAmount ?? BigInt(0)
  if (buyerChangeFtAmount < BigInt(0)) {
    throw new Error('buyerChangeFtAmount cannot be negative')
  }
  if (params.tokenAmount + params.feeAmount + buyerChangeFtAmount > NftSellFtV2Proto.MAX_UINT64) {
    throw new Error('tokenAmount + feeAmount + buyerChangeFtAmount exceeds MAX_UINT64')
  }

  const nftDeliveryScript = NftProto.getNewNftScript(params.nftScript, params.buyerAddr)
  const nftDeliveryOut = Common.buildOutput(nftDeliveryScript, params.nftOutputSatoshis)

  const sellerTokenOut = Common.buildOutput(
    TokenProto.getNewTokenScript(params.tokenScript, params.sellerAddr, params.tokenAmount),
    params.tokenOutputSatoshis
  )
  const parts: Buffer[] = [params.paddingOutputs, sellerTokenOut]
  if (!params.feeAddr.equals(NftSellFtV2Proto.NULL_ADDRESS)) {
    parts.push(
      Common.buildOutput(
        TokenProto.getNewTokenScript(params.tokenScript, params.feeAddr, params.feeAmount),
        params.tokenOutputSatoshis
      )
    )
  }
  if (buyerChangeFtAmount > BigInt(0)) {
    parts.push(
      Common.buildOutput(
        TokenProto.getNewTokenScript(params.tokenScript, params.buyerAddr, buyerChangeFtAmount),
        params.tokenOutputSatoshis
      )
    )
  }
  const restOutputs = Buffer.concat(parts)
  const expectedHashOutputs = Common.hash256(Buffer.concat([nftDeliveryOut, restOutputs]))
  return { expectedHashOutputs, nftDeliveryOut, restOutputs }
}

// ============================================================================
// Witness / Unlocking Helpers (return FunctionCall ready for .toScript() or .verify())
// ============================================================================

export function buildNftV3UnlockCall(params: {
  tx: mvc.Transaction
  inputIndex: number
  nftInst: any
  nftTx: mvc.Transaction
  prevNftInputIndex: number
  prevNftTx: mvc.Transaction
  genesisScriptBuf?: Buffer
  operation: number
  // OP_TRANSFER
  senderPrivKey?: mvc.PrivateKey
  receiverAddr?: Buffer
  allowBurn?: boolean
  nftOutputSatoshis?: number
  opReturnScript?: Buffer
  changeAddress?: Buffer
  changeSatoshis?: number
  // OP_UNLOCK_FROM_CONTRACT
  contractInputIndex?: number
  contractTx?: mvc.Transaction
  contractScriptBuf?: Buffer
  amountCheckHashIndex?: number
  amountCheckInputIndex?: number
  amountCheckTx?: mvc.Transaction
  amountCheckScriptBuf?: Buffer
}) {
  const { TxInputProof, TxOutputProof } = loadNftV3AndMarketV2Classes()
  const { tx, inputIndex, nftInst, nftTx, prevNftInputIndex, prevNftTx, operation } = params
  const inputSatoshis = tx.inputs[inputIndex].output.satoshis
  const prevouts = getPrevoutsBuf(tx)
  const preimage = getPreimage(tx, nftInst.lockingScript, inputSatoshis, inputIndex, SIG_HASH_ALL)

  const [inProofObj, nftTxHeader] = Common.getTxInputProof(nftTx, prevNftInputIndex)
  const nftTxInputProof = new TxInputProof(inProofObj)
  const prevNftOutputIndex = nftTx.inputs[prevNftInputIndex].outputIndex
  const prevNftTxProof = new TxOutputProof(Common.getTxOutputProof(prevNftTx, prevNftOutputIndex))

  const nftScriptBuf = nftInst.lockingScript.toBuffer()
  const sensibleID = NftProto.getGenesisTxid(nftScriptBuf)
  const prevOutpoint = Buffer.concat([
    Buffer.from(nftTx.inputs[prevNftInputIndex].prevTxId, 'hex').reverse(),
    Common.getUInt32Buf(prevNftOutputIndex),
  ])

  const prevScriptBuf = prevNftTx.outputs[prevNftOutputIndex].script.toBuffer()
  const isPrevGenesis =
    sensibleID.equals(prevOutpoint) ||
    (prevScriptBuf.length > NftProto.DATA_LEN + 1 &&
      NftProto.getScriptCodeHash(prevScriptBuf).toString('hex') === NFT_GENESIS_V3_CODE_HASH)

  let prevNftAddress = Buffer.alloc(0)
  let genesisScriptBuf = params.genesisScriptBuf || Buffer.alloc(0)
  if (isPrevGenesis) {
    prevNftAddress = Buffer.alloc(0)
    if (genesisScriptBuf.length === 0) {
      genesisScriptBuf = prevScriptBuf
    }
  } else {
    genesisScriptBuf = Buffer.alloc(0)
    if (prevScriptBuf.length > NftProto.DATA_LEN) {
      prevNftAddress = NftProto.getNftAddress(prevScriptBuf)
    } else {
      prevNftAddress = Buffer.alloc(20, 0)
    }
  }

  let contractInputIndex = params.contractInputIndex ?? 0
  let contractTxProof = new TxOutputProof(Common.getEmptyTxOutputProof())
  let contractScriptBuf = params.contractScriptBuf || Buffer.alloc(0)
  if (operation === NftProto.OP_UNLOCK_FROM_CONTRACT && params.contractTx) {
    const cVout = tx.inputs[contractInputIndex].outputIndex
    contractTxProof = new TxOutputProof(Common.getTxOutputProof(params.contractTx, cVout))
    if (contractScriptBuf.length === 0) {
      contractScriptBuf = params.contractTx.outputs[cVout].script.toBuffer()
    }
  }

  let amountCheckHashIndex = params.amountCheckHashIndex ?? 0
  let amountCheckInputIndex = params.amountCheckInputIndex ?? 0
  let amountCheckTxProof = new TxOutputProof(Common.getEmptyTxOutputProof())
  let amountCheckScriptBuf = params.amountCheckScriptBuf || Buffer.alloc(0)
  if (operation === NftProto.OP_UNLOCK_FROM_CONTRACT && params.amountCheckTx) {
    const acVout = tx.inputs[amountCheckInputIndex].outputIndex
    amountCheckTxProof = new TxOutputProof(Common.getTxOutputProof(params.amountCheckTx, acVout))
    if (amountCheckScriptBuf.length === 0) {
      amountCheckScriptBuf = params.amountCheckTx.outputs[acVout].script.toBuffer()
    }
  }

  let pubKeyHex = Buffer.alloc(33, 0).toString('hex')
  let sigHex = '00'
  if (operation === NftProto.OP_TRANSFER && params.senderPrivKey) {
    pubKeyHex = toHex(params.senderPrivKey.publicKey)
    sigHex = toHex(signTx(tx, params.senderPrivKey, nftInst.lockingScript, inputSatoshis, inputIndex, SIG_HASH_ALL))
  }

  // Fail-closed guards (Audit N-05 / K-01 / K-02): never silently default receiverAddr or positive changeAddress to zero burn address
  let receiverAddress = Buffer.alloc(0)
  let nftOutputSatoshis = 0
  let opReturnScript = Buffer.alloc(0)
  let changeAddress = NULL_ADDRESS
  let changeSatoshis = 0

  if (operation === NftProto.OP_TRANSFER) {
    if (!params.receiverAddr || params.receiverAddr.length !== 20) {
      throw new Error('buildNftV3UnlockCall(OP_TRANSFER): explicit 20-byte receiverAddr is required')
    }
    if (params.receiverAddr.equals(NULL_ADDRESS) && !params.allowBurn) {
      throw new Error('buildNftV3UnlockCall(OP_TRANSFER): refusing to burn NFT to zero address without allowBurn: true')
    }
    receiverAddress = params.receiverAddr
    nftOutputSatoshis = params.nftOutputSatoshis ?? inputSatoshis
    opReturnScript = params.opReturnScript || Buffer.alloc(0)
    changeSatoshis = params.changeSatoshis ?? 0
    if (changeSatoshis < 0) {
      throw new Error('buildNftV3UnlockCall(OP_TRANSFER): changeSatoshis cannot be negative')
    }
    if (changeSatoshis > 0) {
      if (!params.changeAddress || params.changeAddress.length !== 20 || params.changeAddress.equals(NULL_ADDRESS)) {
        throw new Error('buildNftV3UnlockCall(OP_TRANSFER): changeSatoshis > 0 requires non-zero 20-byte changeAddress')
      }
      changeAddress = params.changeAddress
    } else {
      changeAddress = NULL_ADDRESS
    }
  }

  return nftInst.unlock(
    new SigHashPreimage(toHex(preimage)),
    new Bytes(prevouts.toString('hex')),
    prevNftInputIndex,
    new Bytes(prevNftAddress.toString('hex')),
    nftTxHeader,
    nftTxInputProof,
    prevNftTxProof,
    new Bytes(genesisScriptBuf.toString('hex')),
    contractInputIndex,
    contractTxProof,
    new Bytes(contractScriptBuf.toString('hex')),
    amountCheckHashIndex,
    amountCheckInputIndex,
    amountCheckTxProof,
    new Bytes(amountCheckScriptBuf.toString('hex')),
    new PubKey(pubKeyHex),
    new Sig(sigHex),
    new Bytes(receiverAddress.toString('hex')),
    nftOutputSatoshis,
    new Bytes(opReturnScript.toString('hex')),
    new Ripemd160(changeAddress.toString('hex')),
    changeSatoshis,
    operation
  )
}

export function buildNftUnlockCheckV3Call(params: {
  tx: mvc.Transaction
  inputIndex: number
  checkInst: any
  nftInputIndex: number
  nftTx: mvc.Transaction
  txNftOutputIndex: number
}) {
  const { tx, inputIndex, checkInst, nftInputIndex, nftTx, txNftOutputIndex } = params
  const inputSatoshis = tx.inputs[inputIndex].output.satoshis
  const prevouts = getPrevoutsBuf(tx)
  const preimage = Common.getPreimageAutoOcs(tx, checkInst.lockingScript, inputSatoshis, inputIndex, SIG_HASH_ALL)

  const nftVout = tx.inputs[nftInputIndex].outputIndex
  const nftScriptBuf = nftTx.outputs[nftVout].script.toBuffer()
  const nftProof = Common.getTxOutputProof(nftTx, nftVout)

  let nftOutputAddress = Buffer.alloc(0)
  let nftOutputSatoshis = 0
  if (txNftOutputIndex >= 0) {
    const nftOut = tx.outputs[txNftOutputIndex]
    nftOutputSatoshis = nftOut.satoshis
    nftOutputAddress = NftProto.getNftAddress(nftOut.script.toBuffer())
  }

  const otherParts: Buffer[] = []
  for (let i = 0; i < tx.outputs.length; i++) {
    if (i !== txNftOutputIndex) {
      const rawOut = Common.buildOutput(tx.outputs[i].script.toBuffer(), tx.outputs[i].satoshis)
      otherParts.push(Common.getUInt32Buf(rawOut.length), rawOut)
    }
  }
  const otherOutputArray = Buffer.concat(otherParts)

  return checkInst.unlock(
    new SigHashPreimage(toHex(preimage)),
    new Bytes(prevouts.toString('hex')),
    nftInputIndex,
    new Bytes(nftScriptBuf.toString('hex')),
    nftProof.txHeader,
    nftProof.hashProof,
    nftProof.satoshiBytes,
    tx.outputs.length,
    txNftOutputIndex,
    new Bytes(nftOutputAddress.toString('hex')),
    nftOutputSatoshis,
    new Bytes(otherOutputArray.toString('hex'))
  )
}

export function buildSpaceSellCall(params: {
  tx: mvc.Transaction
  listingInst: any
  nftTx: mvc.Transaction
  buyerAddr: Buffer
  nftOutputSatoshis: number
  paddingOutputs: Buffer
}) {
  const { tx, listingInst, nftTx, buyerAddr, nftOutputSatoshis, paddingOutputs } = params
  // Fail-closed SDK guard against NF-A / R3-01 (unsigned bearer-redeem SPACE buy front-running):
  // On-chain sell() enforces 4..8 inputs; this SDK additionally enforces dust-only inputs[2]
  // (satoshis <= nftOutputSatoshis) AND standard 25-byte P2PKH scripts on ALL inputs[3..].
  if (tx.inputs.length < MIN_SPACE_INPUTS || tx.inputs.length > MAX_SPACE_INPUTS) {
    throw new Error(
      `buildSpaceSellCall: SPACE sell requires ${MIN_SPACE_INPUTS}..${MAX_SPACE_INPUTS} inputs (got ${tx.inputs.length}); 3-input self-funded mode is banned to prevent NF-A front-running`
    )
  }
  const checkInputSats = tx.inputs[2]?.output?.satoshis
  if (typeof checkInputSats !== 'number' || checkInputSats <= 0) {
    throw new Error('buildSpaceSellCall: inputs[2] (NftUnlockContractCheckV3) must have positive satoshis')
  }
  if (checkInputSats > nftOutputSatoshis) {
    throw new Error(
      `buildSpaceSellCall: inputs[2] NftUnlockContractCheckV3 satoshis (${checkInputSats}) exceeds nftOutputSatoshis (${nftOutputSatoshis}); unsigned check UTXOs are front-runnable (Audit NF-A). Fund SPACE price/fees via buyer-signed P2PKH inputs[3..].`
    )
  }
  for (let i = 3; i < tx.inputs.length; i++) {
    const s = tx.inputs[i]?.output?.script
    if (!s || !s.isPublicKeyHashOut() || s.toBuffer().length !== 25) {
      throw new Error(
        `buildSpaceSellCall: inputs[${i}] MUST be a standard 25-byte P2PKH buyer-signed input (Audit NF-A / R3-01); non-P2PKH / unsigned contract inputs are rejected`
      )
    }
  }

  const inputSatoshis = tx.inputs[0].output.satoshis
  const prevouts = getPrevoutsBuf(tx)
  const preimage = getPreimage(tx, listingInst.lockingScript, inputSatoshis, 0, SIG_HASH_ALL)
  const nftVout = tx.inputs[1].outputIndex
  const nftScriptBuf = nftTx.outputs[nftVout].script.toBuffer()
  const nftProof = Common.getTxOutputProof(nftTx, nftVout)

  return listingInst.sell(
    new SigHashPreimage(toHex(preimage)),
    new Bytes(prevouts.toString('hex')),
    new Bytes(nftScriptBuf.toString('hex')),
    nftProof.txHeader,
    nftProof.hashProof,
    nftProof.satoshiBytes,
    new Ripemd160(buyerAddr.toString('hex')),
    nftOutputSatoshis,
    new Bytes(paddingOutputs.toString('hex'))
  )
}

export interface ListingCancelCallParams {
  tx: mvc.Transaction
  listingInst: any
  nftTx: mvc.Transaction
  nftOutputSatoshis: number
  restOutputs: Buffer
  sellerPrivKey: mvc.PrivateKey
}

function buildListingCancelCall(params: ListingCancelCallParams, callerName: string) {
  const { tx, listingInst, nftTx, nftOutputSatoshis, restOutputs, sellerPrivKey } = params
  if (tx.inputs.length < 2) {
    throw new Error(`${callerName}: cancel() requires >= 2 inputs ([0]=listing, [1]=locked NFT)`)
  }
  const inputSatoshis = tx.inputs[0].output.satoshis
  const prevouts = getPrevoutsBuf(tx)
  const preimage = getPreimage(tx, listingInst.lockingScript, inputSatoshis, 0, SIG_HASH_ALL)
  const nftVout = tx.inputs[1].outputIndex
  const nftScriptBuf = nftTx.outputs[nftVout].script.toBuffer()
  const nftProof = Common.getTxOutputProof(nftTx, nftVout)
  const sig = signTx(tx, sellerPrivKey, listingInst.lockingScript, inputSatoshis, 0, SIG_HASH_ALL)

  return listingInst.cancel(
    new SigHashPreimage(toHex(preimage)),
    new Bytes(prevouts.toString('hex')),
    new Bytes(nftScriptBuf.toString('hex')),
    nftProof.txHeader,
    nftProof.hashProof,
    nftProof.satoshiBytes,
    nftOutputSatoshis,
    new Bytes(restOutputs.toString('hex')),
    new PubKey(toHex(sellerPrivKey.publicKey)),
    new Sig(toHex(sig))
  )
}

export function buildSpaceCancelCall(params: ListingCancelCallParams) {
  return buildListingCancelCall(params, 'buildSpaceCancelCall')
}

export function buildFtCancelCall(params: ListingCancelCallParams) {
  return buildListingCancelCall(params, 'buildFtCancelCall')
}

export function buildReclaimOrphanCall(params: {
  tx: mvc.Transaction
  inputIndex: number
  listingInst: any
  sellerPrivKey: mvc.PrivateKey
}) {
  const { tx, inputIndex, listingInst, sellerPrivKey } = params
  const inputSatoshis = tx.inputs[inputIndex].output.satoshis
  const preimage = getPreimage(tx, listingInst.lockingScript, inputSatoshis, inputIndex, SIG_HASH_ALL)
  const sig = signTx(tx, sellerPrivKey, listingInst.lockingScript, inputSatoshis, inputIndex, SIG_HASH_ALL)

  return listingInst.reclaimOrphan(
    new SigHashPreimage(toHex(preimage)),
    new PubKey(toHex(sellerPrivKey.publicKey)),
    new Sig(toHex(sig))
  )
}

export function buildFtSellCall(params: {
  tx: mvc.Transaction
  listingInst: any
  nftTx: mvc.Transaction
  escrowTx: mvc.Transaction
  tokenTx: mvc.Transaction
  checkTx: mvc.Transaction
  unlockCheckHashIndex: 0 | 1
  buyerAddr: Buffer
  nftOutputSatoshis: number
  tokenOutputSatoshis: number
  buyerChangeFtAmount?: bigint
  paddingOutputs: Buffer
}) {
  const {
    tx,
    listingInst,
    nftTx,
    escrowTx,
    tokenTx,
    checkTx,
    unlockCheckHashIndex,
    buyerAddr,
    nftOutputSatoshis,
    tokenOutputSatoshis,
    paddingOutputs,
  } = params
  const buyerChangeFtAmount = params.buyerChangeFtAmount ?? BigInt(0)
  const inputSatoshis = tx.inputs[0].output.satoshis
  const prevouts = getPrevoutsBuf(tx)
  const preimage = getPreimage(tx, listingInst.lockingScript, inputSatoshis, 0, SIG_HASH_ALL)

  const nftVout = tx.inputs[1].outputIndex
  const nftScriptBuf = nftTx.outputs[nftVout].script.toBuffer()
  const nftProof = Common.getTxOutputProof(nftTx, nftVout)

  const escrowVout = tx.inputs[3].outputIndex
  const escrowScriptBuf = escrowTx.outputs[escrowVout].script.toBuffer()
  const escrowProof = Common.getTxOutputProof(escrowTx, escrowVout)

  const tokenVout = tx.inputs[4].outputIndex
  const tokenScriptBuf = tokenTx.outputs[tokenVout].script.toBuffer()
  const tokenProof = Common.getTxOutputProof(tokenTx, tokenVout)

  const checkVout = tx.inputs[5].outputIndex
  const checkScriptBuf = checkTx.outputs[checkVout].script.toBuffer()
  const checkProof = Common.getTxOutputProof(checkTx, checkVout)

  return listingInst.sell(
    new SigHashPreimage(toHex(preimage)),
    new Bytes(prevouts.toString('hex')),
    new Bytes(nftScriptBuf.toString('hex')),
    nftProof.txHeader,
    nftProof.hashProof,
    nftProof.satoshiBytes,
    new Bytes(escrowScriptBuf.toString('hex')),
    escrowProof.txHeader,
    escrowProof.hashProof,
    escrowProof.satoshiBytes,
    new Bytes(tokenScriptBuf.toString('hex')),
    tokenProof.txHeader,
    tokenProof.hashProof,
    tokenProof.satoshiBytes,
    unlockCheckHashIndex,
    new Bytes(checkScriptBuf.toString('hex')),
    checkProof.txHeader,
    checkProof.hashProof,
    checkProof.satoshiBytes,
    new Ripemd160(buyerAddr.toString('hex')),
    nftOutputSatoshis,
    tokenOutputSatoshis,
    buyerChangeFtAmount,
    new Bytes(paddingOutputs.toString('hex'))
  )
}

export function buildTokenBuySettleCall(params: {
  tx: mvc.Transaction
  buyInst: any
  nftTx: mvc.Transaction
  tokenTx: mvc.Transaction
  checkTx: mvc.Transaction
  unlockCheckHashIndex: 0 | 1
  nftOutputSatoshis: number
  restOutputs: Buffer
}) {
  const { tx, buyInst, nftTx, tokenTx, checkTx, unlockCheckHashIndex, nftOutputSatoshis, restOutputs } = params
  const inputSatoshis = tx.inputs[3].output.satoshis
  const prevouts = getPrevoutsBuf(tx)
  const preimage = getPreimage(tx, buyInst.lockingScript, inputSatoshis, 3, SIG_HASH_ALL)

  const nftVout = tx.inputs[1].outputIndex
  const nftScriptBuf = nftTx.outputs[nftVout].script.toBuffer()
  const nftProof = Common.getTxOutputProof(nftTx, nftVout)

  const tokenVout = tx.inputs[4].outputIndex
  const tokenScriptBuf = tokenTx.outputs[tokenVout].script.toBuffer()
  const tokenProof = Common.getTxOutputProof(tokenTx, tokenVout)

  const checkVout = tx.inputs[5].outputIndex
  const checkScriptBuf = checkTx.outputs[checkVout].script.toBuffer()
  const checkProof = Common.getTxOutputProof(checkTx, checkVout)

  return buyInst.settle(
    new SigHashPreimage(toHex(preimage)),
    new Bytes(prevouts.toString('hex')),
    new Bytes(nftScriptBuf.toString('hex')),
    nftProof.txHeader,
    nftProof.hashProof,
    nftProof.satoshiBytes,
    new Bytes(tokenScriptBuf.toString('hex')),
    tokenProof.txHeader,
    tokenProof.hashProof,
    tokenProof.satoshiBytes,
    unlockCheckHashIndex,
    new Bytes(checkScriptBuf.toString('hex')),
    checkProof.txHeader,
    checkProof.hashProof,
    checkProof.satoshiBytes,
    nftOutputSatoshis,
    new Bytes(restOutputs.toString('hex'))
  )
}

export function buildTokenBuyRefundCall(params: {
  tx: mvc.Transaction
  inputIndex: number
  buyInst: any
  buyerPrivKey: mvc.PrivateKey
}) {
  const { tx, inputIndex, buyInst, buyerPrivKey } = params
  const inputSatoshis = tx.inputs[inputIndex].output.satoshis
  const preimage = getPreimage(tx, buyInst.lockingScript, inputSatoshis, inputIndex, SIG_HASH_ALL)
  const sig = signTx(tx, buyerPrivKey, buyInst.lockingScript, inputSatoshis, inputIndex, SIG_HASH_ALL)

  return buyInst.refund(
    new SigHashPreimage(toHex(preimage)),
    new PubKey(toHex(buyerPrivKey.publicKey)),
    new Sig(toHex(sig))
  )
}
