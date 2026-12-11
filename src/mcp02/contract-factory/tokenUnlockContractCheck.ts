import { ContractAdapter } from '../../common/ContractAdapter'
import { buildContractClass, Bytes, FunctionCall, SigHashPreimage, toHex } from '../../scryptlib'
import * as proto from '../contract-proto/tokenUnlockContractCheck.proto'
import { dummyCodehash } from '../../common/dummy'

export enum TOKEN_UNLOCK_TYPE {
  IN_2_OUT_5 = 1,
  IN_4_OUT_8,
  IN_8_OUT_12,
  IN_3_OUT_100,
  IN_20_OUT_5,
  UNSUPPORT,
}

const _tokenUnlockTypeInfos = [
  {
    type: TOKEN_UNLOCK_TYPE.IN_2_OUT_5,
    in: 2,
    out: 5,
    lockingScriptSize: 0,
    lockingScriptSizeV3: 0,
  },
  {
    type: TOKEN_UNLOCK_TYPE.IN_4_OUT_8,
    in: 4,
    out: 8,
    lockingScriptSize: 0,
    lockingScriptSizeV3: 0,
  },
  {
    type: TOKEN_UNLOCK_TYPE.IN_3_OUT_100,
    in: 3,
    out: 100,
    lockingScriptSize: 0,
    lockingScriptSizeV3: 0,
  },
  {
    type: TOKEN_UNLOCK_TYPE.IN_8_OUT_12,
    in: 8,
    out: 12,
    lockingScriptSize: 0,
    lockingScriptSizeV3: 0,
  },
  {
    type: TOKEN_UNLOCK_TYPE.IN_20_OUT_5,
    in: 20,
    out: 5,
    lockingScriptSize: 0,
    lockingScriptSizeV3: 0,
  },
]

function loadUnlockContractCheckDesc(unlockType: TOKEN_UNLOCK_TYPE, version: number) {
  if (version === 3) {
    switch (unlockType) {
      case TOKEN_UNLOCK_TYPE.IN_2_OUT_5:
        return require('../contract-desc/tokenUnlockContractCheck-v3_desc.json')
      case TOKEN_UNLOCK_TYPE.IN_4_OUT_8:
        return require('../contract-desc/tokenUnlockContractCheck-v3_4To8_desc.json')
      case TOKEN_UNLOCK_TYPE.IN_8_OUT_12:
        return require('../contract-desc/tokenUnlockContractCheck-v3_8To12_desc.json')
      case TOKEN_UNLOCK_TYPE.IN_3_OUT_100:
        return require('../contract-desc/tokenUnlockContractCheck-v3_3To100_desc.json')
      case TOKEN_UNLOCK_TYPE.IN_20_OUT_5:
        return require('../contract-desc/tokenUnlockContractCheck-v3_20To5_desc.json')
      default:
        throw 'invalid unlockType'
    }
  }

  switch (unlockType) {
    case TOKEN_UNLOCK_TYPE.IN_2_OUT_5:
      return require('../contract-desc/tokenUnlockContractCheck_desc.json')
    case TOKEN_UNLOCK_TYPE.IN_4_OUT_8:
      return require('../contract-desc/tokenUnlockContractCheck_4To8_desc.json')
    case TOKEN_UNLOCK_TYPE.IN_8_OUT_12:
      return require('../contract-desc/tokenUnlockContractCheck_8To12_desc.json')
    case TOKEN_UNLOCK_TYPE.IN_3_OUT_100:
      return require('../contract-desc/tokenUnlockContractCheck_3To100_desc.json')
    case TOKEN_UNLOCK_TYPE.IN_20_OUT_5:
      return require('../contract-desc/tokenUnlockContractCheck_20To5_desc.json')
    default:
      throw 'invalid unlockType'
  }
}

export class TokenUnlockContractCheck extends ContractAdapter {
  constuctParams: {
    unlockType: TOKEN_UNLOCK_TYPE
    version?: number
  }
  public readonly version: number
  private _formatedDataPart: proto.FormatedDataPart

  constructor(constuctParams: { unlockType: TOKEN_UNLOCK_TYPE; version?: number }) {
    const version = constuctParams.version ?? 2
    let desc = loadUnlockContractCheckDesc(constuctParams.unlockType, version)

    let ClassObj = buildContractClass(desc)
    let contract = new ClassObj()
    super(contract)

    this.constuctParams = { unlockType: constuctParams.unlockType, version }
    this.version = version
    this._formatedDataPart = {}
  }

  clone() {
    let contract = new TokenUnlockContractCheck(this.constuctParams)
    contract.setFormatedDataPart(this.getFormatedDataPart())
    return contract
  }

  public setFormatedDataPart(dataPart: proto.FormatedDataPart): void {
    this._formatedDataPart = Object.assign({}, this._formatedDataPart, dataPart)
    super.setDataPart(toHex(proto.newDataPart(this._formatedDataPart)))
  }

  public getFormatedDataPart() {
    return this._formatedDataPart
  }

