import { Address, PrivateKey, Script, Transaction } from '../mvc'
import { CodeError, ErrCode } from '../common/error'
import { Api, API_NET, TxComposer } from '..'
import { CONTRACT_TYPE, sighashType } from '../common/utils'
import { ContractAdapter } from '../common/ContractAdapter'
import { DustCalculator } from '../common/DustCalculator'
import { NftGenesisFactory } from '../mcp01/contract-factory/nftGenesis'
import { ContractUtil as NftContractUtil } from '../mcp01/contractUtil'
import { TokenGenesisFactory } from '../mcp02/contract-factory/tokenGenesis'
import * as nftProto from '../mcp01/contract-proto/nft.proto'
import * as ftProto from '../mcp02/contract-proto/token.proto'
import * as mvc from '../mvc'

type Utxo = {
  txId: string
  outputIndex: number
  satoshis: number
  address: Address
}

type Purse = {
  privateKey: PrivateKey
  address: Address
}

// Private keys of utxos, aligned with the utxo order. A mix of utxos with and without wif is
// rejected because the keys would end up paired with the wrong inputs.
export function resolveUtxoPrivateKeys(utxos: { wif?: string }[]): PrivateKey[] {
  const privateKeys = utxos.map((utxo) =>
    utxo.wif ? mvc.PrivateKey.fromWIF(utxo.wif) : undefined
  )
  if (privateKeys.some((v) => v) && privateKeys.some((v) => !v)) {
    throw new CodeError(
      ErrCode.EC_INVALID_ARGUMENT,
      'wif should be provided for either all utxos or none of them, so that the private keys stay aligned with the utxos'
    )
  }
  return privateKeys.filter((v) => v)
}

export async function prepareUtxos(
  purse: Purse,
  api: Api,
  network: API_NET,
  utxosInput?: any[]
): Promise<{
  utxos: Utxo[]
  utxoPrivateKeys: PrivateKey[]
}> {
  let utxoPrivateKeys = []

  if (utxosInput) {
    const privateKeys = resolveUtxoPrivateKeys(utxosInput)

    return {
      //Copies so that the caller's utxos stay untouched
      utxos: utxosInput.map((utxo, index) => ({
        ...utxo,
        //Compatible with the old version, only wif is provided but no address is provided
        address: privateKeys[index] ? privateKeys[index].toAddress(network) : utxo.address,
      })),
      utxoPrivateKeys: privateKeys,
    }
  }

  const utxos: any[] = await api.getUnspents(purse.address.toString())
  utxos.forEach((utxo) => {
    utxoPrivateKeys.push(purse.privateKey)
    utxo.address = new Address(utxo.address, network)
  })

  if (utxos.length == 0) throw new CodeError(ErrCode.EC_INSUFFICIENT_MVC, 'Insufficient balance.')

  return { utxos, utxoPrivateKeys }
}

export function addP2PKHInputs(txComposer: TxComposer, utxos: Utxo[]) {
  const p2pkhInputIndexes = utxos.map((utxo) => {
    const inputIndex = txComposer.appendP2PKHInput(utxo)
    txComposer.addSigHashInfo({
      inputIndex,
      address: utxo.address.toString(),
      sighashType,
      contractType: CONTRACT_TYPE.P2PKH,
    })

    return inputIndex
  })

  return p2pkhInputIndexes
}

export function addContractInput(
  txComposer: TxComposer,
  contractUTxo: Utxo,
  address: string,
  contractType: CONTRACT_TYPE
) {
  const contractInputIndex = txComposer.appendInput(contractUTxo)
  txComposer.addSigHashInfo({
    inputIndex: contractInputIndex,
    address,
    sighashType,
    contractType,
  })

  return contractInputIndex
}

export function addContractOutput({
  txComposer,
  contract,
  lockingScript,
  dustCalculator,
}: {
  txComposer: TxComposer
  contract?: ContractAdapter
  lockingScript?: Script
  dustCalculator: DustCalculator
}) {
  if (!lockingScript) {
    lockingScript = contract.lockingScript
  }
  const contractSize = lockingScript.toBuffer().length
  const satoshis = dustCalculator.getDustThreshold(contractSize)

  return txComposer.appendOutput({
    lockingScript,
    satoshis,
  })
}

export function addOpreturnOutput(txComposer: TxComposer, opreturnData: any) {
  return txComposer.appendOpReturnOutput(opreturnData)
}

export function addChangeOutput(txComposer: TxComposer, changeAddress: Address, feeb) {
  return txComposer.appendChangeOutput(changeAddress, feeb)
}

/**
 * addChangeOutput for a transaction whose change output pays for a follow-up transaction.
 * Without a change output nothing is left to spend, so an insufficient balance is reported
 * instead of failing later on a missing output.
 */
