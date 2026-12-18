import * as mvc from '../../mvc'
import { ContractAdapter } from '../../common/ContractAdapter'
import { dummyCodehash } from '../../common/dummy'
import {
  buildContractClass,
  Bytes,
  FunctionCall,
  SigHashPreimage,
  toHex,
} from '../../scryptlib'
import * as unlockProto from '../contract-proto/nftUnlockContractCheck.proto'

function loadNftUnlockContractCheckDesc(unlockType: NFT_UNLOCK_CONTRACT_TYPE, version: number) {
  if (version === 3) {
    switch (unlockType) {
      case NFT_UNLOCK_CONTRACT_TYPE.OUT_3:
        return require('../contract-desc/nftUnlockContractCheck-v3_desc.json')
      case NFT_UNLOCK_CONTRACT_TYPE.OUT_6:
        return require('../contract-desc/nftUnlockContractCheck-v3_6_desc.json')
      case NFT_UNLOCK_CONTRACT_TYPE.OUT_10:
        return require('../contract-desc/nftUnlockContractCheck-v3_10_desc.json')
      case NFT_UNLOCK_CONTRACT_TYPE.OUT_20:
        return require('../contract-desc/nftUnlockContractCheck-v3_20_desc.json')
      case NFT_UNLOCK_CONTRACT_TYPE.OUT_100:
        return require('../contract-desc/nftUnlockContractCheck-v3_100_desc.json')
      default:
        throw 'invalid checkType'
    }
  }
  switch (unlockType) {
    case NFT_UNLOCK_CONTRACT_TYPE.OUT_3:
      return require('../contract-desc/nftUnlockContractCheck_desc.json')
    case NFT_UNLOCK_CONTRACT_TYPE.OUT_6:
      return require('../contract-desc/nftUnlockContractCheck_6_desc.json')
    case NFT_UNLOCK_CONTRACT_TYPE.OUT_10:
      return require('../contract-desc/nftUnlockContractCheck_10_desc.json')
    case NFT_UNLOCK_CONTRACT_TYPE.OUT_20:
      return require('../contract-desc/nftUnlockContractCheck_20_desc.json')
    case NFT_UNLOCK_CONTRACT_TYPE.OUT_100:
      return require('../contract-desc/nftUnlockContractCheck_100_desc.json')
    default:
      throw 'invalid checkType'
  }
}

export class NftUnlockContractCheck extends ContractAdapter {
  constuctParams: { unlockType: NFT_UNLOCK_CONTRACT_TYPE }
  public readonly version: number
  private _formatedDataPart: unlockProto.FormatedDataPart

  constructor(constuctParams: { unlockType: NFT_UNLOCK_CONTRACT_TYPE }, version: number = 2) {
    const desc = loadNftUnlockContractCheckDesc(constuctParams.unlockType, version)
    const NftUnlockContractCheckClass = buildContractClass(desc)
    const unlockCheckContract = new NftUnlockContractCheckClass()
    super(unlockCheckContract)

    this.constuctParams = constuctParams
    this.version = version
  }

  clone() {
    let contract = new NftUnlockContractCheck(this.constuctParams, this.version)
    contract.setFormatedDataPart(this.getFormatedDataPart())
    return contract
  }

  public setFormatedDataPart(dataPart: unlockProto.FormatedDataPart) {
    this._formatedDataPart = Object.assign({}, this._formatedDataPart, dataPart)
    super.setDataPart(toHex(unlockProto.newDataPart(this._formatedDataPart)))
  }

  public getFormatedDataPart() {
    return this._formatedDataPart
  }

  public unlock({
    txPreimage,
    prevouts,

    nftInputIndex,
    nftScript,
    nftTxHeader,
    nftTxHashProof,
    nftSatoshiBytes,

    nOutputs,
    txNftOutputIndex,
    nftOutputAddress,
    nftOutputSatoshis,
    otherOutputArray,
  }: {
    txPreimage: SigHashPreimage
    prevouts: Bytes

    nftInputIndex: number
    nftScript: Bytes
    nftTxHeader: Bytes
    nftTxHashProof: Bytes
    nftSatoshiBytes: Bytes

    nOutputs: number
    txNftOutputIndex: number
    nftOutputAddress: Bytes
    nftOutputSatoshis: number
    otherOutputArray: Bytes
  }) {
    return this._contract.unlock(
      txPreimage,
      prevouts,

      // nft
      nftInputIndex,
      nftScript,
      nftTxHeader,
      nftTxHashProof,
      nftSatoshiBytes,

      // output
      nOutputs,
      txNftOutputIndex,
      nftOutputAddress,
      nftOutputSatoshis,
      otherOutputArray
    ) as FunctionCall
  }
}

