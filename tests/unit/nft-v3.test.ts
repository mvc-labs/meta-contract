import { expect } from 'chai'
import {
  NftManager,
  NftContractUtil,
  FtManager,
  FtContractUtil,
  FROZEN_NFT_V3_CODEHASHES,
  determineNftCodehashVersion,
  NftMarketV2Sdk,
  NftSellSpaceV2Proto,
  NftSellFtV2Proto,
  TokenBuyNftV2Proto,
  MarketV2Common,
  mvc,
  BN,
  API_NET,
} from '../../src'
import { NftGenesisFactory } from '../../src/mcp01/contract-factory/nftGenesis'
import { NftFactory } from '../../src/mcp01/contract-factory/nft'
import * as nftProto from '../../src/mcp01/contract-proto/nft.proto'
import { TokenFactory } from '../../src/mcp02/contract-factory/token'
import {
  TOKEN_UNLOCK_TYPE,
  TokenUnlockContractCheckFactory,
} from '../../src/mcp02/contract-factory/tokenUnlockContractCheck'
import * as ftProto from '../../src/mcp02/contract-proto/token.proto'
import {
  Bytes,
  Int,
  PubKey,
  Ripemd160,
  Sig,
  SigHashPreimage,
  buildTypeClasses,
  signTx,
  toHex,
} from '../../src/scryptlib'
import * as TokenUtil from '../../src/common/tokenUtil'
import { Prevouts } from '../../src/common/Prevouts'
import { PROTO_TYPE, getProtoType, hasProtoFlag } from '../../src/common/protoheader'

const txUtilDesc = require('../../src/mcp01/contract-desc/txUtil_desc.json')
const { TxInputProof, TxOutputProof } = buildTypeClasses(txUtilDesc)

const VERIFY_FLAGS =
  mvc.Script.Interpreter.SCRIPT_VERIFY_STRICTENC |
  mvc.Script.Interpreter.SCRIPT_VERIFY_DERSIG |
  mvc.Script.Interpreter.SCRIPT_VERIFY_LOW_S |
  mvc.Script.Interpreter.SCRIPT_VERIFY_MINIMALDATA |
  mvc.Script.Interpreter.SCRIPT_VERIFY_NULLFAIL |
  mvc.Script.Interpreter.SCRIPT_ENABLE_SIGHASH_FORKID |
  mvc.Script.Interpreter.SCRIPT_ENABLE_MAGNETIC_OPCODES |
  mvc.Script.Interpreter.SCRIPT_ENABLE_MONOLITH_OPCODES

function verifyAllInputs(tx: mvc.Transaction, txMap: Map<string, mvc.Transaction>) {
  expect(tx.version, `tx ${tx.id} must be MVC v10`).to.equal(10)
  for (let i = 0; i < tx.inputs.length; i++) {
    const input = tx.inputs[i]
    const prevTxId = input.prevTxId.toString('hex')
    const prevTx = txMap.get(prevTxId)
    expect(prevTx, `missing prevTx ${prevTxId} for input ${i}`).to.not.equal(undefined)
    const prevOut = prevTx!.outputs[input.outputIndex]
    expect(prevOut, `missing prevOut ${prevTxId}:${input.outputIndex}`).to.not.equal(undefined)

    const interpreter = new mvc.Script.Interpreter()
    const ok = interpreter.verify(
      input.script,
      prevOut.script,
      tx,
      i,
      VERIFY_FLAGS,
      new mvc.crypto.BN(prevOut.satoshis)
    )
    expect(ok, `Input ${i} of tx ${tx.id} failed MVC VM: ${interpreter.errstr}`).to.equal(true)
  }
}

class InMemoryApi {
  txMap = new Map<string, mvc.Transaction>()
  spentSet = new Set<string>()
  network: API_NET

  constructor(network: API_NET = API_NET.MAIN) {
    this.network = network
  }

  addTx(tx: mvc.Transaction) {
    this.txMap.set(tx.id, tx)
    for (const inp of tx.inputs) {
      const key = `${inp.prevTxId.toString('hex')}:${inp.outputIndex}`
      this.spentSet.add(key)
    }
  }

  async broadcast(txHex: string) {
    const tx = new mvc.Transaction(txHex)
    this.addTx(tx)
    return tx.id
  }

  async getRawTxData(txid: string): Promise<string> {
    const tx = this.txMap.get(txid)
    if (!tx) throw new Error(`InMemoryApi: tx not found ${txid}`)
    return tx.serialize(true)
  }

  async getUnspents(address: string) {
    const out: any[] = []
    for (const [txId, tx] of this.txMap.entries()) {
      tx.outputs.forEach((o, outputIndex) => {
        if (this.spentSet.has(`${txId}:${outputIndex}`)) return
        if (o.script.isPublicKeyHashOut()) {
          const addr = o.script.toAddress(this.network).toString()
          if (addr === address) {
            out.push({ txId, outputIndex, satoshis: o.satoshis, address })
          }
        }
      })
    }
    return out
  }

  async getNonFungibleTokenUnspents(
    codehash: string,
    genesis: string,
    address: string,
    size: number = 50
  ) {
    const out: any[] = []
    for (const [txId, tx] of this.txMap.entries()) {
      tx.outputs.forEach((o, outputIndex) => {
        if (this.spentSet.has(`${txId}:${outputIndex}`)) return
        const buf = o.script.toBuffer()
        const parsed = NftManager.parseTokenScript(buf, this.network)
        if (!parsed) return
        if (
          parsed.codehash === codehash &&
          parsed.genesis === genesis &&
          parsed.nftAddress === address
        ) {
          out.push({
            txId,
            outputIndex,
            tokenAddress: parsed.nftAddress,
            tokenIndex: parsed.tokenIndex.toString(10),
          })
        }
      })
    }
    return out.slice(0, size)
  }

  async getNonFungibleTokenUnspentDetail(
    codehash: string,
    genesis: string,
    tokenIndex: string
  ) {
    for (const [txId, tx] of this.txMap.entries()) {
      for (let outputIndex = 0; outputIndex < tx.outputs.length; outputIndex++) {
        if (this.spentSet.has(`${txId}:${outputIndex}`)) continue
        const buf = tx.outputs[outputIndex].script.toBuffer()
        const parsed = NftManager.parseTokenScript(buf, this.network)
        if (!parsed) continue
        if (
          parsed.codehash === codehash &&
          parsed.genesis === genesis &&
          parsed.tokenIndex.toString(10) === tokenIndex
        ) {
          return {
            txId,
            outputIndex,
            tokenAddress: parsed.nftAddress,
            tokenIndex: parsed.tokenIndex.toString(10),
          }
        }
      }
    }
    throw new Error(`NFT unspent not found: ${codehash}/${genesis}/${tokenIndex}`)
  }

  async getFungibleTokenUnspents(
    codehash: string,
    genesis: string,
    address: string,
    size: number = 20
  ) {
    const out: any[] = []
    for (const [txId, tx] of this.txMap.entries()) {
      tx.outputs.forEach((o, outputIndex) => {
        if (this.spentSet.has(`${txId}:${outputIndex}`)) return
        const buf = o.script.toBuffer()
        if (!hasProtoFlag(buf) || getProtoType(buf) !== PROTO_TYPE.FT) return
        const parsed = FtManager.parseTokenScript(buf, this.network)
        if (!parsed) return
        if (
          parsed.codehash === codehash &&
          parsed.genesis === genesis &&
          parsed.tokenAddress === address
        ) {
          out.push({
            txId,
            outputIndex,
            tokenAddress: parsed.tokenAddress,
            tokenAmount: parsed.tokenAmount.toString(10),
          })
        }
      })
    }
    return out.slice(0, size)
  }
}

function makeFundingTx(address: mvc.Address, satoshis: number, nonce: number): mvc.Transaction {
  const tx = new mvc.Transaction()
  tx.version = 10
  const dummyPrevId = Buffer.alloc(32, 0)
  dummyPrevId.writeUInt32LE(nonce, 0)
  tx.addInput(
    new mvc.Transaction.Input({
      prevTxId: dummyPrevId.toString('hex'),
      outputIndex: 0,
      script: mvc.Script.empty(),
    }),
    mvc.Script.buildPublicKeyHashOut(address),
    satoshis + 1000
  )
  tx.addOutput(
    new mvc.Transaction.Output({
      script: mvc.Script.buildPublicKeyHashOut(address),
      satoshis,
    })
  )
  return tx
}