export function addRequiredChangeOutput(
  txComposer: TxComposer,
  changeAddress: Address,
  feeb,
  txName: string
) {
  const changeOutputIndex = txComposer.appendChangeOutput(changeAddress, feeb)
  if (changeOutputIndex == -1) {
    throw new CodeError(
      ErrCode.EC_INSUFFICIENT_MVC,
      `Insufficient balance.The utxos cannot pay the fee of the ${txName} transaction, so no change is left for the transaction that follows it.`
    )
  }
  return changeOutputIndex
}

export function unlockP2PKHInputs(
  txComposer: TxComposer,
  inputIndexes: any[],
  utxoPrivateKeys: PrivateKey[]
) {
  inputIndexes.forEach((inputIndex) => {
    let privateKey = utxoPrivateKeys.splice(0, 1)[0]
    txComposer.unlockP2PKHInput(privateKey, inputIndex)
  })
}

export function checkFeeRate(txComposer: TxComposer, feeb) {
  let feeRate = txComposer.getFeeRate()
  if (feeRate < feeb) {
    throw new CodeError(
      ErrCode.EC_INSUFFICIENT_MVC,
      `Insufficient balance.The fee rate should not be less than ${feeb}, but in the end it is ${feeRate}.`
    )
  }
}

export async function getNftInfo({
  tokenIndex,
  codehash,
  genesis,
  api,
  network,
}: {
  tokenIndex: string
  codehash: string
  genesis: string
  api: Api
  network: API_NET
}) {
  let _res = await api.getNonFungibleTokenUnspentDetail(codehash, genesis, tokenIndex)
  let nftUtxo: any = {
    txId: _res.txId,
    outputIndex: _res.outputIndex,
    nftAddress: new Address(_res.tokenAddress, network),
  }

  return { nftUtxo }
}

// 获取最新的创世合约及tx信息
export async function getLatestGenesisInfo({
  sensibleId,
  api,
  address,
  type,
  version,
}: {
  sensibleId: string
  api: Api
  address: Address
  type: string
  version?: number
}) {
  const isNft = type === 'nft'
  const proto = isNft ? nftProto : ftProto
  let { genesisTxId, genesisOutputIndex } = parseSensibleId(sensibleId)

  let firstGenesisTxHex = await api.getRawTxData(genesisTxId)
  let firstGenesisTx = new Transaction(firstGenesisTxHex)
  let firstGenesisOutput = firstGenesisTx.outputs[genesisOutputIndex]
  if (!firstGenesisOutput) {
    throw new CodeError(ErrCode.EC_INVALID_ARGUMENT, `Invalid genesis output ${genesisTxId}:${genesisOutputIndex}`)
  }

  let resolvedVersion = version
  if (isNft) {
    const firstGenesisCodeHash = nftProto.getQueryCodehash(firstGenesisOutput.script.toBuffer())
    if (firstGenesisCodeHash !== NftContractUtil.tokenGenesisCodeHashV3) {
      throw new CodeError(
        ErrCode.EC_INVALID_ARGUMENT,
        `Legacy MCP01 NFT genesis UTXO (${firstGenesisCodeHash}) is retired; minting is restricted to NFT v3 (${NftContractUtil.tokenGenesisCodeHashV3}).`
      )
    }
    if (version !== undefined && version !== 3) {
      throw new CodeError(
        ErrCode.EC_INVALID_ARGUMENT,
        `Legacy MCP01 NFT v1/v2 minting is retired. Only NFT v3 (version = 3) is allowed.`
      )
    }
    resolvedVersion = 3
  } else if (resolvedVersion === undefined) {
    resolvedVersion = 2
  }

  const factory = isNft ? NftGenesisFactory : TokenGenesisFactory
  let genesisContract = factory.createContract(resolvedVersion)

  let genesisUtxo = await getLatestGenesisUtxo(
    proto,
    genesisContract.getCodeHash(),
    genesisTxId,
    genesisOutputIndex,
    api,
    address,
    type,
    firstGenesisTx
  )

  if (!genesisUtxo) {
    throw new CodeError(ErrCode.EC_FIXED_TOKEN_SUPPLY, 'token supply is fixed')
  }
  let txHex =
    genesisUtxo.txId === genesisTxId ? firstGenesisTxHex : await api.getRawTxData(genesisUtxo.txId)
  const tx = new Transaction(txHex)

  let output = tx.outputs[genesisUtxo.outputIndex]
  genesisUtxo.satoshis = output.satoshis
  genesisUtxo.lockingScript = output.script
  genesisContract.setFormatedDataPartFromLockingScript(genesisUtxo.lockingScript)

  if (isNft && resolvedVersion === 3 && genesisContract.isFirstGenesis()) {
    genesisUtxo.satotxInfo = {
      txId: genesisUtxo.txId,
      outputIndex: genesisUtxo.outputIndex,
      txHex,
      preTxId: '',
      preOutputIndex: 0,
      preTxHex: '',
      prevInputIndex: 0,
      prevBatchCount: 0,
    }
  } else {
    let prevInputIndex = 0
    let preTxId = tx.inputs[prevInputIndex].prevTxId.toString('hex')
    let preOutputIndex = tx.inputs[prevInputIndex].outputIndex
    let preTxHex = await api.getRawTxData(preTxId)
    let prevBatchCount = 0

    if (isNft && resolvedVersion === 3) {
      let preTx = new Transaction(preTxHex)
      let preOutScript = preTx.outputs[preOutputIndex] && preTx.outputs[preOutputIndex].script
      if (!preOutScript || nftProto.getQueryCodehash(preOutScript.toBuffer()) !== NftContractUtil.tokenGenesisCodeHashV3) {
        for (let i = 1; i < tx.inputs.length; i++) {
          const candTxId = tx.inputs[i].prevTxId.toString('hex')
          const candVout = tx.inputs[i].outputIndex
          const candHex = await api.getRawTxData(candTxId)
          const candTx = new Transaction(candHex)
          const candScript = candTx.outputs[candVout] && candTx.outputs[candVout].script
          if (candScript && nftProto.getQueryCodehash(candScript.toBuffer()) === NftContractUtil.tokenGenesisCodeHashV3) {
            prevInputIndex = i
            preTxId = candTxId
            preOutputIndex = candVout
            preTxHex = candHex
            preTx = candTx
            preOutScript = candScript
            break
          }
        }
      }
      if (!preOutScript || nftProto.getQueryCodehash(preOutScript.toBuffer()) !== NftContractUtil.tokenGenesisCodeHashV3) {
        throw new CodeError(ErrCode.EC_INNER_ERROR, 'Failed to locate parent NftGenesisV3 input')
      }
      const curTokenIndex = nftProto.getTokenIndex(output.script.toBuffer())
      const prevTokenIndex = nftProto.getTokenIndex(preOutScript.toBuffer())
      prevBatchCount = Number(curTokenIndex.sub(prevTokenIndex).toString(10))
    }

    genesisUtxo.satotxInfo = {
      txId: genesisUtxo.txId,
      outputIndex: genesisUtxo.outputIndex,
      txHex,
      preTxId,
      preOutputIndex,
      preTxHex,
      prevInputIndex,
      prevBatchCount,
    }
  }

  return {
    genesisContract,
    genesisTxId,
    genesisOutputIndex,
    genesisUtxo,
  }
}

