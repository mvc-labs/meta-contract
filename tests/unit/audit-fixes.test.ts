import { expect } from 'chai'
import {
  FtManager,
  NftManager,
  NftContractUtil,
  mvc,
  API_NET,
  TxComposer,
  TxDecoder,
  OutputType,
  Wallet,
  Net,
  getValidFtCodeHashArray,
  getValidNftCodeHashArray,
  FROZEN_FT_V3_CODEHASHES,
  FROZEN_NFT_V3_CODEHASHES,
} from '../../src'
import { CodeError, ErrCode } from '../../src/common/error'
import { METALET } from '../../src/api/METALET'
import { CYBER3 } from '../../src/api/CYBER3'
import { APIMVC } from '../../src/api/APIMVC'
import { ServerNet } from '../../src/net/ServerNet'
import { redactHeaders } from '../../src/net/utils'
import { getProtoType, hasProtoFlag, PROTO_TYPE, PROTO_TYPE_OFFSET } from '../../src/common/protoheader'
import { prepareUtxos, resolveUtxoPrivateKeys } from '../../src/helpers/transactionHelpers'
import * as TokenUtil from '../../src/common/tokenUtil'
import * as BN from '../../src/bn.js'
import * as ftProto from '../../src/mcp02/contract-proto/token.proto'
import * as ftCheckProto from '../../src/mcp02/contract-proto/tokenTransferCheck.proto'
import * as nftProto from '../../src/mcp01/contract-proto/nft.proto'
import * as nftSellProto from '../../src/mcp01/contract-proto/nftSell.proto'
import * as ftUnlockCheckProto from '../../src/mcp02/contract-proto/tokenUnlockContractCheck.proto'
import { TokenFactory } from '../../src/mcp02/contract-factory/token'
import { BURN_ADDRESS } from '../../src/mcp02/constants'
import {
  TOKEN_TRANSFER_TYPE,
  TokenTransferCheckFactory,
} from '../../src/mcp02/contract-factory/tokenTransferCheck'
import { getPreimage, toHex } from '../../src/scryptlib'
import { sighashType, CONTRACT_TYPE } from '../../src/common/utils'
import { DustCalculator } from '../../src/common/DustCalculator'
import { SizeTransaction } from '../../src/common/SizeTransaction'
import { MVC } from '../../src/api/MVC'
import { addRequiredChangeOutput } from '../../src/helpers/transactionHelpers'
import * as txHelpers from '../../src/helpers/transactionHelpers'
import {
  TokenUnlockContractCheckFactory,
  TOKEN_UNLOCK_TYPE,
} from '../../src/mcp02/contract-factory/tokenUnlockContractCheck'

const VERIFY_FLAGS =
  mvc.Script.Interpreter.SCRIPT_VERIFY_STRICTENC |
  mvc.Script.Interpreter.SCRIPT_VERIFY_DERSIG |
  mvc.Script.Interpreter.SCRIPT_VERIFY_LOW_S |
  mvc.Script.Interpreter.SCRIPT_VERIFY_MINIMALDATA |
  mvc.Script.Interpreter.SCRIPT_VERIFY_NULLFAIL |
  mvc.Script.Interpreter.SCRIPT_ENABLE_SIGHASH_FORKID |
  mvc.Script.Interpreter.SCRIPT_ENABLE_MAGNETIC_OPCODES |
  mvc.Script.Interpreter.SCRIPT_ENABLE_MONOLITH_OPCODES

const UINT64_MAX = '18446744073709551615' // 2^64 - 1
const UINT64_OVERFLOW = '18446744073709551616' // 2^64
const UINT64_MAX_PLUS_99 = '18446744073709551715' // the audit's "silently truncated to 99" sample

