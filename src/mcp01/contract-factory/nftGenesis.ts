import * as mvc from '../../mvc'
import { ContractAdapter } from '../../common/ContractAdapter'
import { PROTO_TYPE } from '../../common/protoheader'
import {
  buildContractClass,
  Bytes,
  FunctionCall,
  PubKey,
  Ripemd160,
  Sig,
  SigHashPreimage,
} from '../../scryptlib'
import * as nftProto from '../contract-proto/nft.proto'

const genesisTokenIDTxid = '0000000000000000000000000000000000000000000000000000000000000000'

function loadNftGenesisDesc(version: number) {
  if (version === 3) {
    return require('../contract-desc/nftGenesis-v3_desc.json')
  }
  return require('../contract-desc/nftGenesis_desc.json')
}

export class NftGenesis extends ContractAdapter {
  public readonly version: number
  private _formatedDataPart: nftProto.FormatedDataPart

  constructor(version: number = 2) {
    const desc = loadNftGenesisDesc(version)
    let GenesisContractClass = buildContractClass(desc)
    let contract = new GenesisContractClass()
    super(contract)
    this.version = version
    this._formatedDataPart = {}
  }

  clone() {
    let contract = new NftGenesis(this.version)
    contract.setFormatedDataPart(this.getFormatedDataPart())
    return contract
  }

  public setFormatedDataPart(dataPart: nftProto.FormatedDataPart) {
    this._formatedDataPart = Object.assign({}, this._formatedDataPart, dataPart)
    this._formatedDataPart.genesisHash = ''
    this._formatedDataPart.protoVersion = nftProto.PROTO_VERSION
    this._formatedDataPart.protoType = PROTO_TYPE.NFT

    const dataPartHex = nftProto.newDataPart(this._formatedDataPart).toString('hex')
    super.setDataPart(dataPartHex)
  }

  public getFormatedDataPart() {
    return this._formatedDataPart
  }

  public setFormatedDataPartFromLockingScript(script: mvc.Script) {
    let dataPart = nftProto.parseDataPart(script.toBuffer())
    this.setFormatedDataPart(dataPart)
  }

  public isFirstGenesis() {
    return this.getFormatedDataPart().sensibleID.txid == genesisTokenIDTxid
  }

  public unlock({
    txPreimage,

    // sig
    pubKey,
    sig,

    // GenesisTx Input Proof
    genesisTxHeader,
    prevInputIndex,
    genesisTxInputProof,

    // Prev GenesisTx Output Proof
    prevGenesisTxHeader,
    prevTxOutputHashProof,
    prevTxOutputSatoshiBytes,
    prevBatchCount = 0,

    // output
    nftScript,
    genesisSatoshis,
    nftSatoshis,
    changeAddress,
    changeSatoshis,
    opReturnScript,
  }: {
    txPreimage: SigHashPreimage
    pubKey: PubKey
    sig: Sig

    genesisTxHeader: Bytes
    prevInputIndex: number
    genesisTxInputProof: Bytes

    prevGenesisTxHeader: Bytes
    prevTxOutputHashProof: Bytes
    prevTxOutputSatoshiBytes: Bytes
    prevBatchCount?: number

    nftScript: Bytes
    genesisSatoshis: number
    nftSatoshis: number
    changeAddress: Ripemd160
    changeSatoshis: number
    opReturnScript: Bytes
  }) {
    if (this.version === 3) {
      return this._contract.unlock(
        txPreimage,
        pubKey,
        sig,

        genesisTxHeader,
        prevInputIndex,
        genesisTxInputProof,

        prevGenesisTxHeader,
        prevTxOutputHashProof,
        prevTxOutputSatoshiBytes,
        prevBatchCount,

        nftScript,
        genesisSatoshis,
        nftSatoshis,
        changeAddress,
        changeSatoshis,
        opReturnScript
      ) as FunctionCall
    }

    return this._contract.unlock(
      txPreimage,
      pubKey,
      sig,

      genesisTxHeader,
      prevInputIndex,
      genesisTxInputProof,

      prevGenesisTxHeader,
      prevTxOutputHashProof,
      prevTxOutputSatoshiBytes,

      nftScript,
      genesisSatoshis,
      nftSatoshis,
      changeAddress,
      changeSatoshis,
      opReturnScript
    ) as FunctionCall
  }

  public unlockBatch({
    txPreimage,

    // sig
    pubKey,
    sig,

    // GenesisTx Input Proof
    genesisTxHeader,
    prevInputIndex,
    genesisTxInputProof,

    // Prev GenesisTx Output Proof
    prevGenesisTxHeader,
    prevTxOutputHashProof,
    prevTxOutputSatoshiBytes,
    prevBatchCount = 0,

    // batch mint data
    nftTemplateScript,
    batchCount,
    receiverAddressArray,
    metaOutpointArray,
    genesisSatoshis,
    nftSatoshis,
    changeAddress,
    changeSatoshis,
    opReturnScript,
  }: {
    txPreimage: SigHashPreimage
    pubKey: PubKey
    sig: Sig

    genesisTxHeader: Bytes
    prevInputIndex: number
    genesisTxInputProof: Bytes

    prevGenesisTxHeader: Bytes
    prevTxOutputHashProof: Bytes
    prevTxOutputSatoshiBytes: Bytes
    prevBatchCount?: number

    nftTemplateScript: Bytes
    batchCount: number
    receiverAddressArray: Bytes
    metaOutpointArray: Bytes
    genesisSatoshis: number
    nftSatoshis: number
    changeAddress: Ripemd160
    changeSatoshis: number
    opReturnScript: Bytes
  }) {
    if (this.version !== 3) {
      throw new Error('unlockBatch is only supported on MCP01 NFT v3 (NftGenesisV3)')
    }
    return this._contract.unlockBatch(
      txPreimage,
      pubKey,
      sig,

      genesisTxHeader,
      prevInputIndex,
      genesisTxInputProof,

      prevGenesisTxHeader,
      prevTxOutputHashProof,
      prevTxOutputSatoshiBytes,
      prevBatchCount,

      nftTemplateScript,
      batchCount,
      receiverAddressArray,
      metaOutpointArray,
      genesisSatoshis,
      nftSatoshis,
      changeAddress,
      changeSatoshis,
      opReturnScript
    ) as FunctionCall
  }
}

export class NftGenesisFactory {
  public static lockingScriptSize: number
  public static lockingScriptSizeV3: number

  public static getLockingScriptSize(version: number = 2) {
    return version === 3 ? this.lockingScriptSizeV3 : this.lockingScriptSize
  }

  public static createContract(version: number = 2): NftGenesis {
    return new NftGenesis(version)
  }

  public static getDummyInstance(version: number = 2) {
    let contract = this.createContract(version)
    contract.setFormatedDataPart({})
    return contract
  }

  public static calLockingScriptSize(version: number = 2) {
    let contract = this.getDummyInstance(version)
    let size = contract.lockingScript.toBuffer().length
    return size
  }

  public static calUnlockingScriptSize(opreturnData) {
    return 10000
  }
}