async function getLatestGenesisUtxo(
  proto: any,
  codehash: string,
  genesisTxId: string,
  genesisOutputIndex: number,
  api: Api,
  address: Address,
  type: string,
  preloadedGenesisTx?: Transaction
): Promise<any> {
  // 使用创世txid从接口获取该创世tx内容
  let unspent: any
  let latestGenesisTx =
    preloadedGenesisTx || new Transaction(await api.getRawTxData(genesisTxId))

  // 重新构建该创世脚本
  let scriptBuffer = latestGenesisTx.outputs[genesisOutputIndex].script.toBuffer()
  let originGenesis = proto.getQueryGenesis(scriptBuffer)

  // 找回utxo
  let genesisUtxos
  if (type === 'nft') {
    genesisUtxos = await api.getNonFungibleTokenUnspents(
      codehash,
      originGenesis,
      address.toString()
    )
  } else {
    genesisUtxos = await api.getFungibleTokenUnspents(codehash, originGenesis, address.toString())
  }

  unspent = genesisUtxos.find((v) => v.txId == genesisTxId && v.outputIndex == genesisOutputIndex)

  if (!unspent) {
    let _dataPartObj = proto.parseDataPart(scriptBuffer)
    _dataPartObj.sensibleID = {
      txid: genesisTxId,
      index: genesisOutputIndex,
    }
    let newScriptBuf = proto.updateScript(scriptBuffer, _dataPartObj)

    let issueGenesis = proto.getQueryGenesis(newScriptBuf)
    let issueUtxos
    if (type === 'nft') {
      issueUtxos = await api.getNonFungibleTokenUnspents(codehash, issueGenesis, address.toString())
    } else {
      issueUtxos = await api.getFungibleTokenUnspents(codehash, issueGenesis, address.toString())
    }
    if (issueUtxos.length > 0) {
      unspent = issueUtxos[0]
    }
  }

  if (unspent) {
    return {
      txId: unspent.txId,
      outputIndex: unspent.outputIndex,
    }
  }
}

export function parseSensibleId(sensibleId: string) {
  let sensibleIDBuf = Buffer.from(sensibleId, 'hex')
  let genesisTxId = sensibleIDBuf.slice(0, 32).reverse().toString('hex')
  let genesisOutputIndex = sensibleIDBuf.readUIntLE(32, 4)

  return {
    genesisTxId,
    genesisOutputIndex,
  }
}