function verifyAllInputs(tx: mvc.Transaction, txMap: Map<string, mvc.Transaction>) {
  for (let i = 0; i < tx.inputs.length; i++) {
    const input = tx.inputs[i]
    const prevTx = txMap.get(input.prevTxId.toString('hex'))
    const prevOut = prevTx!.outputs[input.outputIndex]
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

function expectInvalidArgument(fn: () => any, part: string) {
  expect(fn).to.throw(CodeError)
  try {
    fn()
  } catch (e) {
    expect((e as CodeError).code).to.equal(ErrCode.EC_INVALID_ARGUMENT)
    expect((e as CodeError).message).to.include(part)
  }
}

async function expectInvalidArgumentAsync(promise: Promise<any>, part: string) {
  let caught: any
  try {
    await promise
  } catch (e) {
    caught = e
  }
  expect(caught, 'expected the promise to reject').to.be.instanceOf(CodeError)
  expect(caught.code).to.equal(ErrCode.EC_INVALID_ARGUMENT)
  expect(caught.message).to.include(part)
}

/**
 * In-memory mock API so the managers run end-to-end with zero network calls.
 */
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
      this.spentSet.add(`${inp.prevTxId.toString('hex')}:${inp.outputIndex}`)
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

  private unspents(filter: (script: mvc.Script) => boolean) {
    const out: { txId: string; outputIndex: number; script: mvc.Script; satoshis: number }[] = []
    for (const [txId, tx] of this.txMap.entries()) {
      tx.outputs.forEach((o, outputIndex) => {
        if (this.spentSet.has(`${txId}:${outputIndex}`)) return
        if (filter(o.script)) out.push({ txId, outputIndex, script: o.script, satoshis: o.satoshis })
      })
    }
    return out
  }

  async getUnspents(address: string) {
    return this.unspents((s) => s.isPublicKeyHashOut())
      .filter((v) => v.script.toAddress(this.network).toString() === address)
      .map((v) => ({ ...v, address }))
  }

  async getFungibleTokenUnspents(codehash: string, genesis: string, address: string) {
    return this.unspents((s) => Boolean(FtManager.parseTokenScript(s.toBuffer(), this.network)))
      .map((v) => ({ ...v, parsed: FtManager.parseTokenScript(v.script.toBuffer(), this.network)! }))
      .filter(
        (v) =>
          v.parsed.codehash === codehash && v.parsed.genesis === genesis && v.parsed.tokenAddress === address
      )
      .map((v) => ({
        txId: v.txId,
        outputIndex: v.outputIndex,
        tokenAddress: address,
        tokenAmount: v.parsed.tokenAmount.toString(10),
      }))
  }

  private nftUnspents(codehash: string, genesis: string) {
    return this.unspents((s) => Boolean(NftManager.parseTokenScript(s.toBuffer(), this.network)))
      .map((v) => ({ ...v, parsed: NftManager.parseTokenScript(v.script.toBuffer(), this.network)! }))
      .filter((v) => v.parsed.codehash === codehash && v.parsed.genesis === genesis)
  }

  async getNonFungibleTokenUnspents(codehash: string, genesis: string, address: string) {
    return this.nftUnspents(codehash, genesis)
      .filter((v) => v.parsed.nftAddress === address)
      .map((v) => ({
        txId: v.txId,
        outputIndex: v.outputIndex,
        tokenAddress: address,
        tokenIndex: v.parsed.tokenIndex.toString(10),
      }))
  }

  async getNonFungibleTokenUnspentDetail(codehash: string, genesis: string, tokenIndex: string) {
    const found = this.nftUnspents(codehash, genesis).find(
      (v) => v.parsed.tokenIndex.toString(10) === tokenIndex
    )
    if (!found) throw new Error(`NFT unspent not found: ${codehash}/${genesis}/${tokenIndex}`)
    return {
      txId: found.txId,
      outputIndex: found.outputIndex,
      tokenAddress: found.parsed.nftAddress,
      tokenIndex,
    }
  }

  async getFungibleTokenBalance() {
    return { balance: '0', pendingBalance: '0', utxoCount: 0, decimal: 0 }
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

function ftTokenScript(tokenAmount: BN): Buffer {
  const token = TokenFactory.getDummyInstance(3)
  token.setFormatedDataPart({
    tokenName: 'T',
    tokenSymbol: 'T',
    decimalNum: 8,
    tokenAddress: '11'.repeat(20),
    tokenAmount,
    genesisHash: '00'.repeat(20),
    sensibleID: { txid: '00'.repeat(32), index: 0 },
  })
  return (token.lockingScript as mvc.Script).toBuffer()
}

describe('H-1/H-2/H-3 uint64 amount validation', () => {
  const network = API_NET.MAIN

  it('getUInt64BufFromBN encodes the full uint64 range as exactly 8 bytes and rejects the rest', () => {
    expect(TokenUtil.getUInt64BufFromBN(new BN(0)).toString('hex')).to.equal('00'.repeat(8))
    expect(TokenUtil.getUInt64BufFromBN(new BN(UINT64_MAX)).toString('hex')).to.equal('ff'.repeat(8))
    expectInvalidArgument(() => TokenUtil.getUInt64BufFromBN(new BN(UINT64_OVERFLOW)), 'uint64')
    expectInvalidArgument(() => TokenUtil.getUInt64BufFromBN(new BN(UINT64_MAX_PLUS_99)), 'uint64')
    expectInvalidArgument(() => TokenUtil.getUInt64BufFromBN(new BN(-5)), 'uint64')
  })

  it('parseTokenAmount accepts strict decimal integers within uint64 only', () => {
    expect(TokenUtil.parseTokenAmount(' 1000 ', 'tokenAmount').toString(10)).to.equal('1000')
    expect(TokenUtil.parseTokenAmount(UINT64_MAX, 'tokenAmount').toString(10)).to.equal(UINT64_MAX)
    for (const dirty of ['100.5', 'abc', '1e3', '-5', '0', '0x10', '']) {
      expectInvalidArgument(() => TokenUtil.parseTokenAmount(dirty, 'tokenAmount'), 'tokenAmount')
    }
    expectInvalidArgument(() => TokenUtil.parseTokenAmount(UINT64_OVERFLOW, 'tokenAmount'), 'uint64 maximum')
    expectInvalidArgument(
      () => TokenUtil.parseTokenAmount(UINT64_MAX_PLUS_99, 'tokenAmount'),
      'uint64 maximum'
    )
  })

  it('H-2: token proto keeps the fixed-width layout across the whole uint64 range', () => {
    const scriptBuf = ftTokenScript(new BN(1))
    const address = Buffer.alloc(20, 1)

    const maxScript = ftProto.getNewTokenScript(scriptBuf, address, new BN(UINT64_MAX))
    expect(maxScript.length).to.equal(scriptBuf.length)
    expect(ftProto.getTokenAmount(maxScript).toString(10)).to.equal(UINT64_MAX)
    expectInvalidArgument(
      () => ftProto.getNewTokenScript(scriptBuf, address, new BN(UINT64_OVERFLOW)),
      'uint64'
    )

    const dataPart = (tokenAmount: BN) =>
      ftProto
        .parseDataPart(ftProto.newDataPart({ tokenName: 'T', tokenSymbol: 'T', tokenAmount }))
        .tokenAmount.toString(10)
    expect(dataPart(new BN(UINT64_MAX))).to.equal(UINT64_MAX)
    expectInvalidArgument(
      () => ftProto.newDataPart({ tokenName: 'T', tokenSymbol: 'T', tokenAmount: new BN(UINT64_OVERFLOW) }),
      'uint64'
    )

    const checkDataPart = (amount: BN) =>
      ftCheckProto.newDataPart({
        nSenders: 1,
        receiverTokenAmountArray: [amount],
        receiverArray: [new mvc.Address(address, network)],
        nReceivers: 1,
        tokenCodeHash: '00'.repeat(20),
        tokenID: '00'.repeat(20),
      })
    expect(checkDataPart(new BN(UINT64_MAX)).length).to.equal(checkDataPart(new BN(1)).length)
    expectInvalidArgument(() => checkDataPart(new BN(UINT64_OVERFLOW)), 'uint64')
  })

  it('H-3: nft proto keeps totalSupply / tokenIndex as exactly 8 bytes', () => {
    const dataPart = (field: { totalSupply?: BN; tokenIndex?: BN }) => nftProto.newDataPart(field)
    // metaidOutpoint(36) + nftAddress(20) + totalSupply(8) + tokenIndex(8) + genesisHash(20) + sensibleID(36) + header(20)
    expect(dataPart({ totalSupply: new BN(1) }).length).to.equal(148 + 5)
    expect(
      dataPart({ totalSupply: new BN(UINT64_MAX) })
        .subarray(56, 64)
        .toString('hex')
    ).to.equal('ff'.repeat(8))
    expectInvalidArgument(() => dataPart({ totalSupply: new BN(UINT64_OVERFLOW) }), 'uint64')
    expectInvalidArgument(() => dataPart({ tokenIndex: new BN(UINT64_OVERFLOW) }), 'uint64')
  })

  it('H-1: FtManager.mint rejects malformed / out-of-range amounts and mints the exact uint64 max', async () => {
    const api = new InMemoryApi(network)
    const issuerKey = mvc.PrivateKey.fromRandom(network)
    const receiver = mvc.PrivateKey.fromRandom(network).toAddress(network)
    api.addTx(makeFundingTx(issuerKey.toAddress(network), 50_000_000, 201))

    const ftManager = new FtManager({ network, purse: issuerKey.toWIF(), feeb: 1, debug: true })
    ;(ftManager as any)._api = api
    const { sensibleId, codehash, genesis } = await ftManager.genesis({
      tokenName: 'AUDIT',
      tokenSymbol: 'AUDIT',
      decimalNum: 8,
    })

    const mintArgs = { sensibleId, genesisWif: issuerKey.toWIF(), receiverAddress: receiver.toString() }
    for (const bad of ['100.5', 'abc', '-5', '0', UINT64_OVERFLOW, UINT64_MAX_PLUS_99]) {
      await expectInvalidArgumentAsync(
        ftManager.mint({ ...mintArgs, tokenAmount: bad, allowIncreaseMints: false }),
        'tokenAmount'
      )
    }

    const mintRes = await ftManager.mint({ ...mintArgs, tokenAmount: UINT64_MAX })
    verifyAllInputs(mintRes.tx, api.txMap)
    const minted = FtManager.parseTokenScript(mintRes.tx.outputs[1].script.toBuffer(), network)!
    expect(minted.tokenAmount.toString(10)).to.equal(UINT64_MAX)

    // transfer receivers are bounded by the same rule
    const toReceiver = (amount: string) => ({
      codehash,
      genesis,
      receivers: [{ address: receiver.toString(), amount }],
    })
    await expectInvalidArgumentAsync(ftManager.transfer(toReceiver(UINT64_OVERFLOW)), 'uint64 maximum')
    await expectInvalidArgumentAsync(ftManager.transfer(toReceiver('1.5')), 'integer string')
  })

  it('H-3: NftManager.genesis rejects malformed / out-of-range totalSupply and writes the exact uint64 max', async () => {
    const api = new InMemoryApi(network)
    const issuerKey = mvc.PrivateKey.fromRandom(network)
    api.addTx(makeFundingTx(issuerKey.toAddress(network), 20_000_000, 202))

    const nftManager = new NftManager({ purse: issuerKey.toWIF(), network, apiTarget: 0 as any, feeb: 1 })
    ;(nftManager as any)._api = api

    for (const bad of ['100.5', 'abc', '-10', '0', UINT64_OVERFLOW, UINT64_MAX_PLUS_99]) {
      await expectInvalidArgumentAsync(
        nftManager.genesis({ totalSupply: bad, noBroadcast: true }),
        'totalSupply'
      )
      await expectInvalidArgumentAsync(nftManager.genesis({ totalSupply: bad, calcFee: true }), 'totalSupply')
    }

    const genRes = await nftManager.genesis({ totalSupply: UINT64_MAX, noBroadcast: true })
    verifyAllInputs(genRes.tx, api.txMap)
    expect(nftProto.getTotalSupply(genRes.tx.outputs[0].script.toBuffer()).toString(10)).to.equal(UINT64_MAX)
    expect(NftManager.parseTokenScript(genRes.tx.outputs[0].script.toBuffer(), network)!.codehash).to.equal(
      NftContractUtil.tokenGenesisCodeHashV3
    )
  })
})

describe('L-1 utxo private key alignment', () => {
  const network = API_NET.MAIN
  const wifs = [0, 1, 2].map(() => mvc.PrivateKey.fromRandom(network).toWIF())

  it('resolveUtxoPrivateKeys returns keys aligned with the utxo order and rejects a mixed wif set', () => {
    expect(resolveUtxoPrivateKeys([{}, {}])).to.deep.equal([])
    const aligned = resolveUtxoPrivateKeys([{ wif: wifs[0] }, { wif: wifs[1] }])
    expect(aligned.map((k) => k.toWIF())).to.deep.equal([wifs[0], wifs[1]])
    expectInvalidArgument(() => resolveUtxoPrivateKeys([{}, { wif: wifs[1] }]), 'aligned')
  })

  it('prepareUtxos leaves the caller utxos untouched and derives addresses from wif', async () => {
    const key = mvc.PrivateKey.fromWIF(wifs[0])
    const withWif = { txId: '00'.repeat(31) + '01', outputIndex: 0, satoshis: 1000, wif: wifs[0] }
    const noWif = {
      txId: '00'.repeat(31) + '02',
      outputIndex: 1,
      satoshis: 2000,
      address: mvc.PrivateKey.fromRandom(network).toAddress(network).toString(),
    }

    // mixed wif is rejected before anything is touched
    await expectInvalidArgumentAsync(prepareUtxos({} as any, {} as any, network, [withWif, noWif]), 'aligned')
    expect(withWif).to.not.have.property('address')
    expect(noWif.address).to.be.a('string')

    const fromWif = await prepareUtxos({} as any, {} as any, network, [withWif])
    expect(fromWif.utxos[0].address.toString()).to.equal(key.toAddress(network).toString())
    expect(fromWif.utxoPrivateKeys.map((k) => k.toWIF())).to.deep.equal([wifs[0]])
    expect(withWif).to.not.have.property('address')

    const fromAddress = await prepareUtxos({} as any, {} as any, network, [noWif])
    expect(fromAddress.utxos[0].address).to.equal(noWif.address)
    expect(fromAddress.utxoPrivateKeys).to.deep.equal([])
  })

  it('fee utxos without a key are refused with a clear error instead of a TypeError when signing', async () => {
    const api = new InMemoryApi(network)
    const issuer = mvc.PrivateKey.fromRandom(network)
    const receiver = mvc.PrivateKey.fromRandom(network).toAddress(network)
    api.addTx(makeFundingTx(issuer.toAddress(network), 50_000_000, 214))
    const keyless = ((await api.getUnspents(issuer.toAddress(network).toString())) as any[]).map(
      ({ txId, outputIndex, satoshis, address }) => ({ txId, outputIndex, satoshis, address })
    )

    const ftManager = new FtManager({ network, purse: issuer.toWIF(), feeb: 1 })
    ;(ftManager as any)._api = api
    const genesisArgs = { tokenName: 'A', tokenSymbol: 'A', decimalNum: 8, genesisWif: issuer.toWIF() }
    await expectInvalidArgumentAsync(
      ftManager.genesis({ ...genesisArgs, utxos: keyless }),
      'no private key to sign with'
    )
    const genRes = await ftManager.genesis(genesisArgs)
    await expectInvalidArgumentAsync(
      ftManager.mint({
        sensibleId: genRes.sensibleId,
        genesisWif: issuer.toWIF(),
        receiverAddress: receiver.toString(),
        tokenAmount: '1',
        utxos: keyless,
      }),
      'no private key to sign with'
    )
  })

  it('NftManager.genesis signs custom wif utxos without mutating them', async () => {
    const api = new InMemoryApi(network)
    const funder = mvc.PrivateKey.fromRandom(network)
    const issuer = mvc.PrivateKey.fromRandom(network)
    api.addTx(makeFundingTx(funder.toAddress(network), 20_000_000, 211))
    const [utxo] = await api.getUnspents(funder.toAddress(network).toString())
    const customUtxo = {
      txId: utxo.txId,
      outputIndex: utxo.outputIndex,
      satoshis: utxo.satoshis,
      wif: funder.toWIF(),
    }

    const nftManager = new NftManager({ purse: issuer.toWIF(), network, apiTarget: 0 as any, feeb: 1 })
    ;(nftManager as any)._api = api
    const genRes = await nftManager.genesis({ totalSupply: '3', noBroadcast: true, utxos: [customUtxo] })

    verifyAllInputs(genRes.tx, api.txMap)
    // change goes back to the funder, and the caller's utxo object was not written to
    const change = genRes.tx.outputs[genRes.tx.outputs.length - 1]
    expect(change.script.toAddress(network).toString()).to.equal(funder.toAddress(network).toString())
    expect(customUtxo).to.not.have.property('address')
  })

  it('FtManager keeps keys aligned with custom utxos and rejects a mixed wif set', async () => {
    const api = new InMemoryApi(network)
    const funder = mvc.PrivateKey.fromRandom(network)
    const issuer = mvc.PrivateKey.fromRandom(network)
    api.addTx(makeFundingTx(funder.toAddress(network), 50_000_000, 212))
    api.addTx(makeFundingTx(funder.toAddress(network), 50_000_000, 213))
    const utxos = await api.getUnspents(funder.toAddress(network).toString())
    expect(utxos.length).to.equal(2)

    const ftManager = new FtManager({ network, feeb: 1 })
    ;(ftManager as any)._api = api
    const withWif = utxos.map((v: any) => ({ ...v, wif: funder.toWIF() }))
    const genRes = await ftManager.genesis({
      tokenName: 'A',
      tokenSymbol: 'A',
      decimalNum: 8,
      genesisWif: issuer.toWIF(),
      utxos: withWif,
    })
    verifyAllInputs(genRes.tx, api.txMap)
    expect(withWif[0].address).to.equal(funder.toAddress(network).toString())

    await expectInvalidArgumentAsync(
      ftManager.transfer({
        codehash: genRes.codehash,
        genesis: genRes.genesis,
        receivers: [{ address: funder.toAddress(network).toString(), amount: '1' }],
        utxos: withWif.map((v: any, i: number) => ({ ...v, wif: i === 0 ? v.wif : undefined })),
      }),
      'aligned'
    )
  })
})

describe('MH-2 NftManager fee change address', () => {
  const network = API_NET.MAIN
  const random = (nonce: number, satoshis: number, api: InMemoryApi) => {
    const key = mvc.PrivateKey.fromRandom(network)
    api.addTx(makeFundingTx(key.toAddress(network), satoshis, nonce))
    return key
  }
  const p2pkhOutputAddresses = (tx: mvc.Transaction) =>
    tx.outputs.filter((o) => o.script.isPublicKeyHashOut()).map((o) => o.script.toAddress(network).toString())

  it('transfer() returns the fee change to the utxo provider or the given changeAddress instead of the purse', async () => {
    const api = new InMemoryApi(network)
    const issuer = random(221, 20_000_000, api)
    const alice = random(222, 1_000_000, api) // NFT owner and NftManager purse
    const bob = random(223, 100_000, api) // fee payer
    const carol = random(224, 100_000, api)
    const issuerAddr = issuer.toAddress(network)
    const bobAddr = bob.toAddress(network)
    const carolAddr = carol.toAddress(network)

    const newManager = (purse?: string) => {
      const manager = new NftManager({ purse, network, apiTarget: 0 as any, feeb: 1, debug: true })
      ;(manager as any)._api = api
      return manager
    }
    const genRes = await newManager(issuer.toWIF()).genesis({ totalSupply: '2' })
    await newManager(issuer.toWIF()).mint({
      sensibleId: genRes.sensibleId,
      metaTxId: '11'.repeat(32),
      metaOutputIndex: 0,
      receiverAddress: alice.toAddress(network),
    })
    const transferArgs = async () => ({
      genesis: genRes.genesis,
      codehash: genRes.codehash,
      tokenIndex: '0',
      senderWif: alice.toWIF(),
      receiverAddress: issuerAddr,
      // the fee is paid by Bob, not by the purse (Alice)
      utxos: ((await api.getUnspents(bobAddr.toString())) as any[]).map((v) => ({ ...v, wif: bob.toWIF() })),
      noBroadcast: true,
    })

    // default: the change goes back to the fee payer, never to the purse
    const toPayer = await newManager(alice.toWIF()).transfer(await transferArgs())
    verifyAllInputs(toPayer.tx, api.txMap)
    expect(p2pkhOutputAddresses(toPayer.tx)).to.deep.equal([bobAddr.toString()])
    expect(toPayer.tx.outputs.filter((o) => o.script.isPublicKeyHashOut())[0].satoshis).to.be.greaterThan(
      1000
    )

    // explicit changeAddress wins
    const toCarol = await newManager(alice.toWIF()).transfer({
      ...(await transferArgs()),
      changeAddress: carolAddr.toString(),
    })
    verifyAllInputs(toCarol.tx, api.txMap)
    expect(p2pkhOutputAddresses(toCarol.tx)).to.deep.equal([carolAddr.toString()])

    // a manager without purse can transfer when the sender key and fee utxos are supplied
    const noPurse = await newManager().transfer(await transferArgs())
    verifyAllInputs(noPurse.tx, api.txMap)
    expect(p2pkhOutputAddresses(noPurse.tx)).to.deep.equal([bobAddr.toString()])
  })

  it('legacy sell() forwards the seller key and change address to the transfer tx', async () => {
    const api = new InMemoryApi(network)
    const seller = random(231, 20_000_000, api)
    const buyer = random(232, 1_000_000, api)
    const sellerAddr = seller.toAddress(network)
    const buyerAddr = buyer.toAddress(network)
    const sellerWif = seller.toWIF()

    const issuerMgr = new NftManager({ purse: sellerWif, network, apiTarget: 0 as any, feeb: 1 })
    ;(issuerMgr as any)._api = api
    const genRes = await issuerMgr.genesis({ totalSupply: '1' })
    const mintRes = await issuerMgr.mint({
      sensibleId: genRes.sensibleId,
      metaTxId: '11'.repeat(32),
      metaOutputIndex: 0,
      receiverAddress: sellerAddr,
    })
    const nftScript = mintRes.tx.outputs[1].script

    // the legacy sell path is v2-only and needs v2 chain state, so stub the lookups and
    // capture what createSellTx hands to createTransferTx
    ;(api as any).getNonFungibleTokenUnspentDetail = async () => ({
      txId: mintRes.txid,
      outputIndex: 1,
      tokenAddress: sellerAddr.toString(),
    })
    ;(issuerMgr as any).pretreatNftUtxo = async () => ({
      txId: mintRes.txid,
      outputIndex: 1,
      satoshis: 2000,
      lockingScript: nftScript,
      preLockingScript: nftScript,
      nftAddress: sellerAddr,
    })
    let transferArgs: any
    ;(issuerMgr as any).createTransferTx = async (args: any) => {
      transferArgs = args
      return { txComposer: new TxComposer() }
    }

    await issuerMgr.sell({
      genesis: genRes.genesis,
      codehash: NftContractUtil.tokenCodeHash,
      tokenIndex: '0',
      sellerWif,
      price: 30000,
      changeAddress: buyerAddr.toString(),
      noBroadcast: true,
    })

    expect(transferArgs.changeAddress.toString()).to.equal(buyerAddr.toString())
    expect(transferArgs.senderPrivateKey.toWIF()).to.equal(sellerWif)
  })
})

describe('M-2 FtManager.burn fee utxo keys', () => {
  const network = API_NET.MAIN
  const burnAddr = new mvc.Address(BURN_ADDRESS, network)

  /** genesis -> mint 1000 to the holder -> holder sends 600 to the burn address */
  async function mintAndFundBurnAddress(api: InMemoryApi) {
    const issuerKey = mvc.PrivateKey.fromRandom(network)
    const holderKey = mvc.PrivateKey.fromRandom(network)
    api.addTx(makeFundingTx(issuerKey.toAddress(network), 50_000_000, 241))
    const ftManager = new FtManager({ network, purse: issuerKey.toWIF(), feeb: 1, debug: true })
    ;(ftManager as any)._api = api
    const genRes = await ftManager.genesis({ tokenName: 'B', tokenSymbol: 'B', decimalNum: 8 })
    await ftManager.mint({
      sensibleId: genRes.sensibleId,
      genesisWif: issuerKey.toWIF(),
      receiverAddress: holderKey.toAddress(network),
      tokenAmount: '1000',
    })
    // broadcast goes to the in-memory api, which the burn below reads the ft utxo from
    await ftManager.transfer({
      codehash: genRes.codehash,
      genesis: genRes.genesis,
      senderWif: holderKey.toWIF(),
      receivers: [{ address: burnAddr.toString(), amount: '600' }],
    })
    const burnUtxos = await api.getFungibleTokenUnspents(genRes.codehash, genRes.genesis, burnAddr.toString())
    expect(burnUtxos.length).to.equal(1)
    return { ftManager, genRes, burnUtxos }
  }

  it('burn() honours utxoPrivateKey for fee utxos without wif', async () => {
    const api = new InMemoryApi(network)
    const { ftManager, genRes, burnUtxos } = await mintAndFundBurnAddress(api)
    const payer = mvc.PrivateKey.fromRandom(network)
    api.addTx(makeFundingTx(payer.toAddress(network), 5_000_000, 242))
    const feeUtxos = (await api.getUnspents(payer.toAddress(network).toString())) as any[]
    expect(feeUtxos[0]).to.not.have.property('wif')

    // both transactions go to the in-memory api so the second one can be verified against the first
    const burnRes = await ftManager.burn({
      codehash: genRes.codehash,
      genesis: genRes.genesis,
      ftUtxos: burnUtxos,
      utxos: feeUtxos,
      utxoPrivateKey: payer.toWIF(),
    })
    verifyAllInputs(burnRes.routeCheckTx, api.txMap)
    verifyAllInputs(burnRes.tx, api.txMap)

    let caught: any
    try {
      await ftManager.burn({
        codehash: genRes.codehash,
        genesis: genRes.genesis,
        ftUtxos: burnUtxos,
        utxos: feeUtxos,
        noBroadcast: true,
      })
    } catch (e) {
      caught = e
    }
    expect(caught).to.be.instanceOf(CodeError)
    expect(caught.message).to.include('No private key detected')
  })

  it('burn() signs fee inputs from several addresses each with its own key', async () => {
    const api = new InMemoryApi(network)
    const { ftManager, genRes, burnUtxos } = await mintAndFundBurnAddress(api)
    const payerA = mvc.PrivateKey.fromRandom(network)
    const payerB = mvc.PrivateKey.fromRandom(network)
    api.addTx(makeFundingTx(payerA.toAddress(network), 5_000_000, 243))
    api.addTx(makeFundingTx(payerB.toAddress(network), 5_000_000, 244))
    const feeUtxos = [
      ...((await api.getUnspents(payerA.toAddress(network).toString())) as any[]).map((v) => ({
        ...v,
        wif: payerA.toWIF(),
      })),
      ...((await api.getUnspents(payerB.toAddress(network).toString())) as any[]).map((v) => ({
        ...v,
        wif: payerB.toWIF(),
      })),
    ]
    expect(feeUtxos.length).to.equal(2)

    const burnRes = await ftManager.burn({
      codehash: genRes.codehash,
      genesis: genRes.genesis,
      ftUtxos: burnUtxos,
      utxos: feeUtxos,
    })
    // the unlock check tx spends both payers, so each input must carry its own signature
    expect(burnRes.routeCheckTx.inputs.length).to.equal(2)
    verifyAllInputs(burnRes.routeCheckTx, api.txMap)
    verifyAllInputs(burnRes.tx, api.txMap)
  })
})

describe('MH-1 / L-3 decoder codehash whitelist', () => {
  const network = API_NET.MAIN

  /** OP_TRUE OP_RETURN <data> (or a plain OP_RETURN <data>) carrying the tail of a real token script */
  function forgedOutput(tail: Buffer, opReturnOnly: boolean) {
    const script = Buffer.concat([
      Buffer.from(opReturnOnly ? [0x6a, 0x4c, tail.length] : [0x51, 0x6a, 0x4c, tail.length]),
      tail,
    ])
    return new mvc.Transaction.Output({ script: mvc.Script.fromBuffer(script), satoshis: 0 })
  }

  it('TxDecoder only decodes outputs of known contracts as tokens', async () => {
    const api = new InMemoryApi(network)
    const issuer = mvc.PrivateKey.fromRandom(network)
    api.addTx(makeFundingTx(issuer.toAddress(network), 50_000_000, 251))
    const receiver = mvc.PrivateKey.fromRandom(network).toAddress(network)

    const ftManager = new FtManager({ network, purse: issuer.toWIF(), feeb: 1 })
    ;(ftManager as any)._api = api
    const ftGen = await ftManager.genesis({ tokenName: 'D', tokenSymbol: 'D', decimalNum: 8 })
    const ftMint = await ftManager.mint({
      sensibleId: ftGen.sensibleId,
      genesisWif: issuer.toWIF(),
      receiverAddress: receiver,
      tokenAmount: '1000',
    })
    const nftManager = new NftManager({ purse: issuer.toWIF(), network, apiTarget: 0 as any, feeb: 1 })
    ;(nftManager as any)._api = api
    // two in the supply, so the mint carries a continuation genesis at [0] and the NFT at [1]
    const nftGen = await nftManager.genesis({ totalSupply: '2' })
    const nftMint = await nftManager.mint({
      sensibleId: nftGen.sensibleId,
      metaTxId: '11'.repeat(32),
      metaOutputIndex: 0,
      receiverAddress: receiver,
    })

    // genuine outputs keep decoding
    expect(TxDecoder.decodeOutput(ftMint.tx.outputs[1], network).type).to.equal(OutputType.SENSIBLE_FT)
    expect(TxDecoder.decodeOutput(nftMint.tx.outputs[1], network).type).to.equal(OutputType.SENSIBLE_NFT)
    expect(TxDecoder.decodeOutput(ftMint.tx.outputs[0], network).type).to.equal(OutputType.SENSIBLE_FT) // genesis
    expect(TxDecoder.decodeOutput(nftGen.tx.outputs[0], network).type).to.equal(OutputType.SENSIBLE_NFT) // genesis

    // FT payload copied from the mint above with the amount pumped up (the audit's 174 byte sample)
    const ftScript = ftMint.tx.outputs[1].script.toBuffer()
    const ftTail = Buffer.from(ftScript.subarray(ftScript.length - 170))
    ftTail.writeUInt32LE(999999999, 170 - 89) // low half of the tokenAmount slot, the high half stays zero
    expect(hasProtoFlag(ftTail)).to.equal(true)
    expect(getProtoType(ftTail)).to.equal(PROTO_TYPE.FT)
    const ftForged = forgedOutput(ftTail, false)
    expect(ftForged.script.toBuffer().length).to.equal(174)
    // before the fix this decoded as an FT output worth 999999999 of the same token
    expect(TxDecoder.decodeOutput(ftForged, network).type).to.equal(OutputType.UNKNOWN)
    expect(FtManager.parseTokenScript(ftForged.script.toBuffer(), network)).to.equal(null)
    // a bare OP_RETURN carrying the same payload is not a token either
    expect(TxDecoder.decodeOutput(forgedOutput(ftTail, true), network).type).to.equal(OutputType.UNKNOWN)

    // same for NFT
    const nftScript = nftMint.tx.outputs[1].script.toBuffer()
    const nftTail = Buffer.from(nftScript.subarray(nftScript.length - 155))
    expect(getProtoType(nftTail)).to.equal(PROTO_TYPE.NFT)
    expect(TxDecoder.decodeOutput(forgedOutput(nftTail, false), network).type).to.equal(OutputType.UNKNOWN)
    expect(NftManager.parseTokenScript(forgedOutput(nftTail, false).script.toBuffer(), network)).to.equal(
      null
    )
  })

  it('the whitelists cover the frozen v3 contracts and the accepted legacy codehashes', () => {
    expect(getValidFtCodeHashArray()).to.include.members([
      FROZEN_FT_V3_CODEHASHES.tokenCodeHash,
      FROZEN_FT_V3_CODEHASHES.tokenGenesisCodeHash,
      '57344f46cc0d0c8dfea7af3300b1b3a0f4216c04',
    ])
    expect(getValidNftCodeHashArray()).to.include.members([
      FROZEN_NFT_V3_CODEHASHES.tokenCodeHash,
      FROZEN_NFT_V3_CODEHASHES.tokenGenesisCodeHash,
    ])
  })

  it('FtManager.parseTokenScript refuses a known codehash whose proto type is not FT', () => {
    const network = API_NET.MAIN
    const scriptBuf = ftTokenScript(new BN(1))
    expect(FtManager.parseTokenScript(scriptBuf, network)).to.not.equal(null)

    // a codehash shared with another proto type (the legacy e205939a... is on both whitelists)
    // must not turn an NFT typed output into an FT
    const nftTyped = Buffer.from(scriptBuf)
    nftTyped.writeUInt32LE(PROTO_TYPE.NFT, nftTyped.length - PROTO_TYPE_OFFSET)
    expect(getProtoType(nftTyped)).to.equal(PROTO_TYPE.NFT)
    expect(FtManager.parseTokenScript(nftTyped, network)).to.equal(null)
  })
})

describe('M-1 TxComposer.clearChangeOutput', () => {
  it('clearing twice never removes a business output', () => {
    const network = API_NET.MAIN
    const key = mvc.PrivateKey.fromRandom(network)
    const address = key.toAddress(network)
    const composer = new TxComposer()
    composer.appendP2PKHInput({ address, satoshis: 100_000, txId: '00'.repeat(31) + '31', outputIndex: 0 })
    const businessOutputIndex = composer.appendP2PKHOutput({ address, satoshis: 1000 })
    composer.appendChangeOutput(address, 1)
    expect(composer.changeOutputIndex).to.equal(1)

    // the change is cleared at the top of every unlock round, so this runs repeatedly
    composer.clearChangeOutput()
    composer.clearChangeOutput()

    expect(composer.changeOutputIndex).to.equal(-1)
    expect(composer.getTx().outputs.length).to.equal(1)
    expect(composer.getOutput(businessOutputIndex).satoshis).to.equal(1000)
  })
})

describe('L-5 TxComposer.deserialize', () => {
  it('restores the previous outputs from txPrevOutputs when the inputs carry none', () => {
    const network = API_NET.MAIN
    const key = mvc.PrivateKey.fromRandom(network)
    const address = key.toAddress(network)
    const composer = new TxComposer()
    composer.appendP2PKHInput({ address, satoshis: 1234, txId: '00'.repeat(31) + '41', outputIndex: 3 })
    composer.appendP2PKHOutput({ address, satoshis: 1000 })

    const roundTrip = TxComposer.deserialize(composer.serialize())
    expect(roundTrip.getInput(0).output.satoshis).to.equal(1234)

    // serialized data produced elsewhere may only provide txPrevOutputs
    const obj = JSON.parse(composer.serialize())
    delete obj.tx.inputs[0].output
    const fromPrevOutputs = TxComposer.deserialize(JSON.stringify(obj))
    expect(fromPrevOutputs.getInput(0).output.satoshis).to.equal(1234)
    expect(fromPrevOutputs.getInput(0).output.script.toAddress(network).toString()).to.equal(
      address.toString()
    )
    expect(fromPrevOutputs.getUnspentValue()).to.equal(234)
  })
})

describe('M-5 getLockingScriptFromPreimage', () => {
  it('returns the complete scriptCode for scripts of 32KB-64KB', () => {
    // 32989 bytes: the 0xfd length prefix is read as a negative int16 by the old code
    const contract = TokenTransferCheckFactory.getDummyInstance(TOKEN_TRANSFER_TYPE.IN_3_OUT_100, 3)
    const script = contract.lockingScript as mvc.Script
    const scriptBuf = script.toBuffer()
    expect(scriptBuf.length).to.be.greaterThan(0x8000)
    expect(scriptBuf.length).to.be.lessThan(0x10000)

    const network = API_NET.MAIN
    const address = mvc.PrivateKey.fromRandom(network).toAddress(network)
    const tx = new mvc.Transaction()
    tx.version = 10
    tx.addInput(
      new mvc.Transaction.Input({
        output: new mvc.Transaction.Output({ script, satoshis: 1000 }),
        prevTxId: '00'.repeat(31) + '51',
        outputIndex: 0,
        script: mvc.Script.empty(),
      })
    )
    tx.addOutput(
      new mvc.Transaction.Output({
        script: mvc.Script.buildPublicKeyHashOut(address),
        satoshis: 500,
      })
    )
    const preimage = (inputIndex: number) =>
      Buffer.from(toHex(getPreimage(tx, script, 1000, inputIndex, sighashType)), 'hex')
    expect(preimage(0)).to.be.instanceOf(Buffer)
    expect(TokenUtil.getLockingScriptFromPreimage(preimage(0))).to.deep.equal(scriptBuf)

    // the short forms keep working
    const shortScript = mvc.Script.buildPublicKeyHashOut(address)
    const shortTx = new mvc.Transaction()
    shortTx.addInput(
      new mvc.Transaction.Input({
        output: new mvc.Transaction.Output({ script: shortScript, satoshis: 1000 }),
        prevTxId: '00'.repeat(31) + '52',
        outputIndex: 0,
        script: mvc.Script.empty(),
      })
    )
    shortTx.addOutput(
      new mvc.Transaction.Output({ script: mvc.Script.buildPublicKeyHashOut(address), satoshis: 500 })
    )
    expect(
      TokenUtil.getLockingScriptFromPreimage(
        Buffer.from(toHex(getPreimage(shortTx, shortScript, 1000, 0, sighashType)), 'hex')
      )
    ).to.deep.equal(shortScript.toBuffer())
  })
})

describe('M-4 Wallet', () => {
  const network = API_NET.MAIN

  function fundedWallet(api: InMemoryApi, satoshis: number, nonce: number) {
    const wallet = new Wallet(mvc.PrivateKey.fromRandom(network).toWIF(), network, 1)
    ;(wallet as any).blockChainApi = api
    api.addTx(makeFundingTx(wallet.address, satoshis, nonce))
    return wallet
  }

  /** fee rate of a signed tx whose inputs spend outputs recorded in the api */
  function feeRateOf(txHex: string, api: InMemoryApi) {
    const tx = new mvc.Transaction(txHex)
    const inputAmount = tx.inputs.reduce(
      (pre, input) =>
        pre + api.txMap.get(input.prevTxId.toString('hex'))!.outputs[input.outputIndex].satoshis,
      0
    )
    const outputAmount = tx.outputs.reduce((pre, o) => pre + o.satoshis, 0)
    return (inputAmount - outputAmount) / tx.toBuffer().length
  }

  it('sendOpReturn pays for the whole multi part script and rejects an underfunded tx', async () => {
    // the audit's sample: 7 pushes with a 5000 byte payload, 7 bytes according to Script.getData()
    const parts = [Buffer.alloc(1, 1), 'proto', Buffer.alloc(5000, 2), 'a', 'b', 'c', 'd']
    const script = mvc.Script.buildSafeDataOut(parts)
    expect(script.getData().length).to.equal(7)
    expect(script.toBuffer().length).to.be.greaterThan(5000)

    // a 600 sat utxo used to be picked and produced a ~0.1 sat/B transaction without any error
    const poor = fundedWallet(new InMemoryApi(network), 600, 261)
    let caught: any
    try {
      await poor.sendOpReturn(parts, { noBroadcast: true })
    } catch (e) {
      caught = e
    }
    expect(caught).to.be.instanceOf(CodeError)
    expect(caught.code).to.equal(ErrCode.EC_INSUFFICIENT_MVC)

    const api = new InMemoryApi(network)
    const rich = fundedWallet(api, 20_000, 262)
    const res = await rich.sendOpReturn(parts, { noBroadcast: true })
    verifyAllInputs(new mvc.Transaction(res.txHex), api.txMap)
    expect(feeRateOf(res.txHex, api)).to.be.greaterThanOrEqual(1)
  })

  it('merge() stops paging when the api reports no flag, repeats a page, or runs out of pages', async () => {
    const api = new InMemoryApi(network)
    const wallet = fundedWallet(api, 20_000, 263)
    api.addTx(makeFundingTx(wallet.address, 20_000, 264))
    const all = await api.getUnspents(wallet.address.toString())
    expect(all.length).to.equal(2)

    // nothing is broadcast, so every variant below spends the same two utxos
    const mergeWith = async (getUnspents: (flag?: string) => any[]) => {
      ;(api as any).getUnspents = async (_address: string, flag?: string) => getUnspents(flag)
      const res = await wallet.merge({ noBroadcast: true })
      const tx = new mvc.Transaction(res.txHex)
      verifyAllInputs(tx, api.txMap)
      return tx
    }

    // no flag at all: the old loop re-requested the first page forever
    const noFlag = await mergeWith(() => all)
    expect(noFlag.inputs.length).to.equal(2)

    // an api that ignores the flag and answers with the same page again
    const repeated = await mergeWith(() => all.map((v) => ({ ...v, flag: 'same-page' })))
    expect(repeated.inputs.length).to.equal(2)

    // real cursor paging still walks every page
    let calls = 0
    const paged = await mergeWith((flag) => {
      calls++
      if (!flag) return all.slice(0, 1).map((v) => ({ ...v, flag: 'page-2' }))
      return flag === 'page-2' ? all.slice(1).map((v) => ({ ...v, flag: 'page-3' })) : []
    })
    expect(paged.inputs.length).to.equal(2)
    expect(calls).to.equal(3)
  })

  it('merge() keeps paging behind an inclusive cursor that repeats the last outpoint of a page', async () => {
    const api = new InMemoryApi(network)
    const wallet = fundedWallet(api, 20_000, 265)
    for (const nonce of [266, 267, 268]) api.addTx(makeFundingTx(wallet.address, 20_000, nonce))
    const all = await api.getUnspents(wallet.address.toString())
    expect(all.length).to.equal(4)

    // every page after the first starts with the last outpoint of the page before it
    const pages = [all.slice(0, 2), all.slice(1, 3), all.slice(2, 4), all.slice(3)]
    ;(api as any).getUnspents = async (_address: string, flag?: string) => {
      const page = flag ? pages[Number(flag)] : pages[0]
      const next = pages.indexOf(page) + 1
      return page.map((v) => ({ ...v, flag: next < pages.length ? String(next) : undefined }))
    }

    const res = await wallet.merge({ noBroadcast: true })
    const tx = new mvc.Transaction(res.txHex)
    verifyAllInputs(tx, api.txMap)
    expect(tx.inputs.length).to.equal(4)
  })
})

describe('M-7 api credentials', () => {
  it('redactHeaders masks credential bearing headers and leaves the request untouched', () => {
    const headers = {
      authorization: 'Bearer SECRET',
      'metasv-signature': 'SIG',
      'metasv-client-pubkey': 'PK',
      accept: 'application/json',
    }
    expect(redactHeaders(headers)).to.deep.equal({
      authorization: '***',
      'metasv-signature': '***',
      'metasv-client-pubkey': '***',
      accept: 'application/json',
    })
    expect(headers.authorization).to.equal('Bearer SECRET')
  })

  it('ServerNet reports the real status and body of a failed request without logging credentials', async () => {
    const nodeFetch = require('node-fetch')
    const originalFetch = nodeFetch.default
    const originalLog = console.log
    const logged: string[] = []
    console.log = (...args: any[]) => {
      logged.push(JSON.stringify(args))
    }
    try {
      nodeFetch.default = async () => ({
        status: 401,
        statusText: 'Unauthorized',
        text: async () => '{"code":401}',
      })
      let caught: any
      try {
        await ServerNet.httpGet('https://example.invalid/x', { a: 1 }, null, {
          headers: { authorization: 'Bearer SECRET_TOKEN', 'metasv-signature': 'SECRET_SIG' },
        })
      } catch (e) {
        caught = e
      }
      // the old message read res.statusCode / res.statusMessage and stringified res.json()
      expect(caught.message).to.include('statusCode:401')
      expect(caught.message).to.include('statusMessage:Unauthorized')
      expect(caught.message).to.include('body:{"code":401}')
      expect(caught.message).to.not.include('[object Promise]')
      expect(logged.join('\n')).to.not.include('SECRET_TOKEN')
      expect(logged.join('\n')).to.not.include('SECRET_SIG')
      expect(logged.join('\n')).to.include('***')
    } finally {
      nodeFetch.default = originalFetch
      console.log = originalLog
    }
  })

  it('METALET never sends credentials to metalet.space, and a custom serverBase serves every endpoint', async () => {
    const original = Net.httpGet
    const calls: { url: string; headers: any }[] = []
    Net.httpGet = (async (url: string, _params: any, config?: any) => {
      calls.push({ url, headers: (config && config.headers) || {} })
      if (url.includes('utxo-list')) {
        return { data: { list: [{ txid: 'aa'.repeat(32), outIndex: 0, value: 1000, height: 1, flag: 'f' }] } }
      }
      if (url.endsWith('/utxo')) {
        return [{ txid: 'bb'.repeat(32), outIndex: 1, value: 2000, height: 2, flag: 'f' }]
      }
      if (url.includes('/tx/')) {
        return url.includes('metalet.space') ? { data: { hex: 'abcd' } } : { hex: 'ef01' }
      }
      throw new Error('unexpected url ' + url)
    }) as any
    try {
      const metalet = new METALET(API_NET.MAIN)
      metalet.authorize({ authorization: 'SECRET_TOKEN' })

      // default: the public metalet.space api is still used, but without the bearer token
      expect(await metalet.getUnspents('addr', undefined)).to.deep.equal([
        { txId: 'aa'.repeat(32), outputIndex: 0, satoshis: 1000, address: 'addr', height: 1, flag: 'f' },
      ])
      expect(calls[0].url).to.equal(
        'https://www.metalet.space/wallet-api/v4/mvc/address/utxo-list?net=mainnet&address=addr'
      )
      expect(calls[0].headers).to.deep.equal({})
      expect(await metalet.getRawTxData('cc'.repeat(32))).to.equal('abcd')
      expect(calls[1].headers).to.deep.equal({})

      // custom serverBase: every endpoint, credentials included, stays on the configured host
      calls.length = 0
      const custom = new METALET(API_NET.MAIN, 'https://gw.example')
      custom.authorize({ authorization: 'SECRET_TOKEN' })
      expect((await custom.getUnspents('addr', undefined))[0].satoshis).to.equal(2000)
      expect(calls[0].url).to.equal('https://gw.example/address/addr/utxo')
      expect(calls[0].headers.authorization).to.equal('Bearer SECRET_TOKEN')
      expect(await custom.getRawTxData('cc'.repeat(32))).to.equal('ef01')
      expect(calls[1].url).to.equal(`https://gw.example/tx/${'cc'.repeat(32)}/raw`)
      expect(calls[1].headers.authorization).to.equal('Bearer SECRET_TOKEN')
    } finally {
      Net.httpGet = original
    }
  })

  it('CYBER3 and APIMVC only fall back to metalet.space when no serverBase is configured', async () => {
    const original = Net.httpGet
    const urls: string[] = []
    Net.httpGet = (async (url: string) => {
      urls.push(url)
      return url.includes('metalet.space') ? { data: { hex: 'abcd' } } : { hex: 'ef01' }
    }) as any
    try {
      for (const Target of [CYBER3, APIMVC]) {
        urls.length = 0
        expect(await new Target(API_NET.MAIN).getRawTxData('cc'.repeat(32))).to.equal('abcd')
        expect(urls[0]).to.include('https://www.metalet.space/wallet-api/v4/mvc/tx/raw')

        urls.length = 0
        expect(await new Target(API_NET.MAIN, 'https://gw.example').getRawTxData('cc'.repeat(32))).to.equal(
          'ef01'
        )
        expect(urls[0]).to.equal(`https://gw.example/tx/${'cc'.repeat(32)}/raw`)
      }
    } finally {
      Net.httpGet = original
    }
  })
})

describe('M-3 fee estimates and missing change output', () => {
  const network = API_NET.MAIN
  const shapeOf = (v: any) => ({
    txInputCount: v.satotxInfo.txInputsCount,
    txOutputCount: v.satotxInfo.txOutputsCount,
    prevTxOutputCount: v.prevTokenTx.outputs.length,
  })
  // sats taken from the purse by a two transaction flow: what the check tx spends minus the final change
  const consumedBy = (checkTx: mvc.Transaction, finalTx: mvc.Transaction, api: InMemoryApi) => {
    const spent = checkTx.inputs.reduce(
      (pre, input) =>
        pre + api.txMap.get(input.prevTxId.toString('hex'))!.outputs[input.outputIndex].satoshis,
      0
    )
    const change = finalTx.outputs
      .filter((o) => o.script.isPublicKeyHashOut())
      .reduce((pre, o) => pre + o.satoshis, 0)
    return spent - change
  }

  it('addRequiredChangeOutput reports an insufficient balance instead of returning -1', () => {
    const address = mvc.PrivateKey.fromRandom(network).toAddress(network)
    const composer = new TxComposer()
    composer.appendP2PKHOutput({ address, satoshis: 1000 }) // nothing funded: no change possible

    expect(() => addRequiredChangeOutput(composer, address, 1, 'transfer check')).to.throw(CodeError)
    try {
      addRequiredChangeOutput(composer, address, 1, 'transfer check')
    } catch (e) {
      expect((e as CodeError).code).to.equal(ErrCode.EC_INSUFFICIENT_MVC)
      expect((e as CodeError).message).to.include('transfer check transaction')
    }

    composer.appendP2PKHInput({ address, satoshis: 100_000, txId: '00'.repeat(31) + '61', outputIndex: 0 })
    expect(addRequiredChangeOutput(composer, address, 1, 'transfer check')).to.equal(1)
  })

  it('transfer and merge estimates cover the real cost without padding it', async () => {
    const api = new InMemoryApi(network)
    const issuer = mvc.PrivateKey.fromRandom(network)
    const holder = mvc.PrivateKey.fromRandom(network)
    const issuerAddr = issuer.toAddress(network)
    const holderAddr = holder.toAddress(network)
    api.addTx(makeFundingTx(issuerAddr, 50_000_000, 271))

    const issuerMgr = new FtManager({ network, purse: issuer.toWIF(), feeb: 1 })
    ;(issuerMgr as any)._api = api
    const holderMgr = new FtManager({ network, purse: holder.toWIF(), feeb: 1, debug: true })
    ;(holderMgr as any)._api = api
    const genRes = await issuerMgr.genesis({ tokenName: 'E', tokenSymbol: 'E', decimalNum: 8 })
    for (const amount of ['1000', '2000']) {
      await issuerMgr.mint({
        sensibleId: genRes.sensibleId,
        genesisWif: issuer.toWIF(),
        receiverAddress: holderAddr,
        tokenAmount: amount,
      })
    }

    // the estimate the managers make right before building, and the token inputs it was made for
    const internal: { fee: number; args: any }[] = []
    const original = (holderMgr as any)._calTransferEstimateFee.bind(holderMgr)
    ;(holderMgr as any)._calTransferEstimateFee = (args: any) => {
      const fee = original(args)
      internal.push({ fee, args })
      return fee
    }

    /** estimate first, then fund the purse with exactly that amount in a single utxo and transfer */
    const run = async (
      nonce: number,
      estimate: () => Promise<number>,
      transfer: (feeUtxo: {
        txId: string
        outputIndex: number
        satoshis: number
        wif: string
      }) => Promise<any>
    ) => {
      const estimated = await estimate()
      const funding = makeFundingTx(holderAddr, estimated, nonce)
      api.addTx(funding)
      const before = internal.length
      const res = await transfer({
        txId: funding.id,
        outputIndex: 0,
        satoshis: estimated,
        wif: holder.toWIF(),
      })
      verifyAllInputs(res.routeCheckTx, api.txMap)
      verifyAllInputs(res.tx, api.txMap)
      return { estimated, ...internal[before], routeCheckTx: res.routeCheckTx, tx: res.tx }
    }
    const token = { codehash: genRes.codehash, genesis: genRes.genesis }
    // the purse held exactly the estimate, so the transfer going through already proves it suffices;
    // what is left is how much it over-shot by
    const expectTightEstimate = (run: {
      estimated: number
      fee: number
      routeCheckTx: mvc.Transaction
      tx: mvc.Transaction
    }) => {
      const consumed = consumedBy(run.routeCheckTx, run.tx, api)
      expect(run.estimated).to.be.at.least(consumed)
      expect(run.fee).to.be.at.least(consumed)
      expect(run.estimated - consumed).to.be.at.most(1000)
    }

    const single = await run(
      272,
      () =>
        holderMgr.getTransferEstimateFee({
          ...token,
          senderWif: holder.toWIF(),
          receivers: [{ address: issuerAddr.toString(), amount: '1' }],
          opreturnData: 'memo',
          utxoMaxCount: 1,
        }),
      () =>
        holderMgr.transfer({
          ...token,
          senderWif: holder.toWIF(),
          receivers: [{ address: issuerAddr.toString(), amount: '1' }],
          opreturnData: 'memo',
        })
    )
    // token inputs, the fee input, the check input
    const tokenInputCount = single.tx.inputs.length - 2
    expect(tokenInputCount).to.equal(1)
    const realTokenUnlock = single.tx.inputs[0].script.toBuffer().length
    const realCheckUnlock = single.tx.inputs[single.tx.inputs.length - 1].script.toBuffer().length
    const checkContract = TokenTransferCheckFactory.getDummyInstance(single.args.tokenTransferType, 3)
    const estTokenUnlock = TokenFactory.calUnlockingScriptSize(
      checkContract,
      1,
      single.args.tokenInputArray.map(shapeOf),
      2
    )
    const estCheckUnlock = TokenTransferCheckFactory.calUnlockingScriptSize(
      single.args.tokenTransferType,
      1,
      single.args.tokenInputArray.map(shapeOf),
      2,
      'memo',
      3
    )
    // the old constants were 1000 bytes for both
    expect(realTokenUnlock).to.be.greaterThan(7000)
    expect(realCheckUnlock).to.be.greaterThan(3000)
    expect(estTokenUnlock).to.be.within(realTokenUnlock, realTokenUnlock + 400)
    expect(estCheckUnlock).to.be.within(realCheckUnlock, realCheckUnlock + 250)
    expectTightEstimate(single)

    const merged = await run(
      273,
      () => holderMgr.getMergeEstimateFee({ ...token, ownerWif: holder.toWIF(), utxoMaxCount: 1 }),
      // the change of the first transfer is left in the purse, so spend the new utxo explicitly
      (feeUtxo) => holderMgr.merge({ ...token, ownerWif: holder.toWIF(), utxos: [feeUtxo] })
    )
    // 999 change + 2000 merged into one utxo
    expect(merged.tx.inputs.length - 2).to.equal(2)
    expectTightEstimate(merged)
  })

  it('burn estimate covers the real cost', async () => {
    const api = new InMemoryApi(network)
    const issuer = mvc.PrivateKey.fromRandom(network)
    const holder = mvc.PrivateKey.fromRandom(network)
    const burner = mvc.PrivateKey.fromRandom(network)
    const holderAddr = holder.toAddress(network)
    const burnAddr = new mvc.Address(BURN_ADDRESS, network)
    api.addTx(makeFundingTx(issuer.toAddress(network), 50_000_000, 281))
    api.addTx(makeFundingTx(holderAddr, 1_000_000, 282))

    const issuerMgr = new FtManager({ network, purse: issuer.toWIF(), feeb: 1 })
    ;(issuerMgr as any)._api = api
    const holderMgr = new FtManager({ network, purse: holder.toWIF(), feeb: 1, debug: true })
    ;(holderMgr as any)._api = api
    const burnerMgr = new FtManager({ network, purse: burner.toWIF(), feeb: 1, debug: true })
    ;(burnerMgr as any)._api = api
    const genRes = await issuerMgr.genesis({ tokenName: 'E', tokenSymbol: 'E', decimalNum: 8 })
    const token = { codehash: genRes.codehash, genesis: genRes.genesis }
    await issuerMgr.mint({
      sensibleId: genRes.sensibleId,
      genesisWif: issuer.toWIF(),
      receiverAddress: holderAddr,
      tokenAmount: '1000',
    })
    await holderMgr.transfer({
      ...token,
      senderWif: holder.toWIF(),
      receivers: [{ address: burnAddr.toString(), amount: '1000' }],
    })
    const ftUtxos = await api.getFungibleTokenUnspents(genRes.codehash, genRes.genesis, burnAddr.toString())
    expect(ftUtxos.length).to.equal(1)

    // the estimate the manager makes right before building, made with the same prepared inputs
    const opreturnData = 'burn memo'
    const ftUtxoInfo = await (burnerMgr as any)._pretreatFtUtxos(ftUtxos, genRes.codehash, genRes.genesis)
    const tokenInputArray = await (burnerMgr as any).perfectFtUtxosInfo(ftUtxoInfo.ftUtxos, genRes.genesis)
    const estimate = (burnerMgr as any)._calBurnEstimateFee({
      p2pkhInputNum: 1,
      tokenInputArray,
      opreturnData,
      tokenUnlockType: TOKEN_UNLOCK_TYPE.IN_2_OUT_5,
      version: 3,
    })
    api.addTx(makeFundingTx(burner.toAddress(network), estimate, 283))

    const res = await burnerMgr.burn({ ...token, ftUtxos, opreturnData })
    verifyAllInputs(res.routeCheckTx, api.txMap)
    verifyAllInputs(res.tx, api.txMap)
    const consumed = consumedBy(res.routeCheckTx, res.tx, api)
    expect(estimate).to.be.at.least(consumed)
    expect(estimate - consumed).to.be.at.most(1200)

    const shapes = tokenInputArray.map(shapeOf)
    const realTokenUnlock = res.tx.inputs[0].script.toBuffer().length
    const realCheckUnlock = res.tx.inputs[res.tx.inputs.length - 1].script.toBuffer().length
    const checkContract = TokenUnlockContractCheckFactory.getDummyInstance(TOKEN_UNLOCK_TYPE.IN_2_OUT_5, 3)
    const estTokenUnlock = TokenFactory.calUnlockingScriptSize(
      checkContract,
      1,
      shapes,
      0,
      ftProto.OP_UNLOCK_FROM_CONTRACT
    )
    const estCheckUnlock = TokenUnlockContractCheckFactory.calUnlockingScriptSize(
      TOKEN_UNLOCK_TYPE.IN_2_OUT_5,
      1,
      shapes,
      1,
      opreturnData,
      3
    )
    expect(realTokenUnlock).to.be.greaterThan(8000)
    expect(estTokenUnlock).to.be.within(realTokenUnlock, realTokenUnlock + 400)
    expect(estCheckUnlock).to.be.within(realCheckUnlock, realCheckUnlock + 250)
  })
})

describe('L-4 / L-6 sizes and return values', () => {
  const network = API_NET.MAIN

  it('SizeTransaction sizes the varint of large scripts like the transaction serializer', () => {
    for (const scriptSize of [252, 253, 65535, 65536, 70000]) {
      // one data push of exactly scriptSize bytes: 0x10000 needed 5 varint bytes, not 4
      const dataLength = scriptSize - 5
      const header = Buffer.alloc(5)
      header[0] = 0x4e
      header.writeUInt32LE(dataLength, 1)
      const script = mvc.Script.fromBuffer(Buffer.concat([header, Buffer.alloc(dataLength, 1)]))
      expect(script.toBuffer().length).to.equal(scriptSize)

      const tx = new mvc.Transaction()
      tx.version = 10
      tx.addOutput(new mvc.Transaction.Output({ script, satoshis: 0 }))

      const stx = new SizeTransaction(1, new DustCalculator(300, null))
      stx.addOutput(scriptSize)
      expect(stx.getSize()).to.equal(tx.toBuffer().length)
    }
  })

  it('getNftSellList returns every ready listing, not just the first', async () => {
    const original = Net.httpGet
    Net.httpGet = (async () => [
      { tokenIndex: '1', txid: '11'.repeat(32), txIndex: 0, address: 'seller-a', price: 1000, isReady: true },
      { tokenIndex: '2', txid: '22'.repeat(32), txIndex: 0, address: 'seller-b', price: 2000, isReady: true },
      {
        tokenIndex: '3',
        txid: '33'.repeat(32),
        txIndex: 0,
        address: 'seller-c',
        price: 3000,
        isReady: false,
      },
    ]) as any
    try {
      const list = await new MVC(API_NET.MAIN).getNftSellList('aa'.repeat(20), 'bb'.repeat(20))
      expect(list.map((v) => v.tokenIndex)).to.deep.equal(['1', '2'])
    } finally {
      Net.httpGet = original
    }
  })

  it('NftManager tags a transferred nft input as BCP01_NFT and returns a txid string from a fee estimate', async () => {
    const api = new InMemoryApi(network)
    const issuer = mvc.PrivateKey.fromRandom(network)
    const receiver = mvc.PrivateKey.fromRandom(network).toAddress(network)
    api.addTx(makeFundingTx(issuer.toAddress(network), 20_000_000, 291))
    const manager = new NftManager({ purse: issuer.toWIF(), network, apiTarget: 0 as any, feeb: 1 })
    ;(manager as any)._api = api
    // two in the supply so that a genesis utxo is left for the fee estimate of a second mint
    const genRes = await manager.genesis({ totalSupply: '2' })
    const mintRes = await manager.mint({
      sensibleId: genRes.sensibleId,
      metaTxId: '11'.repeat(32),
      metaOutputIndex: 0,
    })

    const feeUtxos = (await api.getUnspents(issuer.toAddress(network).toString())).map((v: any) => ({
      ...v,
      wif: issuer.toWIF(),
    }))
    const { utxos, utxoPrivateKeys } = await prepareUtxos(
      (manager as any).purse,
      api as any,
      network,
      feeUtxos
    )
    const { txComposer } = await (manager as any).createTransferTx({
      utxos,
      utxoPrivateKeys,
      genesis: genRes.genesis,
      codehash: genRes.codehash,
      tokenIndex: mintRes.tokenIndex,
      senderPrivateKey: issuer,
      receiverAddress: receiver,
    })
    expect(txComposer.sigHashList[0]).to.include({ inputIndex: 0, contractType: CONTRACT_TYPE.BCP01_NFT })

    const feeInfo = await (manager as any).createMintTx({
      version: 3,
      genesisPrivateKey: issuer,
      utxos,
      utxoPrivateKeys,
      sensibleId: genRes.sensibleId,
      metaTxId: '11'.repeat(32),
      metaOutputIndex: 1,
      opreturnData: '',
      receiverAddress: receiver,
      changeAddress: issuer.toAddress(network),
      calcFee: true,
    })
    expect(feeInfo.txid).to.be.a('string')
    expect(feeInfo.fee).to.be.greaterThan(0)
  })
})

describe('L-2 genesis input index of a mint tx', () => {
  const network = API_NET.MAIN

  it('mint() proves the genesis input of the previous mint tx wherever it sits, not only at index 0', async () => {
    const api = new InMemoryApi(network)
    const issuer = mvc.PrivateKey.fromRandom(network)
    const receiver = mvc.PrivateKey.fromRandom(network).toAddress(network)
    api.addTx(makeFundingTx(issuer.toAddress(network), 50_000_000, 211))

    const ftManager = new FtManager({ network, purse: issuer.toWIF(), feeb: 1, debug: true })
    ;(ftManager as any)._api = api
    const { sensibleId, txid: genesisTxId } = await ftManager.genesis({
      tokenName: 'L2',
      tokenSymbol: 'L2',
      decimalNum: 8,
    })
    const mintArgs = { sensibleId, genesisWif: issuer.toWIF(), receiverAddress: receiver.toString() }

    // Mint tooling other than this SDK may pay the fee with inputs placed before the genesis input.
    // Compose such a first mint by adding the fee inputs ahead of the genesis input.
    const feeUtxos = (await api.getUnspents(issuer.toAddress(network).toString())).map((v: any) => ({
      ...v,
      wif: issuer.toWIF(),
    }))
    const realAddContractInput = txHelpers.addContractInput
    const realAddP2PKHInputs = txHelpers.addP2PKHInputs
    ;(txHelpers as any).addContractInput = (composer: TxComposer, utxo: any, address: string, type: any) => {
      realAddP2PKHInputs(composer, feeUtxos as any)
      return realAddContractInput(composer, utxo, address, type)
    }
    ;(txHelpers as any).addP2PKHInputs = (composer: TxComposer, utxos: any[]) => utxos.map((_, i) => i)
    let foreignMint: mvc.Transaction
    try {
      foreignMint = (await ftManager.mint({ ...mintArgs, tokenAmount: '1000', utxos: feeUtxos as any })).tx
    } finally {
      ;(txHelpers as any).addContractInput = realAddContractInput
      ;(txHelpers as any).addP2PKHInputs = realAddP2PKHInputs
    }
    expect(foreignMint.inputs.length).to.equal(2)
    expect(foreignMint.inputs[0].script.isPublicKeyHashIn()).to.equal(true)
    expect(foreignMint.inputs[1].prevTxId.toString('hex')).to.equal(genesisTxId)
    verifyAllInputs(foreignMint, api.txMap)

    // the reissued genesis was created by a tx whose genesis input sits at index 1
    const second = await ftManager.mint({ ...mintArgs, tokenAmount: '2000' })
    verifyAllInputs(second.tx, api.txMap)

    // a mint composed by the sdk keeps the genesis input first and keeps working the same way
    const third = await ftManager.mint({ ...mintArgs, tokenAmount: '3000' })
    verifyAllInputs(third.tx, api.txMap)
  })

  it('mint() tells its genesis input from genesis utxos of other tokens spent by the same tx', async () => {
    const api = new InMemoryApi(network)
    const issuer = mvc.PrivateKey.fromRandom(network)
    const receiver = mvc.PrivateKey.fromRandom(network).toAddress(network)
    api.addTx(makeFundingTx(issuer.toAddress(network), 200_000_000, 221))

    const ftManager = new FtManager({ network, purse: issuer.toWIF(), feeb: 1, debug: true })
    ;(ftManager as any)._api = api
    const genesis = (name: string) => ftManager.genesis({ tokenName: name, tokenSymbol: name, decimalNum: 8 })
    const tokenA = await genesis('TOKEN_A')
    const tokenB = await genesis('TOKEN_B')
    const mintArgs = (token: { sensibleId: string }, amount: string) => ({
      sensibleId: token.sensibleId,
      genesisWif: issuer.toWIF(),
      receiverAddress: receiver.toString(),
      tokenAmount: amount,
    })

    // the first genesis of token B and the unlock its own mint tx carries
    const mintB = (await ftManager.mint({ ...mintArgs(tokenB, '10'), noBroadcast: true })).tx
    const firstGenesisB = {
      txId: mintB.inputs[0].prevTxId.toString('hex'),
      outputIndex: mintB.inputs[0].outputIndex,
      lockingScript: mintB.inputs[0].output.script,
      satoshis: mintB.inputs[0].output.satoshis,
    }

    // Compose the mint of A with the first genesis of B spent ahead of it, then give that input
    // the unlock of B: it stands in for a tx of other tooling that mints two tokens at once
    const realAddContractInput = txHelpers.addContractInput
    ;(txHelpers as any).addContractInput = (composer: TxComposer, utxo: any, address: string, type: any) => {
      realAddContractInput(composer, firstGenesisB as any, address, type)
      return realAddContractInput(composer, utxo, address, type)
    }
    let mintA: mvc.Transaction
    try {
      mintA = (await ftManager.mint({ ...mintArgs(tokenA, '20'), noBroadcast: true })).tx
    } finally {
      ;(txHelpers as any).addContractInput = realAddContractInput
    }
    expect(mintA.inputs.length).to.equal(3)
    const foreignMint = new mvc.Transaction()
    foreignMint.version = mintA.version
    mintA.inputs.forEach((input, i) =>
      foreignMint.addInput(
        new mvc.Transaction.Input({
          prevTxId: input.prevTxId,
          outputIndex: input.outputIndex,
          script: i === 0 ? mintB.inputs[0].script : input.script,
          output: input.output,
        })
      )
    )
    mintA.outputs.forEach((o) =>
      foreignMint.addOutput(new mvc.Transaction.Output({ script: o.script, satoshis: o.satoshis }))
    )
    api.addTx(foreignMint)

    // input 0 spends the first genesis of B, input 1 the first genesis of A: A must pick index 1
    const located: number[] = []
    const prepare = (ftManager as any)._prepareMintUtxo.bind(ftManager)
    ;(ftManager as any)._prepareMintUtxo = async (args: any) => {
      const prepared = await prepare(args)
      located.push(prepared.genesisUtxo.satotxInfo.prevInputIndex)
      return prepared
    }
    const minted = await ftManager.mint(mintArgs(tokenA, '30'))
    expect(located).to.deep.equal([1])
    verifyAllInputs(minted.tx, api.txMap)
  })
})

describe('R-1 uint64 fields of the unlock check and nft sell data parts', () => {
  it('out of range amounts are rejected instead of shifting the fixed-width data part', () => {
    const address = mvc.PrivateKey.fromRandom(API_NET.MAIN).toAddress(API_NET.MAIN)
    const unlockCheckPart = (amount: BN) =>
      ftUnlockCheckProto.newDataPart({
        inputTokenIndexArray: [0],
        nSender: 1,
        receiverTokenAmountArray: [amount],
        receiverArray: [address],
        nReceivers: 1,
        tokenCodeHash: 'aa'.repeat(20),
        tokenID: 'bb'.repeat(20),
      })
    const sellPart = (field: 'tokenIndex' | 'satoshisPrice', value: BN) =>
      nftSellProto.newDataPart({
        codehash: 'aa'.repeat(20),
        genesis: 'bb'.repeat(20),
        tokenIndex: new BN(1),
        sellerAddress: '11'.repeat(20),
        satoshisPrice: new BN(1000),
        nftID: 'cc'.repeat(20),
        [field]: value,
      })

    // the uint64 maximum keeps the width of a small value, and anything beyond it is refused
    const staysFixedWidth = (build: (amount: BN) => Buffer, small: string) => {
      expect(build(new BN(UINT64_MAX)).length).to.equal(build(new BN(small)).length)
      expectInvalidArgument(() => build(new BN(UINT64_OVERFLOW)), 'uint64')
      expectInvalidArgument(() => build(new BN(-5)), 'uint64')
    }
    staysFixedWidth(unlockCheckPart, '1')
    staysFixedWidth((v) => sellPart('tokenIndex', v), '1')
    staysFixedWidth((v) => sellPart('satoshisPrice', v), '1000')

    const sellScript = sellPart('tokenIndex', new BN(UINT64_MAX))
    expect(nftSellProto.getTokenIndex(sellScript).toString(10)).to.equal(UINT64_MAX)
    expect(
      nftSellProto.getSatoshisPrice(sellPart('satoshisPrice', new BN(UINT64_MAX))).toString(10)
    ).to.equal(UINT64_MAX)
  })
})
