import { expect } from 'chai'
import { FtManager, FtContractUtil, determineCodehashVersion, mvc, BN, API_NET } from '../../src'
import {
  TOKEN_UNLOCK_TYPE,
  TokenUnlockContractCheckFactory,
} from '../../src/mcp02/contract-factory/tokenUnlockContractCheck'
import { BURN_ADDRESS } from '../../src/mcp02/constants'
import { TokenGenesisFactory } from '../../src/mcp02/contract-factory/tokenGenesis'
import * as ftProto from '../../src/mcp02/contract-proto/token.proto'

const VERIFY_FLAGS =
  mvc.Script.Interpreter.SCRIPT_VERIFY_STRICTENC |
  mvc.Script.Interpreter.SCRIPT_VERIFY_DERSIG |
  mvc.Script.Interpreter.SCRIPT_VERIFY_LOW_S |
  mvc.Script.Interpreter.SCRIPT_VERIFY_MINIMALDATA |
  mvc.Script.Interpreter.SCRIPT_VERIFY_NULLFAIL |
  mvc.Script.Interpreter.SCRIPT_ENABLE_SIGHASH_FORKID |
  mvc.Script.Interpreter.SCRIPT_ENABLE_MAGNETIC_OPCODES |
  mvc.Script.Interpreter.SCRIPT_ENABLE_MONOLITH_OPCODES

/**
 * Verify EVERY input of a built MVC transaction using the real mvc.Script.Interpreter VM.
 */