export enum NFT_UNLOCK_CONTRACT_TYPE {
  OUT_3 = 1,
  OUT_6,
  OUT_10,
  OUT_20,
  OUT_100,
  UNSUPPORT,
}

let _unlockContractTypeInfos = [
  {
    type: NFT_UNLOCK_CONTRACT_TYPE.OUT_3,
    out: 3,
    lockingScriptSize: 0,
    lockingScriptSizeV3: 0,
  },
  {
    type: NFT_UNLOCK_CONTRACT_TYPE.OUT_6,
    out: 6,
    lockingScriptSize: 0,
    lockingScriptSizeV3: 0,
  },
  {
    type: NFT_UNLOCK_CONTRACT_TYPE.OUT_10,
    out: 10,
    lockingScriptSize: 0,
    lockingScriptSizeV3: 0,
  },
  {
    type: NFT_UNLOCK_CONTRACT_TYPE.OUT_20,
    out: 20,
    lockingScriptSize: 0,
    lockingScriptSizeV3: 0,
  },
  {
    type: NFT_UNLOCK_CONTRACT_TYPE.OUT_100,
    out: 100,
    lockingScriptSize: 0,
    lockingScriptSizeV3: 0,
  },
]

export class NftUnlockContractCheckFactory {
  public static unlockContractTypeInfos: {
    type: NFT_UNLOCK_CONTRACT_TYPE
    out: number
    lockingScriptSize: number
    lockingScriptSizeV3: number
  }[] = _unlockContractTypeInfos

  public static getLockingScriptSize(
    unlockType: NFT_UNLOCK_CONTRACT_TYPE,
    version: number = 2
  ) {
    const info = this.unlockContractTypeInfos.find((v) => v.type == unlockType)
    return version === 3 ? info.lockingScriptSizeV3 : info.lockingScriptSize
  }

  public static getOptimumType(outCount: number) {
    if (outCount <= 3) {
      return NFT_UNLOCK_CONTRACT_TYPE.OUT_3
    } else if (outCount <= 6) {
      return NFT_UNLOCK_CONTRACT_TYPE.OUT_6
    } else if (outCount <= 10) {
      return NFT_UNLOCK_CONTRACT_TYPE.OUT_10
    } else if (outCount <= 20) {
      return NFT_UNLOCK_CONTRACT_TYPE.OUT_20
    } else if (outCount <= 100) {
      return NFT_UNLOCK_CONTRACT_TYPE.OUT_100
    } else {
      return NFT_UNLOCK_CONTRACT_TYPE.UNSUPPORT
    }
  }

  public static createContract(
    unlockType: NFT_UNLOCK_CONTRACT_TYPE,
    version: number = 2
  ): NftUnlockContractCheck {
    return new NftUnlockContractCheck({ unlockType }, version)
  }

  public static getDummyInstance(unlockType: NFT_UNLOCK_CONTRACT_TYPE, version: number = 2) {
    let contract = this.createContract(unlockType, version)
    contract.setFormatedDataPart({
      nftID: dummyCodehash.toBuffer(),
      nftCodeHash: Buffer.from('0000000000000000000000000000000000000000', 'hex'),
    })
    return contract
  }

  public static calLockingScriptSize(
    unlockType: NFT_UNLOCK_CONTRACT_TYPE,
    version: number = 2
  ): number {
    let contract = this.getDummyInstance(unlockType, version)
    return (contract.lockingScript as mvc.Script).toBuffer().length
  }

  public static calUnlockingScriptSize(
    unlockType: NFT_UNLOCK_CONTRACT_TYPE,
    prevouts: Bytes,
    otherOutputArray: Bytes
  ): number {
    return 10000
  }
}