describe('MCP01 NFT v3 & SIGHASH_ALL Market V2 SDK (Real MVC VM)', () => {
  const network = API_NET.MAIN
  const issuerKey = mvc.PrivateKey.fromRandom(network)
  const issuerWif = issuerKey.toWIF()
  const issuerAddr = issuerKey.toAddress(network)

  const aliceKey = mvc.PrivateKey.fromRandom(network)
  const aliceWif = aliceKey.toWIF()
  const aliceAddr = aliceKey.toAddress(network)

  const bobKey = mvc.PrivateKey.fromRandom(network)
  const bobWif = bobKey.toWIF()
  const bobAddr = bobKey.toAddress(network)

  const feeKey = mvc.PrivateKey.fromRandom(network)
  const feeAddr = feeKey.toAddress(network)

  it('exposes exact 10/10 frozen NFT v3 + Market V2 codeHashes and version detection', () => {
    expect(NftContractUtil.tokenCodeHashV3).to.equal('6d21e1b3cfe22730b567489c003e96e22a23388b')
    expect(NftContractUtil.tokenGenesisCodeHashV3).to.equal('de32804f155213ef40a9fe82fedda43635b105a0')
    expect(NftContractUtil.unlockContractCodeHashArrayV3.map((b) => b.value)).to.deep.equal([
      '21458f53e29e356705a7764862ac0d9fa3785afb',
      'fab3cea9d7e8c4c5e41c2c34bb231b15cff3953a',
      '31a8efd22e27668b8d4a3a37e82413df270b9aa5',
      '3802ff86914f75d03d8ab6377ce4434f78c83d7e',
      'ae5f81064365d166a4c273006d42a8a35861118d',
    ])
    expect(NftContractUtil.nftSellForSpaceV2CodeHash).to.equal('3208a2f51e2fd3e80146707689c8aeafd3889d70')
    expect(NftContractUtil.nftSellForTokenV2CodeHash).to.equal('41c2c9c11033c50ddf800d6e1ba68d6fa180f7dc')
    expect(NftContractUtil.tokenBuyForNftV2CodeHash).to.equal('55617d3e45699b9d5c986e5ef870133fb9f06c6a')

    expect(FROZEN_NFT_V3_CODEHASHES.tokenCodeHash).to.equal(NftContractUtil.tokenCodeHashV3)
    expect(NftMarketV2Sdk.NFT_V3_CODE_HASH).to.equal(NftContractUtil.tokenCodeHashV3)
    expect(NftMarketV2Sdk.NFT_GENESIS_V3_CODE_HASH).to.equal(NftContractUtil.tokenGenesisCodeHashV3)
    expect(NftMarketV2Sdk.NFT_SELL_SPACE_V2_CODE_HASH).to.equal(NftContractUtil.nftSellForSpaceV2CodeHash)
    expect(NftMarketV2Sdk.NFT_SELL_FT_V2_CODE_HASH).to.equal(NftContractUtil.nftSellForTokenV2CodeHash)
    expect(NftMarketV2Sdk.TOKEN_BUY_NFT_V2_CODE_HASH).to.equal(NftContractUtil.tokenBuyForNftV2CodeHash)

    expect(determineNftCodehashVersion(NftContractUtil.tokenCodeHashV3)).to.equal(3)
    expect(determineNftCodehashVersion(NftContractUtil.tokenGenesisCodeHashV3)).to.equal(3)
    expect(determineNftCodehashVersion(NftContractUtil.tokenCodeHash)).to.equal(2)
    expect(determineNftCodehashVersion(NftContractUtil.tokenGenesisCodeHash)).to.equal(2)
    expect(determineNftCodehashVersion('e205939ad9956673ce7da9fbd40514b30f66dc35')).to.equal(1)

    expect(NftGenesisFactory.getLockingScriptSize(3)).to.be.greaterThan(9000)
    expect(NftFactory.getLockingScriptSize(3)).to.be.greaterThan(4300)
  })

  it('runs full NftManager v3 lifecycle: genesis -> mint #0 -> mint #1 -> batchMint #2..4 -> final mint #5 -> transfers (genesis parent, batch parent, nft parent, opReturn)', async () => {
    const api = new InMemoryApi(network)
    api.addTx(makeFundingTx(issuerAddr, 20_000_000, 101))
    api.addTx(makeFundingTx(aliceAddr, 10_000_000, 102))

    const issuerMgr = new NftManager({ purse: issuerWif, network, apiTarget: 0 as any, feeb: 1 })
    ;(issuerMgr as any)._api = api
    const aliceMgr = new NftManager({ purse: aliceWif, network, apiTarget: 0 as any, feeb: 1 })
    ;(aliceMgr as any)._api = api

    // 1. Genesis (defaults to v3)
    const genRes = await issuerMgr.genesis({ totalSupply: '6' })
    expect(genRes.codehash).to.equal(NftContractUtil.tokenCodeHashV3)
    verifyAllInputs(genRes.tx, api.txMap)

    const metaTxId = '11'.repeat(32)

    // 2. Mint #0 (isFirstGenesis, prevBatchCount = 0)
    const mint0 = await issuerMgr.mint({
      sensibleId: genRes.sensibleId,
      metaTxId,
      metaOutputIndex: 0,
      receiverAddress: aliceAddr,
    })
    expect(mint0.tokenIndex).to.equal('0')
    verifyAllInputs(mint0.tx, api.txMap)

    // 3. Mint #1 (2nd hop: prevOutpoint == sensibleID, prevBatchCount = 1)
    const mint1 = await issuerMgr.mint({
      sensibleId: genRes.sensibleId,
      metaTxId,
      metaOutputIndex: 1,
      receiverAddress: aliceAddr,
    })
    expect(mint1.tokenIndex).to.equal('1')
    verifyAllInputs(mint1.tx, api.txMap)

    // 4. BatchMint #2, #3, #4 (unlockBatch, batchCount = 3, prevBatchCount = 1)
    const batch = await issuerMgr.batchMint({
      sensibleId: genRes.sensibleId,
      items: [
        { metaTxId, metaOutputIndex: 2, receiverAddress: aliceAddr },
        { metaTxId, metaOutputIndex: 3, receiverAddress: aliceAddr },
        { metaTxId, metaOutputIndex: 4, receiverAddress: bobAddr },
      ],
      opreturnData: ['metaid', 'batch-v3'],
    })
    expect(batch.startTokenIndex).to.equal('2')
    expect(batch.tokenIndexes).to.deep.equal(['2', '3', '4'])
    verifyAllInputs(batch.tx, api.txMap)

    // 5. Final Mint #5 (prevBatchCount = 3 auto-derived from batchMint, no continuation genesis output)
    const mint5 = await issuerMgr.mint({
      sensibleId: genRes.sensibleId,
      metaTxId,
      metaOutputIndex: 5,
      receiverAddress: aliceAddr,
    })
    expect(mint5.tokenIndex).to.equal('5')
    verifyAllInputs(mint5.tx, api.txMap)

    // 6. Transfer item #0 directly from gen0 (initial NftGenesisV3 parent -> prevNftAddress=b'', genesisScript=gen0)
    const xfer0a = await aliceMgr.transfer({
      genesis: genRes.genesis,
      codehash: genRes.codehash,
      tokenIndex: '0',
      senderWif: aliceWif,
      receiverAddress: bobAddr,
      opreturnData: ['metaid', 'xfer0a'],
    })
    verifyAllInputs(xfer0a.tx, api.txMap)

    // 7. Transfer item #0 AGAIN (NftV3 parent -> genesisScript=b'', prevNftAddress=20B) using bobWif via issuer purse
    const xfer0b = await issuerMgr.transfer({
      genesis: genRes.genesis,
      codehash: genRes.codehash,
      tokenIndex: '0',
      senderWif: bobWif,
      receiverAddress: aliceAddr,
    })
    verifyAllInputs(xfer0b.tx, api.txMap)

    // 8. Transfer item #3 directly from batchMint continuation NftGenesisV3 parent
    const xfer3 = await aliceMgr.transfer({
      genesis: genRes.genesis,
      codehash: genRes.codehash,
      tokenIndex: '3',
      senderWif: aliceWif,
      receiverAddress: bobAddr,
    })
    verifyAllInputs(xfer3.tx, api.txMap)
  })

  it('blocks legacy NFT v1/v2 genesis, mint, issue, and legacy NftSell on v3; preserves legacy v2 transfer compatibility', async () => {
    const api = new InMemoryApi(network)
    api.addTx(makeFundingTx(issuerAddr, 20_000_000, 201))
    api.addTx(makeFundingTx(aliceAddr, 10_000_000, 202))

    const issuerMgr = new NftManager({ purse: issuerWif, network, apiTarget: 0 as any, feeb: 1 })
    ;(issuerMgr as any)._api = api
    const aliceMgr = new NftManager({ purse: aliceWif, network, apiTarget: 0 as any, feeb: 1 })
    ;(aliceMgr as any)._api = api

    // 1. Reject legacy genesis(version: 2 / 1)
    let errV2Gen: Error | null = null
    try {
      await issuerMgr.genesis({ version: 2, totalSupply: '10' })
    } catch (e: any) {
      errV2Gen = e
    }
    expect(errV2Gen).to.not.equal(null)
    expect(errV2Gen!.message).to.include('Legacy MCP01 NFT v1/v2 genesis is retired')

    let errV1Gen: Error | null = null
    try {
      await issuerMgr.genesis({ version: 1, totalSupply: '10' })
    } catch (e: any) {
      errV1Gen = e
    }
    expect(errV1Gen).to.not.equal(null)
    expect(errV1Gen!.message).to.include('Legacy MCP01 NFT v1/v2 genesis is retired')

    // 2. Reject legacy mint(version: 2) and issue(codehash: legacy v2)
    let errV2Mint: Error | null = null
    try {
      await issuerMgr.mint({
        version: 2,
        sensibleId: '00'.repeat(36),
        metaTxId: '11'.repeat(32),
        metaOutputIndex: 0,
      })
    } catch (e: any) {
      errV2Mint = e
    }
    expect(errV2Mint).to.not.equal(null)
    expect(errV2Mint!.message).to.include('Legacy MCP01 NFT v1/v2 minting is retired')

    let errV2Issue: Error | null = null
    try {
      await issuerMgr.issue({
        codehash: NftContractUtil.tokenCodeHash,
        sensibleId: '00'.repeat(36),
        metaTxId: '11'.repeat(32),
        metaOutputIndex: 0,
      })
    } catch (e: any) {
      errV2Issue = e
    }
    expect(errV2Issue).to.not.equal(null)
    expect(errV2Issue!.message).to.include('Legacy MCP01 NFT v1/v2 issue is retired')

    // 3. Reject legacy NftSell sell/cancelSell/buy on NFT v3 codehash
    let errV3LegacySell: Error | null = null
    try {
      await issuerMgr.sell({
        genesis: '22'.repeat(20),
        codehash: NftContractUtil.tokenCodeHashV3,
        tokenIndex: '0',
        sellerWif: issuerWif,
        price: 50000,
      })
    } catch (e: any) {
      errV3LegacySell = e
    }
    expect(errV3LegacySell).to.not.equal(null)
    expect(errV3LegacySell!.message).to.include('NftMarketV2Sdk')

    // 4. Construct an on-chain legacy v2 genesis + v2 minted NFT, verify:
    //    (a) NftManager.mint() REJECTS the legacy v2 genesis UTXO
    //    (b) NftManager.transfer() STILL TRANSFERS the legacy v2 NFT cleanly on real MVC VM
    const legacyGen = NftGenesisFactory.createContract(2)
    legacyGen.setFormatedDataPart({
      totalSupply: new BN(5),
      nftAddress: issuerAddr.hashBuffer.toString('hex'),
    })
    const legacyGenTx = new mvc.Transaction()
    legacyGenTx.version = 10
    const fundUtxo = (await api.getUnspents(issuerAddr.toString()))[0]
    MarketV2Common.addTxInput(
      legacyGenTx,
      fundUtxo.txId,
      fundUtxo.outputIndex,
      mvc.Script.buildPublicKeyHashOut(issuerAddr),
      fundUtxo.satoshis,
      true
    )
    MarketV2Common.addTxOutput(legacyGenTx, legacyGen.lockingScript, 5000)
    MarketV2Common.addTxOutput(
      legacyGenTx,
      mvc.Script.buildPublicKeyHashOut(issuerAddr),
      fundUtxo.satoshis - 5000 - 15000
    )
    MarketV2Common.signP2PKHInput(legacyGenTx, issuerKey, 0)
    verifyAllInputs(legacyGenTx, api.txMap)
    api.addTx(legacyGenTx)

    const legacySensibleId = TokenUtil.getOutpointBuf(legacyGenTx.id, 0).toString('hex')

    // (a) mint() MUST reject this legacy v2 genesis UTXO
    let errLegacyGenMint: Error | null = null
    try {
      await issuerMgr.mint({
        sensibleId: legacySensibleId,
        metaTxId: '33'.repeat(32),
        metaOutputIndex: 0,
      })
    } catch (e: any) {
      errLegacyGenMint = e
    }
    expect(errLegacyGenMint).to.not.equal(null)
    expect(errLegacyGenMint!.message).to.include('Legacy MCP01 NFT genesis UTXO')

    // (b) Mint a legacy v2 NFT via factory so we can test legacy v2 transfer() compatibility
    const genTmp = legacyGen.clone()
    genTmp.setFormatedDataPart({
      sensibleID: { txid: legacyGenTx.id, index: 0 },
      tokenIndex: BN.Zero,
    })
    const legacyGenesisHash = genTmp.getScriptHash()
    const nextLegacyGen = legacyGen.clone()
    nextLegacyGen.setFormatedDataPart({
      sensibleID: { txid: legacyGenTx.id, index: 0 },
      tokenIndex: BN.One,
    })
    const legacyNft = NftFactory.createContract(NftContractUtil.unlockContractCodeHashArray, 2)
    legacyNft.setFormatedDataPart({
      metaidOutpoint: { txid: '33'.repeat(32), index: 0 },
      nftAddress: aliceAddr.hashBuffer.toString('hex'),
      totalSupply: new BN(5),
      tokenIndex: BN.Zero,
      genesisHash: legacyGenesisHash,
      sensibleID: { txid: legacyGenTx.id, index: 0 },
    })

    const legacyMintTx = new mvc.Transaction()
    legacyMintTx.version = 10
    MarketV2Common.addTxInput(legacyMintTx, legacyGenTx.id, 0, legacyGen.lockingScript, 5000, false)
    MarketV2Common.addTxInput(
      legacyMintTx,
      legacyGenTx.id,
      1,
      mvc.Script.buildPublicKeyHashOut(issuerAddr),
      legacyGenTx.outputs[1].satoshis,
      true
    )
    MarketV2Common.addTxOutput(legacyMintTx, nextLegacyGen.lockingScript, 5000)
    MarketV2Common.addTxOutput(legacyMintTx, legacyNft.lockingScript, 5000)
    const changeSats = legacyGenTx.outputs[1].satoshis - 5000 - 30000
    MarketV2Common.addTxOutput(legacyMintTx, mvc.Script.buildPublicKeyHashOut(issuerAddr), changeSats)

    const genPreimage = MarketV2Common.getPreimageAutoOcs(legacyMintTx, legacyGen.lockingScript, 5000, 0)
    const genSig = signTx(
      legacyMintTx,
      issuerKey,
      legacyGen.lockingScript,
      5000,
      0,
      MarketV2Common.SIG_HASH_ALL
    )
    const [genInProofObj, genTxHeader] = TokenUtil.getTxInputProof(legacyGenTx, 0)
    const fundOutProof = TokenUtil.getTxOutputProof(api.txMap.get(fundUtxo.txId)!, fundUtxo.outputIndex)
    const legacyGenUnlock = legacyGen.unlock({
      txPreimage: new SigHashPreimage(toHex(genPreimage)),
      pubKey: new PubKey(toHex(issuerKey.toPublicKey())),
      sig: new Sig(toHex(genSig)),
      genesisTxHeader: genTxHeader as Bytes,
      prevInputIndex: 0,
      genesisTxInputProof: new TxInputProof(genInProofObj),
      prevGenesisTxHeader: fundOutProof.txHeader,
      prevTxOutputHashProof: fundOutProof.hashProof,
      prevTxOutputSatoshiBytes: fundOutProof.satoshiBytes,
      nftScript: new Bytes(legacyNft.lockingScript.toHex()),
      genesisSatoshis: 5000,
      nftSatoshis: 5000,
      changeAddress: new Ripemd160(issuerAddr.hashBuffer.toString('hex')),
      changeSatoshis: changeSats,
      opReturnScript: new Bytes(''),
    })
    legacyMintTx.inputs[0].setScript(legacyGenUnlock.toScript() as mvc.Script)
    MarketV2Common.signP2PKHInput(legacyMintTx, issuerKey, 1)
    verifyAllInputs(legacyMintTx, api.txMap)
    api.addTx(legacyMintTx)

    const legacyNftParsed = NftManager.parseTokenScript(legacyNft.lockingScript.toBuffer(), network)
    expect(legacyNftParsed.codehash).to.equal(NftContractUtil.tokenCodeHash)

    // Transfer legacy v2 NFT via NftManager.transfer()!
    const legacyXfer = await aliceMgr.transfer({
      genesis: legacyNftParsed.genesis,
      codehash: legacyNftParsed.codehash,
      tokenIndex: '0',
      senderWif: aliceWif,
      receiverAddress: bobAddr,
    })
    verifyAllInputs(legacyXfer.tx, api.txMap)
  })

  it('executes bundled Market V2 SDK (Space sell/cancel + FT v3 7-in atomic settle/refund) and transfers post-Market NFT via NftManager (Real MVC VM)', async () => {
    const api = new InMemoryApi(network)
    api.addTx(makeFundingTx(issuerAddr, 30_000_000, 301))
    api.addTx(makeFundingTx(aliceAddr, 20_000_000, 302))
    api.addTx(makeFundingTx(bobAddr, 20_000_000, 303))

    const issuerNftMgr = new NftManager({ purse: issuerWif, network, apiTarget: 0 as any, feeb: 1 })
    ;(issuerNftMgr as any)._api = api
    const bobNftMgr = new NftManager({ purse: bobWif, network, apiTarget: 0 as any, feeb: 1 })
    ;(bobNftMgr as any)._api = api

    // 1. Mint 3 NFT v3 items to Alice (seller)
    const genRes = await issuerNftMgr.genesis({ totalSupply: '10' })
    verifyAllInputs(genRes.tx, api.txMap)
    const metaTxId = '44'.repeat(32)
    const batch = await issuerNftMgr.batchMint({
      sensibleId: genRes.sensibleId,
      items: [
        { metaTxId, metaOutputIndex: 0, receiverAddress: aliceAddr },
        { metaTxId, metaOutputIndex: 1, receiverAddress: aliceAddr },
        { metaTxId, metaOutputIndex: 2, receiverAddress: aliceAddr },
      ],
    })
    verifyAllInputs(batch.tx, api.txMap)

    const nftCodeHashBuf = Buffer.from(NftContractUtil.tokenCodeHashV3, 'hex')
    const nftScript0 = batch.tx.outputs[1].script.toBuffer() // tokenIndex 0
    const nftScript1 = batch.tx.outputs[2].script.toBuffer() // tokenIndex 1
    const nftScript2 = batch.tx.outputs[3].script.toBuffer() // tokenIndex 2
    const nftGenesisHash = nftProto.getGenesisHash(nftScript0)

    // Helper: reconstruct NftV3 scrypt instance from an existing NFT v3 locking script
    const createNftV3InstFromScript = (nftScriptBuf: Buffer) => {
      const d = nftProto.parseDataPart(nftScriptBuf)
      const inst = NftMarketV2Sdk.createNftV3Instance({
        metaOutpoint: Buffer.concat([
          Buffer.from(d.metaidOutpoint.txid, 'hex').reverse(),
          MarketV2Common.getUInt32Buf(d.metaidOutpoint.index),
        ]),
        address: Buffer.from(d.nftAddress, 'hex'),
        totalSupply: BigInt(d.totalSupply.toString(10)),
        tokenIndex: BigInt(d.tokenIndex.toString(10)),
        genesisHash: Buffer.from(d.genesisHash, 'hex'),
        sensibleID: Buffer.concat([
          Buffer.from(d.sensibleID.txid, 'hex').reverse(),
          MarketV2Common.getUInt32Buf(d.sensibleID.index),
        ]),
      })
      expect(inst.lockingScript.toBuffer().equals(nftScriptBuf)).to.equal(true)
      return inst
    }

    // Helper: lock an NFT v3 from Alice (parent = batch.tx) to contractHash
    const lockNftToContract = (
      itemOutIndex: number,
      nftScriptBuf: Buffer,
      contractHashBuf: Buffer,
      aliceFeeTx: mvc.Transaction,
      aliceFeeVout: number
    ) => {
      const tx = new mvc.Transaction()
      tx.version = 10
      const lockedNftScript = Buffer.from(
        nftProto.updateScript(nftScriptBuf, {
          ...nftProto.parseDataPart(nftScriptBuf),
          nftAddress: contractHashBuf.toString('hex'),
        })
      )
      MarketV2Common.addTxInput(tx, batch.tx.id, itemOutIndex, nftScriptBuf, batch.tx.outputs[itemOutIndex].satoshis, false)
      MarketV2Common.addTxInput(
        tx,
        aliceFeeTx.id,
        aliceFeeVout,
        mvc.Script.buildPublicKeyHashOut(aliceAddr),
        aliceFeeTx.outputs[aliceFeeVout].satoshis,
        true
      )
      const nftOutSats = batch.tx.outputs[itemOutIndex].satoshis
      const changeSats = aliceFeeTx.outputs[aliceFeeVout].satoshis - 40000
      MarketV2Common.addTxOutput(tx, lockedNftScript, nftOutSats)
      MarketV2Common.addTxOutput(tx, mvc.Script.buildPublicKeyHashOut(aliceAddr), changeSats)

      const nftUnlock = NftMarketV2Sdk.buildNftV3UnlockCall({
        tx,
        inputIndex: 0,
        nftInst: createNftV3InstFromScript(nftScriptBuf),
        nftTx: batch.tx,
        prevNftInputIndex: 0,
        prevNftTx: genRes.tx,
        operation: 1,
        senderPrivKey: aliceKey,
        receiverAddr: contractHashBuf,
        nftOutputSatoshis: nftOutSats,
        changeAddress: aliceAddr.hashBuffer,
        changeSatoshis: changeSats,
      })
      tx.inputs[0].setScript(nftUnlock.toScript() as mvc.Script)
      MarketV2Common.signP2PKHInput(tx, aliceKey, 1)
      verifyAllInputs(tx, api.txMap)
      api.addTx(tx)
      return { lockTx: tx, lockedNftScript, nftOutSats, changeVout: 1 }
    }

    // ---- Flow A: NftSellForSpaceV2 (Proto 107) — List + 4-input Buy with Fee (6 outputs) ----
    const priceSats = BigInt(100_000)
    const feeSats = BigInt(5_000)
    const spaceListing0 = NftMarketV2Sdk.createNftSellForSpaceV2Instance({
      salt: Buffer.from('0102030405060708', 'hex'),
      feeAmount: feeSats,
      feeAddr: feeAddr.hashBuffer,
      priceSats,
      sellerAddr: aliceAddr.hashBuffer,
      tokenIndex: BigInt(0),
      nftGenesis: Buffer.from(nftGenesisHash, 'hex'),
      nftID: nftProto.getNftID(nftScript0),
      nftCodeHash: nftCodeHashBuf,
    })
    const spaceListing0Buf = spaceListing0.lockingScript.toBuffer()
    const spaceListing0Hash = NftSellSpaceV2Proto.getScriptHash(spaceListing0Buf)
    expect(NftSellSpaceV2Proto.verifyNftSellSpaceV2Script(spaceListing0Buf).priceSats).to.equal(priceSats)

    // Create listing UTXO + lock NFT #0 to spaceListing0Hash
    const aliceStartTx = api.txMap.get((await api.getUnspents(aliceAddr.toString()))[0].txId)!
    const listTx0 = new mvc.Transaction()
    listTx0.version = 10
    MarketV2Common.addTxInput(listTx0, aliceStartTx.id, 0, mvc.Script.buildPublicKeyHashOut(aliceAddr), aliceStartTx.outputs[0].satoshis, true)
    MarketV2Common.addTxOutput(listTx0, spaceListing0Buf, 5000)
    MarketV2Common.addTxOutput(listTx0, mvc.Script.buildPublicKeyHashOut(aliceAddr), aliceStartTx.outputs[0].satoshis - 5000 - 20000)
    MarketV2Common.signP2PKHInput(listTx0, aliceKey, 0)
    verifyAllInputs(listTx0, api.txMap)
    api.addTx(listTx0)

    const lock0 = lockNftToContract(1, nftScript0, spaceListing0Hash, listTx0, 1)

    // Buyer (Bob) preps dust-only NftUnlockContractCheckV3 (OUT_6 for 6 outputs: NFT, 3 padding, seller, fee)
    const bobFundTx = api.txMap.get((await api.getUnspents(bobAddr.toString()))[0].txId)!
    const prep0 = NftMarketV2Sdk.buildSpaceCheckPrepTx({
      nftCodeHash: nftCodeHashBuf,
      nftID: nftProto.getNftID(nftScript0),
      nOutputs: 6,
      nftOutputSatoshis: lock0.nftOutSats,
      fundingUtxos: [
        {
          txId: bobFundTx.id,
          outputIndex: 0,
          satoshis: bobFundTx.outputs[0].satoshis,
          script: mvc.Script.buildPublicKeyHashOut(bobAddr),
        },
      ],
      fundingPrivKey: bobKey,
      changeAddress: bobAddr,
      feeSatoshis: 10000,
    })
    verifyAllInputs(prep0.tx, api.txMap)
    api.addTx(prep0.tx)
    const prep0CheckBuf = prep0.tx.outputs[0].script.toBuffer()
    const prep0CheckSats = prep0.tx.outputs[0].satoshis

    // Build 4-input Space BuyTx (outputs: [0]=NFT, [1..3]=padding (Bob change + 2x 006a), [4]=seller, [5]=fee)
    const buySpaceTx = new mvc.Transaction()
    buySpaceTx.version = 10
    MarketV2Common.addTxInput(buySpaceTx, listTx0.id, 0, spaceListing0Buf, 5000, false)
    MarketV2Common.addTxInput(buySpaceTx, lock0.lockTx.id, 0, lock0.lockedNftScript, lock0.nftOutSats, false)
    MarketV2Common.addTxInput(buySpaceTx, prep0.tx.id, 0, prep0CheckBuf, prep0CheckSats, false)
    MarketV2Common.addTxInput(
      buySpaceTx,
      prep0.tx.id,
      1,
      mvc.Script.buildPublicKeyHashOut(bobAddr),
      prep0.tx.outputs[1].satoshis,
      true
    )

    const buyerNft0Script = Buffer.from(
      nftProto.updateScript(lock0.lockedNftScript, {
        ...nftProto.parseDataPart(lock0.lockedNftScript),
        nftAddress: bobAddr.hashBuffer.toString('hex'),
      })
    )
    const buyChangeSats =
      5000 + lock0.nftOutSats + prep0CheckSats + prep0.tx.outputs[1].satoshis -
      lock0.nftOutSats - Number(priceSats) - Number(feeSats) - 80000
    MarketV2Common.addTxOutput(buySpaceTx, buyerNft0Script, lock0.nftOutSats)
    const buyPaddingOutputs = NftMarketV2Sdk.appendPaddingOutputs(buySpaceTx, 3, {
      address: bobAddr,
      satoshis: buyChangeSats,
    })
    MarketV2Common.addTxOutput(buySpaceTx, mvc.Script.buildPublicKeyHashOut(aliceAddr), Number(priceSats))
    MarketV2Common.addTxOutput(buySpaceTx, mvc.Script.buildPublicKeyHashOut(feeAddr), Number(feeSats))

    const sellCall0 = NftMarketV2Sdk.buildSpaceSellCall({
      tx: buySpaceTx,
      listingInst: spaceListing0,
      nftTx: lock0.lockTx,
      buyerAddr: bobAddr.hashBuffer,
      nftOutputSatoshis: lock0.nftOutSats,
      paddingOutputs: buyPaddingOutputs,
    })
    const nftUnlock0 = NftMarketV2Sdk.buildNftV3UnlockCall({
      tx: buySpaceTx,
      inputIndex: 1,
      nftInst: createNftV3InstFromScript(lock0.lockedNftScript),
      nftTx: lock0.lockTx,
      prevNftInputIndex: 0,
      prevNftTx: batch.tx,
      operation: 2,
      contractInputIndex: 0,
      contractTx: listTx0,
      contractScriptBuf: spaceListing0Buf,
      amountCheckHashIndex: prep0.variantIndex,
      amountCheckInputIndex: 2,
      amountCheckTx: prep0.tx,
      amountCheckScriptBuf: prep0CheckBuf,
    })
    const checkUnlock0 = NftMarketV2Sdk.buildNftUnlockCheckV3Call({
      tx: buySpaceTx,
      inputIndex: 2,
      checkInst: prep0.checkInst,
      nftInputIndex: 1,
      nftTx: lock0.lockTx,
      txNftOutputIndex: 0,
    })

    buySpaceTx.inputs[0].setScript(sellCall0.toScript() as mvc.Script)
    buySpaceTx.inputs[1].setScript(nftUnlock0.toScript() as mvc.Script)
    buySpaceTx.inputs[2].setScript(checkUnlock0.toScript() as mvc.Script)
    MarketV2Common.signP2PKHInput(buySpaceTx, bobKey, 3)
    verifyAllInputs(buySpaceTx, api.txMap)
    api.addTx(buySpaceTx)

    // Cross-component check: Bob transfers the Market-V2-purchased NFT #0 via NftManager.transfer()!
    // Note: in buySpaceTx, input[0] is NftSellForSpaceV2 and input[1] is NftV3 -> pretreatNftUtxo must locate input[1]!
    const bobPostMarketXfer = await bobNftMgr.transfer({
      genesis: genRes.genesis,
      codehash: genRes.codehash,
      tokenIndex: '0',
      senderWif: bobWif,
      receiverAddress: aliceAddr,
    })
    verifyAllInputs(bobPostMarketXfer.tx, api.txMap)

    // ---- Flow B: NftSellForSpaceV2 Cancel (4-input) ----
    const spaceListing1 = NftMarketV2Sdk.createNftSellForSpaceV2Instance({
      salt: Buffer.from('1112131415161718', 'hex'),
      feeAmount: BigInt(0),
      feeAddr: Buffer.alloc(20, 0),
      priceSats: BigInt(50_000),
      sellerAddr: aliceAddr.hashBuffer,
      tokenIndex: BigInt(1),
      nftGenesis: Buffer.from(nftGenesisHash, 'hex'),
      nftID: nftProto.getNftID(nftScript1),
      nftCodeHash: nftCodeHashBuf,
    })
    const spaceListing1Buf = spaceListing1.lockingScript.toBuffer()
    const spaceListing1Hash = NftSellSpaceV2Proto.getScriptHash(spaceListing1Buf)

    const listTx1 = new mvc.Transaction()
    listTx1.version = 10
    MarketV2Common.addTxInput(listTx1, lock0.lockTx.id, lock0.changeVout, mvc.Script.buildPublicKeyHashOut(aliceAddr), lock0.lockTx.outputs[lock0.changeVout].satoshis, true)
    MarketV2Common.addTxOutput(listTx1, spaceListing1Buf, 5000)
    MarketV2Common.addTxOutput(listTx1, mvc.Script.buildPublicKeyHashOut(aliceAddr), lock0.lockTx.outputs[lock0.changeVout].satoshis - 5000 - 20000)
    MarketV2Common.signP2PKHInput(listTx1, aliceKey, 0)
    verifyAllInputs(listTx1, api.txMap)
    api.addTx(listTx1)

    const lock1 = lockNftToContract(2, nftScript1, spaceListing1Hash, listTx1, 1)
    const cancelPrep = NftMarketV2Sdk.buildSpaceCheckPrepTx({
      nftCodeHash: nftCodeHashBuf,
      nftID: nftProto.getNftID(nftScript1),
      nOutputs: 2,
      nftOutputSatoshis: lock1.nftOutSats,
      fundingUtxos: [
        {
          txId: lock1.lockTx.id,
          outputIndex: lock1.changeVout,
          satoshis: lock1.lockTx.outputs[lock1.changeVout].satoshis,
          script: mvc.Script.buildPublicKeyHashOut(aliceAddr),
        },
      ],
      fundingPrivKey: aliceKey,
      changeAddress: aliceAddr,
      feeSatoshis: 10000,
    })
    verifyAllInputs(cancelPrep.tx, api.txMap)
    api.addTx(cancelPrep.tx)
    const cancelPrepCheckBuf = cancelPrep.tx.outputs[0].script.toBuffer()
    const cancelPrepCheckSats = cancelPrep.tx.outputs[0].satoshis

    const cancelSpaceTx = new mvc.Transaction()
    cancelSpaceTx.version = 10
    MarketV2Common.addTxInput(cancelSpaceTx, listTx1.id, 0, spaceListing1Buf, 5000, false)
    MarketV2Common.addTxInput(cancelSpaceTx, lock1.lockTx.id, 0, lock1.lockedNftScript, lock1.nftOutSats, false)
    MarketV2Common.addTxInput(cancelSpaceTx, cancelPrep.tx.id, 0, cancelPrepCheckBuf, cancelPrepCheckSats, false)
    MarketV2Common.addTxInput(cancelSpaceTx, cancelPrep.tx.id, 1, mvc.Script.buildPublicKeyHashOut(aliceAddr), cancelPrep.tx.outputs[1].satoshis, true)

    MarketV2Common.addTxOutput(cancelSpaceTx, nftScript1, lock1.nftOutSats)
    MarketV2Common.addTxOutput(
      cancelSpaceTx,
      mvc.Script.buildPublicKeyHashOut(aliceAddr),
      5000 + cancelPrepCheckSats + cancelPrep.tx.outputs[1].satoshis - 60000
    )
    const cancelRestOutputs = NftMarketV2Sdk.serializeOutputs(cancelSpaceTx, 1)

    const cancelCall = NftMarketV2Sdk.buildSpaceCancelCall({
      tx: cancelSpaceTx,
      listingInst: spaceListing1,
      nftTx: lock1.lockTx,
      nftOutputSatoshis: lock1.nftOutSats,
      restOutputs: cancelRestOutputs,
      sellerPrivKey: aliceKey,
    })
    const cancelNftUnlock = NftMarketV2Sdk.buildNftV3UnlockCall({
      tx: cancelSpaceTx,
      inputIndex: 1,
      nftInst: createNftV3InstFromScript(lock1.lockedNftScript),
      nftTx: lock1.lockTx,
      prevNftInputIndex: 0,
      prevNftTx: batch.tx,
      operation: 2,
      contractInputIndex: 0,
      contractTx: listTx1,
      contractScriptBuf: spaceListing1Buf,
      amountCheckHashIndex: cancelPrep.variantIndex,
      amountCheckInputIndex: 2,
      amountCheckTx: cancelPrep.tx,
      amountCheckScriptBuf: cancelPrepCheckBuf,
    })
    const cancelCheckUnlock = NftMarketV2Sdk.buildNftUnlockCheckV3Call({
      tx: cancelSpaceTx,
      inputIndex: 2,
      checkInst: cancelPrep.checkInst,
      nftInputIndex: 1,
      nftTx: lock1.lockTx,
      txNftOutputIndex: 0,
    })

    cancelSpaceTx.inputs[0].setScript(cancelCall.toScript() as mvc.Script)
    cancelSpaceTx.inputs[1].setScript(cancelNftUnlock.toScript() as mvc.Script)
    cancelSpaceTx.inputs[2].setScript(cancelCheckUnlock.toScript() as mvc.Script)
    MarketV2Common.signP2PKHInput(cancelSpaceTx, aliceKey, 3)
    verifyAllInputs(cancelSpaceTx, api.txMap)
    api.addTx(cancelSpaceTx)

    // ---- Flow C: NftSellForTokenV2 (Proto 108) + TokenBuyForNftV2 (Proto 109) + FT v3 7-input Settle + Refund ----
    const ftMgr = new FtManager({ purse: issuerWif, network, apiTarget: 0 as any, feeb: 1 })
    ;(ftMgr as any)._api = api
    const ftGen = await ftMgr.genesis({
      tokenName: 'TestV3Token',
      tokenSymbol: 'TV3',
      decimalNum: 8,
    })
    verifyAllInputs(ftGen.tx, api.txMap)
    const ftMint = await ftMgr.mint({
      sensibleId: ftGen.sensibleId,
      genesisWif: issuerWif,
      receiverAddress: bobAddr.toString(),
      tokenAmount: '100000',
    })
    verifyAllInputs(ftMint.tx, api.txMap)

    const ftCodeHashBuf = Buffer.from(FtContractUtil.tokenCodeHashV3, 'hex')
    const ftIdBuf = Buffer.from(ftGen.genesis, 'hex')

    const ftPrice = BigInt(10_000)
    const ftFee = BigInt(500)
    const ftListingData = {
      salt: Buffer.from('2122232425262728', 'hex'),
      feeAmount: ftFee,
      feeAddr: feeAddr.hashBuffer,
      tokenAmount: ftPrice,
      tokenCodeHash: ftCodeHashBuf,
      tokenID: ftIdBuf,
      sellerAddr: aliceAddr.hashBuffer,
      tokenIndex: BigInt(2),
      nftGenesis: Buffer.from(nftGenesisHash, 'hex'),
      nftID: nftProto.getNftID(nftScript2),
      nftCodeHash: nftCodeHashBuf,
    }
    const ftListing = NftMarketV2Sdk.createNftSellForTokenV2Instance(ftListingData)
    const ftListingBuf = ftListing.lockingScript.toBuffer()
    const ftListingHash = NftSellFtV2Proto.getScriptHash(ftListingBuf)
    expect(NftSellFtV2Proto.verifyNftSellFtV2Script(ftListingBuf).tokenAmount).to.equal(ftPrice)

    // Alice deploys ftListing UTXO and locks NFT #2 to ftListingHash
    const listTx2 = new mvc.Transaction()
    listTx2.version = 10
    MarketV2Common.addTxInput(listTx2, cancelSpaceTx.id, 1, mvc.Script.buildPublicKeyHashOut(aliceAddr), cancelSpaceTx.outputs[1].satoshis, true)
    MarketV2Common.addTxOutput(listTx2, ftListingBuf, 5000)
    MarketV2Common.addTxOutput(listTx2, mvc.Script.buildPublicKeyHashOut(aliceAddr), cancelSpaceTx.outputs[1].satoshis - 5000 - 20000)
    MarketV2Common.signP2PKHInput(listTx2, aliceKey, 0)
    verifyAllInputs(listTx2, api.txMap)
    api.addTx(listTx2)

    const lock2 = lockNftToContract(3, nftScript2, ftListingHash, listTx2, 1)

    // Bob prepares TokenBuyForNftV2 escrow for 7-input / 10-output SettleTx:
    //   [0]=NFT(Bob), [1]=Bob SPACE change P2PKH, [2..6]=5x 006a, [7]=FT(Alice), [8]=FT(Fee), [9]=FT(Bob change)
    let bobFtVout = -1
    for (let oi = 0; oi < ftMint.tx.outputs.length; oi++) {
      const p = FtManager.parseTokenScript(ftMint.tx.outputs[oi].script.toBuffer(), network)
      if (p && p.tokenAddress === bobAddr.toString()) {
        bobFtVout = oi
        break
      }
    }
    expect(bobFtVout).to.be.greaterThan(-1)
    const bobFtScript = ftMint.tx.outputs[bobFtVout].script.toBuffer()
    const ftOutSats = ftMint.tx.outputs[bobFtVout].satoshis
    const ftChangeAmt = BigInt(100_000) - ftPrice - ftFee
    const bobChangeSats = 5_000_000

    const paddingOutputs2 = Buffer.concat([
      MarketV2Common.buildOutput(mvc.Script.buildPublicKeyHashOut(bobAddr).toBuffer(), bobChangeSats),
      NftMarketV2Sdk.OP_FALSE_OP_RETURN_OUTPUT_BUF,
      NftMarketV2Sdk.OP_FALSE_OP_RETURN_OUTPUT_BUF,
      NftMarketV2Sdk.OP_FALSE_OP_RETURN_OUTPUT_BUF,
      NftMarketV2Sdk.OP_FALSE_OP_RETURN_OUTPUT_BUF,
      NftMarketV2Sdk.OP_FALSE_OP_RETURN_OUTPUT_BUF,
    ])
    const expectedSettle = NftMarketV2Sdk.computeExpectedSettleHashOutputs({
      nftScript: lock2.lockedNftScript,
      buyerAddr: bobAddr.hashBuffer,
      nftOutputSatoshis: lock2.nftOutSats,
      paddingOutputs: paddingOutputs2,
      tokenScript: bobFtScript,
      sellerAddr: aliceAddr.hashBuffer,
      tokenAmount: ftPrice,
      feeAddr: feeAddr.hashBuffer,
      feeAmount: ftFee,
      buyerChangeFtAmount: ftChangeAmt,
      tokenOutputSatoshis: ftOutSats,
    })

    const escrowInst = NftMarketV2Sdk.createTokenBuyForNftV2Instance(
      {
        salt: Buffer.from('3132333435363738', 'hex'),
        buyerAddr: bobAddr.hashBuffer,
        sellerAddr: aliceAddr.hashBuffer,
        feeAddr: feeAddr.hashBuffer,
        tokenCodeHash: ftCodeHashBuf,
        tokenID: ftIdBuf,
        listingOutpoint: MarketV2Common.getOutpoint(listTx2.id, 0),
        nftOutpoint: MarketV2Common.getOutpoint(lock2.lockTx.id, 0),
        expectedHashOutputs: expectedSettle.expectedHashOutputs,
      },
      ftListingData
    )
    const escrowBuf = escrowInst.lockingScript.toBuffer()
    const escrowHash = TokenBuyNftV2Proto.getScriptHash(escrowBuf)
    expect(TokenBuyNftV2Proto.verifyTokenBuyNftV2Script(escrowBuf).buyerAddr.equals(bobAddr.hashBuffer)).to.equal(true)

    // Bob transfers his FT v3 into escrowHash using FtManager.transfer()!
    const bobFtMgr = new FtManager({ purse: bobWif, network, apiTarget: 0 as any, feeb: 1 })
    ;(bobFtMgr as any)._api = api
    const escrowAddrStr = mvc.Address.fromPublicKeyHash(escrowHash, network).toString()
    const ftLockRes = await bobFtMgr.transfer({
      codehash: ftGen.codehash,
      genesis: ftGen.genesis,
      senderWif: bobWif,
      receivers: [{ address: escrowAddrStr, amount: '100000' }],
    })
    verifyAllInputs(ftLockRes.tx, api.txMap)

    // Find the locked FT output index & parent FT input index in ftLockRes.tx
    let lockedFtVout = -1
    for (let oi = 0; oi < ftLockRes.tx.outputs.length; oi++) {
      const p = FtManager.parseTokenScript(ftLockRes.tx.outputs[oi].script.toBuffer(), network)
      if (p && p.tokenAddress === escrowAddrStr) {
        lockedFtVout = oi
        break
      }
    }
    expect(lockedFtVout).to.be.greaterThan(-1)
    const lockedFtScript = ftLockRes.tx.outputs[lockedFtVout].script.toBuffer()
    const lockedFtSats = ftLockRes.tx.outputs[lockedFtVout].satoshis

    let prevFtInputIdxInLockTx = -1
    for (let ii = 0; ii < ftLockRes.tx.inputs.length; ii++) {
      if (
        ftLockRes.tx.inputs[ii].prevTxId.toString('hex') === ftMint.tx.id &&
        ftLockRes.tx.inputs[ii].outputIndex === bobFtVout
      ) {
        prevFtInputIdxInLockTx = ii
        break
      }
    }
    expect(prevFtInputIdxInLockTx).to.be.greaterThan(-1)

    // Bob creates escrow UTXO + NftUnlockCheckV3 (OUT_10 for 10 outputs) + TokenUnlockContractCheckV3 (8to12, slot 1) + fee UTXO
    const bobUtxos = await api.getUnspents(bobAddr.toString())
    const bobSpendUtxo = bobUtxos.sort((a, b) => b.satoshis - a.satoshis)[0]

    const nftCheckSlot = NftMarketV2Sdk.selectNftUnlockCheckVariant(10)
    const nftCheckInst = NftMarketV2Sdk.createNftUnlockCheckV3Instance(
      nftCodeHashBuf,
      nftProto.getNftID(nftScript2),
      nftCheckSlot.index
    )
    const nftCheckBuf = nftCheckInst.lockingScript.toBuffer()

    const tokUnlockSlot = NftMarketV2Sdk.selectTokenUnlockCheckSlotForSettle(10)
    expect(tokUnlockSlot.slotIndex).to.equal(1)
    const tokCheckInst = TokenUnlockContractCheckFactory.createContract(
      TOKEN_UNLOCK_TYPE.IN_8_OUT_12,
      3
    )
    tokCheckInst.setFormatedDataPart({
      inputTokenIndexArray: [4],
      nSender: 1,
      receiverArray: [aliceAddr, feeAddr, bobAddr],
      receiverTokenAmountArray: [
        new BN(ftPrice.toString()),
        new BN(ftFee.toString()),
        new BN(ftChangeAmt.toString()),
      ],
      nReceivers: 3,
      tokenCodeHash: ftCodeHashBuf.toString('hex'),
      tokenID: ftIdBuf.toString('hex'),
    })
    const tokCheckBuf = tokCheckInst.lockingScript.toBuffer()

    const settlePrepTx = new mvc.Transaction()
    settlePrepTx.version = 10
    MarketV2Common.addTxInput(
      settlePrepTx,
      bobSpendUtxo.txId,
      bobSpendUtxo.outputIndex,
      mvc.Script.buildPublicKeyHashOut(bobAddr),
      bobSpendUtxo.satoshis,
      true
    )
    MarketV2Common.addTxOutput(settlePrepTx, escrowBuf, 5000)
    MarketV2Common.addTxOutput(settlePrepTx, nftCheckBuf, 3000)
    MarketV2Common.addTxOutput(settlePrepTx, tokCheckBuf, 5000)
    const feeUtxoSats = 6_000_000
    MarketV2Common.addTxOutput(settlePrepTx, mvc.Script.buildPublicKeyHashOut(bobAddr), feeUtxoSats)
    MarketV2Common.addTxOutput(
      settlePrepTx,
      mvc.Script.buildPublicKeyHashOut(bobAddr),
      bobSpendUtxo.satoshis - 5000 - 3000 - 5000 - feeUtxoSats - 40000
    )
    MarketV2Common.signP2PKHInput(settlePrepTx, bobKey, 0)
    verifyAllInputs(settlePrepTx, api.txMap)
    api.addTx(settlePrepTx)

    // Verify TokenBuyForNftV2.refund() on a separate standalone copy BEFORE spending escrow in settle!
    const refundTx = new mvc.Transaction()
    refundTx.version = 10
    MarketV2Common.addTxInput(refundTx, settlePrepTx.id, 0, escrowBuf, 5000, false)
    MarketV2Common.addTxOutput(refundTx, mvc.Script.buildPublicKeyHashOut(bobAddr), 4000)
    const refundCall = NftMarketV2Sdk.buildTokenBuyRefundCall({
      tx: refundTx,
      inputIndex: 0,
      buyInst: escrowInst,
      buyerPrivKey: bobKey,
    })
    refundTx.inputs[0].setScript(refundCall.toScript() as mvc.Script)
    verifyAllInputs(refundTx, api.txMap)

    // Now build 7-input / 10-output atomic FT v3 SettleTx:
    //   inputs:  [0] NftSellForTokenV2, [1] NftV3, [2] NftUnlockCheckV3 (OUT_10),
    //            [3] TokenBuyForNftV2, [4] TokenV3, [5] TokenUnlockContractCheckV3 (8to12), [6] P2PKH fee
    //   outputs: [0] NftV3(Bob), [1..6] paddingOutputs (Bob SPACE change + 5x 006a),
    //            [7] TokenV3(Alice), [8] TokenV3(Fee), [9] TokenV3(Bob change)
    const buyerNft2Script = Buffer.from(
      nftProto.updateScript(lock2.lockedNftScript, {
        ...nftProto.parseDataPart(lock2.lockedNftScript),
        nftAddress: bobAddr.hashBuffer.toString('hex'),
      })
    )
    const ftSellerScript = Buffer.from(
      ftProto.updateScript(bobFtScript, {
        ...ftProto.parseDataPart(bobFtScript),
        tokenAddress: aliceAddr.hashBuffer.toString('hex'),
        tokenAmount: new BN(ftPrice.toString()),
      })
    )
    const ftFeeScript = Buffer.from(
      ftProto.updateScript(bobFtScript, {
        ...ftProto.parseDataPart(bobFtScript),
        tokenAddress: feeAddr.hashBuffer.toString('hex'),
        tokenAmount: new BN(ftFee.toString()),
      })
    )
    const ftChangeScript = Buffer.from(
      ftProto.updateScript(bobFtScript, {
        ...ftProto.parseDataPart(bobFtScript),
        tokenAddress: bobAddr.hashBuffer.toString('hex'),
        tokenAmount: new BN(ftChangeAmt.toString()),
      })
    )

    const settleTx = new mvc.Transaction()
    settleTx.version = 10
    MarketV2Common.addTxInput(settleTx, listTx2.id, 0, ftListingBuf, 5000, false)
    MarketV2Common.addTxInput(settleTx, lock2.lockTx.id, 0, lock2.lockedNftScript, lock2.nftOutSats, false)
    MarketV2Common.addTxInput(settleTx, settlePrepTx.id, 1, nftCheckBuf, 3000, false)
    MarketV2Common.addTxInput(settleTx, settlePrepTx.id, 0, escrowBuf, 5000, false)
    MarketV2Common.addTxInput(settleTx, ftLockRes.tx.id, lockedFtVout, lockedFtScript, lockedFtSats, false)
    MarketV2Common.addTxInput(settleTx, settlePrepTx.id, 2, tokCheckBuf, 5000, false)
    MarketV2Common.addTxInput(settleTx, settlePrepTx.id, 3, mvc.Script.buildPublicKeyHashOut(bobAddr), feeUtxoSats, true)

    MarketV2Common.addTxOutput(settleTx, buyerNft2Script, lock2.nftOutSats)
    const settlePaddingBuf = NftMarketV2Sdk.appendPaddingOutputs(settleTx, 6, {
      address: bobAddr,
      satoshis: bobChangeSats,
    })
    expect(settlePaddingBuf.equals(paddingOutputs2)).to.equal(true)
    MarketV2Common.addTxOutput(settleTx, ftSellerScript, ftOutSats)
    MarketV2Common.addTxOutput(settleTx, ftFeeScript, ftOutSats)
    MarketV2Common.addTxOutput(settleTx, ftChangeScript, ftOutSats)

    const ftSellCall = NftMarketV2Sdk.buildFtSellCall({
      tx: settleTx,
      listingInst: ftListing,
      nftTx: lock2.lockTx,
      escrowTx: settlePrepTx,
      tokenTx: ftLockRes.tx,
      checkTx: settlePrepTx,
      unlockCheckHashIndex: 1,
      buyerAddr: bobAddr.hashBuffer,
      nftOutputSatoshis: lock2.nftOutSats,
      tokenOutputSatoshis: ftOutSats,
      buyerChangeFtAmount: ftChangeAmt,
      paddingOutputs: settlePaddingBuf,
    })
    const settleNftUnlock = NftMarketV2Sdk.buildNftV3UnlockCall({
      tx: settleTx,
      inputIndex: 1,
      nftInst: createNftV3InstFromScript(lock2.lockedNftScript),
      nftTx: lock2.lockTx,
      prevNftInputIndex: 0,
      prevNftTx: batch.tx,
      operation: 2,
      contractInputIndex: 0,
      contractTx: listTx2,
      contractScriptBuf: ftListingBuf,
      amountCheckHashIndex: nftCheckSlot.index,
      amountCheckInputIndex: 2,
      amountCheckTx: settlePrepTx,
      amountCheckScriptBuf: nftCheckBuf,
    })
    const settleNftCheckUnlock = NftMarketV2Sdk.buildNftUnlockCheckV3Call({
      tx: settleTx,
      inputIndex: 2,
      checkInst: nftCheckInst,
      nftInputIndex: 1,
      nftTx: lock2.lockTx,
      txNftOutputIndex: 0,
    })
    const buySettleCall = NftMarketV2Sdk.buildTokenBuySettleCall({
      tx: settleTx,
      buyInst: escrowInst,
      nftTx: lock2.lockTx,
      tokenTx: ftLockRes.tx,
      checkTx: settlePrepTx,
      unlockCheckHashIndex: 1,
      nftOutputSatoshis: lock2.nftOutSats,
      restOutputs: expectedSettle.restOutputs,
    })

    // Unlock TokenV3 (input 4) and TokenUnlockContractCheckV3 8to12 (input 5)
    const tokPrevouts = new Prevouts()
    for (const inp of settleTx.inputs) {
      tokPrevouts.addVout(inp.prevTxId.toString('hex'), inp.outputIndex)
    }
    const tokenV3 = TokenFactory.createContract(
      FtContractUtil.transferCheckCodeHashArrayV3,
      FtContractUtil.unlockContractCodeHashArrayV3,
      3
    )
    tokenV3.setFormatedDataPart(ftProto.parseDataPart(lockedFtScript))
    const [ftLockInProofObj, ftLockTxHeader] = TokenUtil.getTxInputProof(ftLockRes.tx, prevFtInputIdxInLockTx)
    const prevFtOutProof = TokenUtil.getTxOutputProof(ftMint.tx, bobFtVout)
    const escrowOutProof = TokenUtil.getTxOutputProof(settlePrepTx, 0)
    const tokCheckOutProof = TokenUtil.getTxOutputProof(settlePrepTx, 2)
    const tokPreimage = MarketV2Common.getPreimageAutoOcs(settleTx, lockedFtScript, lockedFtSats, 4)
    const tokenUnlock = tokenV3.unlock({
      txPreimage: new SigHashPreimage(toHex(tokPreimage)),
      prevouts: new Bytes(tokPrevouts.toHex()),
      tokenInputIndex: 0,
      prevTokenInputIndex: prevFtInputIdxInLockTx,
      prevTokenAddress: new Bytes(bobAddr.hashBuffer.toString('hex')),
      prevTokenAmount: BigInt(100_000),
      tokenTxHeader: ftLockTxHeader as Bytes,
      tokenTxInputProof: new TxInputProof(ftLockInProofObj),
      prevTokenTxOutputProof: new TxOutputProof(prevFtOutProof),
      contractInputIndex: 3,
      contractTxOutputProof: new TxOutputProof(escrowOutProof),
      contractScript: new Bytes(escrowBuf.toString('hex')),
      amountCheckHashIndex: TokenUnlockContractCheckFactory.getHashIndex(TOKEN_UNLOCK_TYPE.IN_8_OUT_12),
      amountCheckInputIndex: 5,
      amountCheckTxOutputProofInfo: new TxOutputProof(tokCheckOutProof),
      amountCheckScript: new Bytes(tokCheckBuf.toString('hex')),
      operation: ftProto.FT_OP_TYPE.UNLOCK_FROM_CONTRACT,
    })

    const tokCheckPreimage = MarketV2Common.getPreimageAutoOcs(settleTx, tokCheckBuf, 5000, 5)
    const ftLockInfo = TokenUtil.getTxInfoHex(ftLockRes.tx, lockedFtVout)
    const otherOutputParts: Buffer[] = []
    for (let oi = 0; oi < 7; oi++) {
      const rawOut = MarketV2Common.buildOutput(
        settleTx.outputs[oi].script.toBuffer(),
        settleTx.outputs[oi].satoshis
      )
      otherOutputParts.push(MarketV2Common.getUInt32Buf(rawOut.length), rawOut)
    }
    const otherOutputsForTokCheck = Buffer.concat(otherOutputParts)
    const tokCheckUnlock = tokCheckInst.unlock({
      txPreimage: new SigHashPreimage(toHex(tokCheckPreimage)),
      prevouts: new Bytes(tokPrevouts.toHex()),
      tokenScript: new Bytes(lockedFtScript.toString('hex')),
      tokenTxHeaderArray: new Bytes(ftLockInfo.txHeader),
      tokenTxHashProofArray: new Bytes(
        Buffer.concat([
          MarketV2Common.getUInt32Buf(Buffer.from(ftLockInfo.txHashProof, 'hex').length),
          Buffer.from(ftLockInfo.txHashProof, 'hex'),
        ]).toString('hex')
      ),
      tokenSatoshiBytesArray: new Bytes(ftLockInfo.txSatoshi),
      inputTokenAddressArray: new Bytes(escrowHash.toString('hex')),
      inputTokenAmountArray: new Bytes(MarketV2Common.getUInt64Buf(BigInt(100_000)).toString('hex')),
      nOutputs: 10,
      tokenOutputIndexArray: new Bytes(
        Buffer.concat([
          MarketV2Common.getUInt32Buf(7),
          MarketV2Common.getUInt32Buf(8),
          MarketV2Common.getUInt32Buf(9),
        ]).toString('hex')
      ),
      tokenOutputSatoshis: ftOutSats,
      otherOutputArray: new Bytes(otherOutputsForTokCheck.toString('hex')),
    })

    settleTx.inputs[0].setScript(ftSellCall.toScript() as mvc.Script)
    settleTx.inputs[1].setScript(settleNftUnlock.toScript() as mvc.Script)
    settleTx.inputs[2].setScript(settleNftCheckUnlock.toScript() as mvc.Script)
    settleTx.inputs[3].setScript(buySettleCall.toScript() as mvc.Script)
    settleTx.inputs[4].setScript(tokenUnlock.toScript() as mvc.Script)
    settleTx.inputs[5].setScript(tokCheckUnlock.toScript() as mvc.Script)
    MarketV2Common.signP2PKHInput(settleTx, bobKey, 6)

    // Verify ALL 7 inputs of atomic FT v3 SettleTx on real MVC VM!
    verifyAllInputs(settleTx, api.txMap)
    api.addTx(settleTx)
  })
})