function verifyAllInputs(tx: mvc.Transaction, txMap: Map<string, mvc.Transaction>) {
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

/**
 * In-memory mock API store so FtManager runs end-to-end with zero network calls
 * while every transaction is verified against the real MVC script interpreter.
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

  async getFungibleTokenUnspents(
    codehash: string,
    genesis: string,
    address: string,
    _size: number = 20
  ) {
    const out: any[] = []
    for (const [txId, tx] of this.txMap.entries()) {
      tx.outputs.forEach((o, outputIndex) => {
        if (this.spentSet.has(`${txId}:${outputIndex}`)) return
        const buf = o.script.toBuffer()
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
    // The real MVC API ignores `size` and returns all unspent token UTXOs.
    return out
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

describe('MCP02 FT v3 SDK & Backward Compatibility (Real MVC VM)', () => {
  const network = API_NET.MAIN
  const purseKey = mvc.PrivateKey.fromRandom(network)
  const purseWif = purseKey.toWIF()
  const purseAddr = purseKey.toAddress(network)

  const issuerKey = mvc.PrivateKey.fromRandom(network)
  const issuerWif = issuerKey.toWIF()
  const aliceKey = mvc.PrivateKey.fromRandom(network)
  const aliceWif = aliceKey.toWIF()
  const aliceAddr = aliceKey.toAddress(network)
  const bobKey = mvc.PrivateKey.fromRandom(network)
  const bobAddr = bobKey.toAddress(network)
  const burnAddr = new mvc.Address(BURN_ADDRESS, network)

  it('exposes exact R2-audited FT v3 codeHashes, version detection, and fixed TOKEN_UNLOCK_TYPE hashIndex mapping', () => {
    expect(FtContractUtil.tokenCodeHashV3).to.equal('f3bf58064d4a814149df16fea71d3f69c30460ee')
    expect(FtContractUtil.tokenGenesisCodeHashV3).to.equal(
      '838a83f775adfed0a133229d91e76d843db8fee0'
    )
    expect(FtContractUtil.transferCheckCodeHashArrayV3.map((b) => b.value)).to.deep.equal([
      'ffb6add42a61d3547a3865e81c292e8d8eb52411',
      'e1ff035979d47f61d56968e54db9e5fb440d2069',
      'b383039f733b1e2e5fd20289cd9517d64cba43b0',
      'dfb65bec12540ad02a1b808987fbc9c7dd2acade',
      '56522c06f3ab7654a4a7fbf60b0045f32cdd1c2a',
    ])
    expect(FtContractUtil.unlockContractCodeHashArrayV3.map((b) => b.value)).to.deep.equal([
      'ee6ff71d4769682d8f75e993e0bccb67aae30097',
      '88ba55653c7ae124d0e97d9d0bace80113aa4eed',
      'acec77afd75c44915082d8c43a04ec6389727187',
      'c8c90279cea508d6279ba81f70567dd78a17293d',
      '579bf91c1a328baf96b4236dcea656bdefa9d18a',
    ])

    expect(determineCodehashVersion(FtContractUtil.tokenCodeHashV3)).to.equal(3)
    expect(determineCodehashVersion(FtContractUtil.tokenGenesisCodeHashV3)).to.equal(3)
    expect(determineCodehashVersion(FtContractUtil.tokenCodeHash)).to.equal(2)
    expect(determineCodehashVersion('57344f46cc0d0c8dfea7af3300b1b3a0f4216c04')).to.equal(1)

    // [B-02] Verify TOKEN_UNLOCK_TYPE enum-to-array-slot mapping (IN_3_OUT_100=4 -> idx 4, IN_20_OUT_5=5 -> idx 3)
    expect(TokenUnlockContractCheckFactory.getHashIndex(TOKEN_UNLOCK_TYPE.IN_2_OUT_5)).to.equal(0)
    expect(TokenUnlockContractCheckFactory.getHashIndex(TOKEN_UNLOCK_TYPE.IN_4_OUT_8)).to.equal(1)
    expect(TokenUnlockContractCheckFactory.getHashIndex(TOKEN_UNLOCK_TYPE.IN_8_OUT_12)).to.equal(2)
    expect(TokenUnlockContractCheckFactory.getHashIndex(TOKEN_UNLOCK_TYPE.IN_20_OUT_5)).to.equal(3)
    expect(TokenUnlockContractCheckFactory.getHashIndex(TOKEN_UNLOCK_TYPE.IN_3_OUT_100)).to.equal(4)
  })

  it('runs full FT v3 lifecycle: genesis (default v3) -> mint #1 (17-digit supply) -> mint #2 (fixed) -> transfer -> burn (w/ & w/o opReturn) -> 9-input 20To5 burn', async () => {
    const api = new InMemoryApi(network)
    api.addTx(makeFundingTx(purseAddr, 50_000_000, 1))

    const ftManager = new FtManager({
      network,
      purse: purseWif,
      feeb: 1,
      debug: true,
    })
    ;(ftManager as any)._api = api

    // 1. Genesis (defaults to FT v3!)
    const genRes = await ftManager.genesis({
      tokenName: 'METAID',
      tokenSymbol: 'METAID',
      decimalNum: 8,
      genesisWif: issuerWif,
    })
    expect(genRes.codehash).to.equal(FtContractUtil.tokenCodeHashV3)
    verifyAllInputs(genRes.tx, api.txMap)

    // 2. Mint #1 (auto-detects v3 without passing version; 17-digit $METAID supply)
    const mint1Res = await ftManager.mint({
      sensibleId: genRes.sensibleId,
      genesisWif: issuerWif,
      receiverAddress: aliceAddr.toString(),
      tokenAmount: '173914872457404',
      allowIncreaseMints: true,
    })
    verifyAllInputs(mint1Res.tx, api.txMap)

    // 3. Mint #2 (2nd genesis hop + fixed supply termination allowIncreaseMints=false -> tests [A-05] & genesisSatoshis=0!)
    const mint2Res = await ftManager.mint({
      sensibleId: genRes.sensibleId,
      genesisWif: issuerWif,
      receiverAddress: aliceAddr.toString(),
      tokenAmount: '500000000',
      allowIncreaseMints: false,
    })
    verifyAllInputs(mint2Res.tx, api.txMap)

    // 4. Transfer spending BOTH mint #1 and mint #2 UTXOs -> bob + burnAddr + alice change + opreturnData
    const transferRes = await ftManager.transfer({
      codehash: genRes.codehash,
      genesis: genRes.genesis,
      senderWif: aliceWif,
      receivers: [
        { address: bobAddr.toString(), amount: '100000000000000' },
        { address: burnAddr.toString(), amount: '73914872457404' },
      ],
      opreturnData: 'ft-v3-transfer-memo',
    })
    verifyAllInputs(transferRes.routeCheckTx, api.txMap)
    verifyAllInputs(transferRes.tx, api.txMap)

    // 5. True on-chain burn of the BURN_ADDRESS UTXO WITH opreturnData (verifies 0 token outputs + otherOutputArray fix!)
    const burnUtxos = await api.getFungibleTokenUnspents(
      genRes.codehash,
      genRes.genesis,
      burnAddr.toString()
    )
    expect(burnUtxos.length).to.equal(1)
    expect(burnUtxos[0].tokenAmount).to.equal('73914872457404')

    const burnRes = await ftManager.burn({
      codehash: genRes.codehash,
      genesis: genRes.genesis,
      ftUtxos: burnUtxos,
      opreturnData: ['bridge-burn', 'order-001'],
    })
    verifyAllInputs(burnRes.routeCheckTx, api.txMap)
    verifyAllInputs(burnRes.tx, api.txMap)
    // Confirm ZERO FT outputs remain in the burn transaction
    const ftOutsInBurn = burnRes.tx.outputs.filter((o) =>
      Boolean(FtManager.parseTokenScript(o.script.toBuffer(), network))
    )
    expect(ftOutsInBurn.length).to.equal(0)

    // 6. Test [B-02]: Create 9 BURN_ADDRESS UTXOs so burn() selects TOKEN_UNLOCK_TYPE.IN_20_OUT_5 (enum=5, hashIndex=3!)
    const nineReceivers = Array.from({ length: 9 }, () => ({
      address: burnAddr.toString(),
      amount: '10000000',
    }))
    const splitRes = await ftManager.transfer({
      codehash: genRes.codehash,
      genesis: genRes.genesis,
      senderWif: aliceWif,
      receivers: nineReceivers,
    })
    verifyAllInputs(splitRes.routeCheckTx, api.txMap)
    verifyAllInputs(splitRes.tx, api.txMap)

    const nineBurnUtxos = await api.getFungibleTokenUnspents(
      genRes.codehash,
      genRes.genesis,
      burnAddr.toString(),
      20
    )
    expect(nineBurnUtxos.length).to.equal(9)

    const burn9Res = await ftManager.burn({
      codehash: genRes.codehash,
      genesis: genRes.genesis,
      ftUtxos: nineBurnUtxos,
    })
    verifyAllInputs(burn9Res.routeCheckTx, api.txMap)
    verifyAllInputs(burn9Res.tx, api.txMap)
    const remainingBurnUtxos = await api.getFungibleTokenUnspents(
      genRes.codehash,
      genRes.genesis,
      burnAddr.toString(),
      20
    )
    expect(remainingBurnUtxos.length).to.equal(0)

    // 7. Wallet flows on FT v3: getTransferEstimateFee, getMergeEstimateFee, merge(), totalMerge()
    const splitBobRes = await ftManager.transfer({
      codehash: genRes.codehash,
      genesis: genRes.genesis,
      senderWif: aliceWif,
      receivers: [
        { address: bobAddr.toString(), amount: '1000000' },
        { address: bobAddr.toString(), amount: '2000000' },
        { address: bobAddr.toString(), amount: '3000000' },
      ],
    })
    verifyAllInputs(splitBobRes.routeCheckTx, api.txMap)
    verifyAllInputs(splitBobRes.tx, api.txMap)

    const bobUtxosBefore = await api.getFungibleTokenUnspents(
      genRes.codehash,
      genRes.genesis,
      bobAddr.toString(),
      20
    )
    expect(bobUtxosBefore.length).to.equal(4) // 1 from step 4 + 3 from step 7

    const estTransferFee = await ftManager.getTransferEstimateFee({
      codehash: genRes.codehash,
      genesis: genRes.genesis,
      senderWif: bobKey.toWIF(),
      receivers: [{ address: aliceAddr.toString(), amount: '500000' }],
    })
    expect(estTransferFee).to.be.greaterThan(0)

    const estMergeFee = await ftManager.getMergeEstimateFee({
      codehash: genRes.codehash,
      genesis: genRes.genesis,
      ownerWif: bobKey.toWIF(),
    })
    expect(estMergeFee).to.be.greaterThan(0)

    const mergeRes = await ftManager.merge({
      codehash: genRes.codehash,
      genesis: genRes.genesis,
      ownerWif: bobKey.toWIF(),
    })
    verifyAllInputs(mergeRes.routeCheckTx, api.txMap)
    verifyAllInputs(mergeRes.tx, api.txMap)

    const bobUtxosAfter = await api.getFungibleTokenUnspents(
      genRes.codehash,
      genRes.genesis,
      bobAddr.toString(),
      20
    )
    expect(bobUtxosAfter.length).to.equal(1)
    expect(bobUtxosAfter[0].tokenAmount).to.equal('100000006000000')
  })

  it('blocks legacy FT v1/v2 genesis, mint, and issue (FT v3 only enforcement)', async () => {
    const api = new InMemoryApi(network)
    api.addTx(makeFundingTx(purseAddr, 50_000_000, 2))

    const ftManager = new FtManager({
      network,
      purse: purseWif,
      feeb: 1,
      debug: true,
    })
    ;(ftManager as any)._api = api

    // 1. genesis() must reject version 1 and version 2
    for (const legacyVer of [1, 2]) {
      let rejected = false
      try {
        await ftManager.genesis({
          version: legacyVer,
          tokenName: `LEGACY_V${legacyVer}`,
          tokenSymbol: `LV${legacyVer}`,
          decimalNum: 8,
          genesisWif: issuerWif,
        })
      } catch (e: any) {
        rejected = /retired|Only FT v3/i.test(String(e?.message || e))
      }
      expect(rejected, `expected genesis(version=${legacyVer}) to be rejected`).to.equal(true)
    }

    // 2. Synthesize an existing on-chain legacy v2 TokenGenesis UTXO
    const legacyGenesisContract = TokenGenesisFactory.createContract(2)
    legacyGenesisContract.setFormatedDataPart({
      tokenName: 'LEGACY_V2',
      tokenSymbol: 'LV2',
      decimalNum: 8,
      tokenAddress: issuerKey.toAddress(network).hashBuffer.toString('hex'),
    })
    const legacyGenesisTx = new mvc.Transaction()
    legacyGenesisTx.version = 10
    legacyGenesisTx.addInput(
      new mvc.Transaction.Input({
        prevTxId: '11'.repeat(32),
        outputIndex: 0,
        script: mvc.Script.empty(),
      }),
      mvc.Script.buildPublicKeyHashOut(purseAddr),
      10_000
    )
    legacyGenesisTx.addOutput(
      new mvc.Transaction.Output({
        script: legacyGenesisContract.lockingScript,
        satoshis: 1_000,
      })
    )
    api.addTx(legacyGenesisTx)

    const sensibleIdBuf = Buffer.concat([
      Buffer.from(legacyGenesisTx.id, 'hex').reverse(),
      Buffer.alloc(4),
    ])
    const legacySensibleId = sensibleIdBuf.toString('hex')

    // 3. mint() without explicit version must reject non-v3 genesis UTXO
    let mintAutoRejected = false
    try {
      await ftManager.mint({
        sensibleId: legacySensibleId,
        genesisWif: issuerWif,
        receiverAddress: aliceAddr.toString(),
        tokenAmount: '1000000000',
        allowIncreaseMints: false,
      })
    } catch (e: any) {
      mintAutoRejected = /retired|restricted to FT v3/i.test(String(e?.message || e))
    }
    expect(mintAutoRejected, 'expected mint() on legacy v2 genesis UTXO to be rejected').to.equal(true)

    // 4. mint() with explicit legacy version=2 must reject immediately
    let mintVer2Rejected = false
    try {
      await ftManager.mint({
        version: 2,
        sensibleId: legacySensibleId,
        genesisWif: issuerWif,
        receiverAddress: aliceAddr.toString(),
        tokenAmount: '1000000000',
        allowIncreaseMints: false,
      })
    } catch (e: any) {
      mintVer2Rejected = /retired|Only FT v3/i.test(String(e?.message || e))
    }
    expect(mintVer2Rejected, 'expected mint(version=2) to be rejected').to.equal(true)

    // 5. issue() with legacy codehash must reject immediately
    let issueRejected = false
    try {
      await ftManager.issue({
        genesis: '00'.repeat(20),
        codehash: FtContractUtil.tokenCodeHash,
        sensibleId: legacySensibleId,
        genesisWif: issuerWif,
        receiverAddress: aliceAddr.toString(),
        tokenAmount: '1000000000',
        allowIncreaseMints: false,
      })
    } catch (e: any) {
      issueRejected = /retired|Only FT v3/i.test(String(e?.message || e))
    }
    expect(issueRejected, 'expected issue() with legacy v2 codehash to be rejected').to.equal(true)
  })

  it('validates ALL receivers in checkParamReceivers (not only index 0) [Agent-A A-4]', async () => {
    const api = new InMemoryApi(network)
    api.addTx(makeFundingTx(purseAddr, 50_000_000, 3))
    const ftManager = new FtManager({
      network,
      purse: purseWif,
      feeb: 1,
      debug: true,
    })
    ;(ftManager as any)._api = api

    const genRes = await ftManager.genesis({
      tokenName: 'CHK_RCV',
      tokenSymbol: 'CRCV',
      decimalNum: 8,
      genesisWif: issuerWif,
    })
    await ftManager.mint({
      sensibleId: genRes.sensibleId,
      genesisWif: issuerWif,
      receiverAddress: aliceAddr.toString(),
      tokenAmount: '100000000',
      allowIncreaseMints: false,
    })

    // Index 1 has zero amount -> must reject!
    let zeroRejected = false
    try {
      await ftManager.transfer({
        codehash: genRes.codehash,
        genesis: genRes.genesis,
        senderWif: aliceWif,
        receivers: [
          { address: bobAddr.toString(), amount: '1000' },
          { address: aliceAddr.toString(), amount: '0' },
        ],
      })
    } catch (e) {
      zeroRejected = true
    }
    expect(zeroRejected).to.equal(true)

    // Index 1 has negative amount -> must reject!
    let negRejected = false
    try {
      await ftManager.transfer({
        codehash: genRes.codehash,
        genesis: genRes.genesis,
        senderWif: aliceWif,
        receivers: [
          { address: bobAddr.toString(), amount: '1000' },
          { address: aliceAddr.toString(), amount: '-500' },
        ],
      })
    } catch (e) {
      negRejected = true
    }
    expect(negRejected).to.equal(true)

    // Index 1 has missing address -> must reject!
    let nullAddrRejected = false
    try {
      await ftManager.transfer({
        codehash: genRes.codehash,
        genesis: genRes.genesis,
        senderWif: aliceWif,
        receivers: [
          { address: bobAddr.toString(), amount: '1000' },
          { address: null as any, amount: '500' },
        ],
      })
    } catch (e) {
      nullAddrRejected = true
    }
    expect(nullAddrRejected).to.equal(true)
  })

  it('prefers largest FT v3 UTXOs so a transfer stays within the 20-input limit', async () => {
    const api = new InMemoryApi(network)
    api.addTx(makeFundingTx(purseAddr, 50_000_000, 11))

    const ftManager = new FtManager({
      network,
      purse: purseWif,
      feeb: 1,
      debug: true,
    })
    ;(ftManager as any)._api = api

    const genRes = await ftManager.genesis({
      tokenName: 'BIGFIRST',
      tokenSymbol: 'BIG',
      decimalNum: 8,
      genesisWif: issuerWif,
    })
    await ftManager.mint({
      sensibleId: genRes.sensibleId,
      genesisWif: issuerWif,
      receiverAddress: aliceAddr.toString(),
      tokenAmount: '1000021',
      allowIncreaseMints: false,
    })

    // Create 21 small UTXOs first, then 2 large UTXOs that can cover the target transfer.
    const splitReceivers = [
      ...Array.from({ length: 21 }, () => ({ address: bobAddr.toString(), amount: '1' })),
      { address: bobAddr.toString(), amount: '500000' },
      { address: bobAddr.toString(), amount: '500000' },
    ]
    const splitRes = await ftManager.transfer({
      codehash: genRes.codehash,
      genesis: genRes.genesis,
      senderWif: aliceWif,
      receivers: splitReceivers,
    })
    verifyAllInputs(splitRes.routeCheckTx, api.txMap)
    verifyAllInputs(splitRes.tx, api.txMap)

    const bobUtxosBefore = await api.getFungibleTokenUnspents(
      genRes.codehash,
      genRes.genesis,
      bobAddr.toString(),
      100
    )
    expect(bobUtxosBefore).to.have.length(23)
    expect(bobUtxosBefore.slice(21).map((u) => u.tokenAmount)).to.deep.equal(['500000', '500000'])

    const largestFirstTransfer = await ftManager.transfer({
      codehash: genRes.codehash,
      genesis: genRes.genesis,
      senderWif: bobKey.toWIF(),
      receivers: [{ address: aliceAddr.toString(), amount: '1000000' }],
    })
    verifyAllInputs(largestFirstTransfer.routeCheckTx, api.txMap)
    verifyAllInputs(largestFirstTransfer.tx, api.txMap)

    const tokenInputs = largestFirstTransfer.tx.inputs.filter((input) => {
      const prevTx = api.txMap.get(input.prevTxId.toString('hex'))
      const prevOut = prevTx?.outputs[input.outputIndex]
      return prevOut
        ? Boolean(FtManager.parseTokenScript(prevOut.script.toBuffer(), network))
        : false
    })
    expect(tokenInputs).to.have.length(2)

    const tokenOutputs = largestFirstTransfer.tx.outputs
      .map((output) => FtManager.parseTokenScript(output.script.toBuffer(), network))
      .filter(Boolean)
    expect(tokenOutputs).to.have.length(1)
    expect(tokenOutputs[0]!.tokenAmount.toString(10)).to.equal('1000000')

    // If even the 20 largest UTXOs cannot cover the amount, the original limit error still applies.
    let tooManyRejected = false
    try {
      await ftManager.transfer({
        codehash: genRes.codehash,
        genesis: genRes.genesis,
        senderWif: bobKey.toWIF(),
        receivers: [{ address: aliceAddr.toString(), amount: '21' }],
      })
    } catch (e: any) {
      tooManyRejected = /Too many token-utxos/.test(String(e?.message || e))
    }
    expect(tooManyRejected).to.equal(true)
  })

  it('keeps explicit ftUtxos order and private key positions aligned for mixed wif inputs', async () => {
    const manager = new FtManager({ network, purse: purseWif, feeb: 1 })
    const aliceKey = new mvc.PrivateKey(aliceWif)
    const info = await (manager as any)._pretreatFtUtxos([
      {
        txId: '11'.repeat(32),
        outputIndex: 0,
        tokenAddress: aliceAddr.toString(),
        tokenAmount: '100',
        wif: aliceWif,
      },
      {
        txId: '22'.repeat(32),
        outputIndex: 0,
        tokenAddress: bobAddr.toString(),
        tokenAmount: '1000',
      },
    ])
    expect(info.ftUtxos.map((u) => u.tokenAmount.toString(10))).to.deep.equal(['100', '1000'])
    expect(info.ftUtxos[0].publicKey.toString()).to.equal(aliceKey.toPublicKey().toString())
    expect(info.ftUtxos[1].publicKey).to.equal(undefined)
    expect(info.ftUtxoPrivateKeys).to.have.length(2)
    expect(info.ftUtxoPrivateKeys[0].toWIF()).to.equal(aliceWif)
    expect(info.ftUtxoPrivateKeys[1]).to.equal(undefined)
  })

  it('avoids TokenTransferCheck output-boundary regressions with exact-sum selection', () => {
    const manager = new FtManager({ network, purse: purseWif, feeb: 1 })
    const makeUtxo = (amount: string) => ({ tokenAmount: new mvc.crypto.BN(amount) })
    const select = (utxos: any[], target: string, receiverCount: number) =>
      (manager as any)._selectTransferInputIndices(
        utxos,
        new mvc.crypto.BN(target),
        receiverCount
      )

    // 100 receivers: picking 1000 would create 101 outputs; pick exact 100 instead.
    expect(select([makeUtxo('1000'), makeUtxo('100')], '100', 100)).to.deep.equal([1])
    // 10 receivers: 30+30+30+20 creates 11 outputs; exact subset 30+30+30+10 has no change.
    expect(
      select(
        [makeUtxo('30'), makeUtxo('30'), makeUtxo('30'), makeUtxo('20'), makeUtxo('10')],
        '100',
        10
      )
    ).to.deep.equal([0, 1, 2, 4])
    // Normal single-receiver transfer still prefers the largest input.
    expect(select([makeUtxo('1'), makeUtxo('1'), makeUtxo('1000')], '2', 1)).to.deep.equal([2])

    // Equal-value duplicates must not exhaust the exact-sum search budget.
    const duplicates = [
      ...Array.from({ length: 30 }, () => makeUtxo('30')),
      ...Array.from({ length: 4 }, () => makeUtxo('25')),
    ]
    expect(select(duplicates, '100', 10)).to.deep.equal([30, 31, 32, 33])
  })

  it('preserves caller order and default change address for multi-address ftUtxos', async () => {
    const api = new InMemoryApi(network)
    api.addTx(makeFundingTx(purseAddr, 50_000_000, 21))
    const ftManager = new FtManager({
      network,
      purse: purseWif,
      feeb: 1,
      debug: true,
    })
    ;(ftManager as any)._api = api

    const genRes = await ftManager.genesis({
      tokenName: 'MULTIADDR',
      tokenSymbol: 'MAD',
      decimalNum: 8,
      genesisWif: issuerWif,
    })
    await ftManager.mint({
      sensibleId: genRes.sensibleId,
      genesisWif: issuerWif,
      receiverAddress: aliceAddr.toString(),
      tokenAmount: '1100',
      allowIncreaseMints: false,
    })
    await ftManager.transfer({
      codehash: genRes.codehash,
      genesis: genRes.genesis,
      senderWif: aliceWif,
      receivers: [{ address: bobAddr.toString(), amount: '1000' }],
    })

    const [aliceUtxo] = await api.getFungibleTokenUnspents(
      genRes.codehash,
      genRes.genesis,
      aliceAddr.toString(),
      100
    )
    const [bobUtxo] = await api.getFungibleTokenUnspents(
      genRes.codehash,
      genRes.genesis,
      bobAddr.toString(),
      100
    )
    expect(aliceUtxo.tokenAmount).to.equal('100')
    expect(bobUtxo.tokenAmount).to.equal('1000')

    const carolKey = mvc.PrivateKey.fromRandom(network)
    const carolAddr = carolKey.toAddress(network)
    const res = await ftManager.transfer({
      codehash: genRes.codehash,
      genesis: genRes.genesis,
      receivers: [{ address: carolAddr.toString(), amount: '50' }],
      ftUtxos: [
        { ...aliceUtxo, wif: aliceWif },
        { ...bobUtxo, wif: bobKey.toWIF() },
      ],
    })
    verifyAllInputs(res.routeCheckTx, api.txMap)
    verifyAllInputs(res.tx, api.txMap)

    const tokenOutputs = res.tx.outputs
      .map((output) => FtManager.parseTokenScript(output.script.toBuffer(), network))
      .filter(Boolean)
    const changeOutput = tokenOutputs.find(
      (output: any) => output.tokenAddress === aliceAddr.toString()
    )
    expect(changeOutput?.tokenAmount.toString(10)).to.equal('50')
    expect(tokenOutputs.some((output: any) => output.tokenAddress === bobAddr.toString())).to.equal(
      false
    )

    const tokenInputs = res.tx.inputs.filter((input) => {
      const prevTx = api.txMap.get(input.prevTxId.toString('hex'))
      const prevOut = prevTx?.outputs[input.outputIndex]
      return prevOut
        ? Boolean(FtManager.parseTokenScript(prevOut.script.toBuffer(), network))
        : false
    })
    expect(tokenInputs).to.have.length(1)

    const estimate = await ftManager.getTransferEstimateFee({
      codehash: genRes.codehash,
      genesis: genRes.genesis,
      receivers: [{ address: carolAddr.toString(), amount: '50' }],
      ftUtxos: [
        { ...aliceUtxo, wif: aliceWif },
        { ...bobUtxo, wif: bobKey.toWIF() },
      ],
    })
    expect(estimate).to.be.greaterThan(0)
  })
})