  public unlock({
    txPreimage,
    prevouts,
    tokenScript,
    tokenTxHeaderArray,
    tokenTxHashProofArray,
    tokenSatoshiBytesArray,
    inputTokenAddressArray,
    inputTokenAmountArray,
    nOutputs,
    tokenOutputIndexArray,
    tokenOutputSatoshis,
    otherOutputArray,
  }: {
    txPreimage: SigHashPreimage
    prevouts: Bytes
    tokenScript: Bytes
    tokenTxHeaderArray: Bytes
    tokenTxHashProofArray: Bytes
    tokenSatoshiBytesArray: Bytes
    inputTokenAddressArray: Bytes
    inputTokenAmountArray: Bytes
    nOutputs: number
    tokenOutputIndexArray: Bytes
    tokenOutputSatoshis: number
    otherOutputArray: Bytes
  }) {
    return this._contract.unlock(
      txPreimage,
      prevouts,
      tokenScript,
      tokenTxHeaderArray,
      tokenTxHashProofArray,
      tokenSatoshiBytesArray,
      inputTokenAddressArray,
      inputTokenAmountArray,
      nOutputs,
      tokenOutputIndexArray,
      tokenOutputSatoshis,
      otherOutputArray
    ) as FunctionCall
  }
}

export class TokenUnlockContractCheckFactory {
  public static tokenUnlockTypeInfos: {
    type: TOKEN_UNLOCK_TYPE
    in: number
    out: number
    lockingScriptSize: number
    lockingScriptSizeV3: number
  }[] = _tokenUnlockTypeInfos

  /**
   * Maps TOKEN_UNLOCK_TYPE to the exact slot index inside Token.unlockContractCodeHashArray:
   *   0: IN_2_OUT_5, 1: IN_4_OUT_8, 2: IN_8_OUT_12, 3: IN_20_OUT_5, 4: IN_3_OUT_100
   * Note: TOKEN_UNLOCK_TYPE enum numbers invert 3To100 (4) and 20To5 (5), so never use `unlockType - 1`.
   */
  public static getHashIndex(unlockType: TOKEN_UNLOCK_TYPE): number {
    switch (unlockType) {
      case TOKEN_UNLOCK_TYPE.IN_2_OUT_5:
        return 0
      case TOKEN_UNLOCK_TYPE.IN_4_OUT_8:
        return 1
      case TOKEN_UNLOCK_TYPE.IN_8_OUT_12:
        return 2
      case TOKEN_UNLOCK_TYPE.IN_20_OUT_5:
        return 3
      case TOKEN_UNLOCK_TYPE.IN_3_OUT_100:
        return 4
      default:
        throw new Error(`Unsupported TOKEN_UNLOCK_TYPE: ${unlockType}`)
    }
  }

  public static getOptimumType(inCount: number, outCount: number) {
    if (inCount <= 2 && outCount <= 5) {
      return TOKEN_UNLOCK_TYPE.IN_2_OUT_5
    } else if (inCount <= 4 && outCount <= 8) {
      return TOKEN_UNLOCK_TYPE.IN_4_OUT_8
    } else if (inCount <= 8 && outCount <= 12) {
      return TOKEN_UNLOCK_TYPE.IN_8_OUT_12
    } else if (inCount <= 20 && outCount <= 5) {
      return TOKEN_UNLOCK_TYPE.IN_20_OUT_5
    } else if (inCount <= 3 && outCount <= 100) {
      return TOKEN_UNLOCK_TYPE.IN_3_OUT_100
    } else {
      return TOKEN_UNLOCK_TYPE.UNSUPPORT
    }
  }

  public static createContract(unlockType: TOKEN_UNLOCK_TYPE, version: number = 2) {
    return new TokenUnlockContractCheck({ unlockType, version })
  }

  public static getLockingScriptSize(unlockType: TOKEN_UNLOCK_TYPE, version: number = 2) {
    const info = this.tokenUnlockTypeInfos.find((v) => v.type == unlockType)
    return version === 3 ? info.lockingScriptSizeV3 : info.lockingScriptSize
  }

  public static calLockingScriptSize(unlockType: TOKEN_UNLOCK_TYPE, version: number = 2): number {
    let contract = this.getDummyInstance(unlockType, version)
    return contract.lockingScript.toBuffer().length
  }

  public static calUnlockingScriptSize(
    checkType: TOKEN_UNLOCK_TYPE,
    mvcInputLen: number,
    tokenInputLen: number,
    tokenOutputLen: number,
    opreturnData: any
  ): number {
    // todo finish this
    return 1000
  }

  public static getDummyInstance(unlockType: TOKEN_UNLOCK_TYPE, version: number = 2) {
    let v = this.tokenUnlockTypeInfos.find((v) => v.type == unlockType)
    let tokenInputArray = new Array(v.in).fill(0)

    let contract = this.createContract(v.type, version)
    contract.setFormatedDataPart({
      inputTokenIndexArray: tokenInputArray,
      tokenCodeHash: toHex(dummyCodehash),
      tokenID: toHex(dummyCodehash),
      receiverTokenAmountArray: [],
      receiverArray: [],
      nReceivers: 0,
      nSender: tokenInputArray.length,
    })
    return contract
  }
}
