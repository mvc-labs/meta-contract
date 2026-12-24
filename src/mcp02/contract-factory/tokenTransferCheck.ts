import * as BN from '../../bn.js'
import * as mvc from '../../mvc'
import { ContractAdapter } from '../../common/ContractAdapter'
import { dummyAddress, dummyCodehash } from '../../common/dummy'
import {
  buildContractClass,
  Bytes,
  FunctionCall,
  Int,
  Ripemd160,
  SigHashPreimage,
  toHex,
} from '../../scryptlib'
import * as proto from '../contract-proto/tokenTransferCheck.proto'
import { TokenFactory } from './token'
import {
  TX_HEADER_LEN,
  TX_OUTPUT_PROOF_ENTRY_LEN,
  TokenInputShape,
  dataPartScriptCode,
  dummyPreimage,
  dummyPrevouts,
  sizedBytes,
  toTokenInputShapes,
} from './unlockingScriptSize'

export enum TOKEN_TRANSFER_TYPE {
  IN_3_OUT_3 = 1,
  IN_6_OUT_6,
  IN_10_OUT_10,
  IN_20_OUT_3,
  IN_3_OUT_100,
  UNSUPPORT,
}

let _tokenTransferTypeInfos = [
  {
    type: TOKEN_TRANSFER_TYPE.IN_3_OUT_3,
    in: 3,
    out: 3,
    lockingScriptSize: 0,
    lockingScriptSizeV3: 0,
  },
  {
    type: TOKEN_TRANSFER_TYPE.IN_6_OUT_6,
    in: 6,
    out: 6,
    lockingScriptSize: 0,
    lockingScriptSizeV3: 0,
  },
  {
    type: TOKEN_TRANSFER_TYPE.IN_10_OUT_10,
    in: 10,
    out: 10,
    lockingScriptSize: 0,
    lockingScriptSizeV3: 0,
  },
  {
    type: TOKEN_TRANSFER_TYPE.IN_20_OUT_3,
    in: 20,
    out: 3,
    lockingScriptSize: 0,
    lockingScriptSizeV3: 0,
  },
  {
    type: TOKEN_TRANSFER_TYPE.IN_3_OUT_100,
    in: 3,
    out: 100,
    lockingScriptSize: 0,
    lockingScriptSizeV3: 0,
  },
]

function loadTransferCheckDesc(checkType: TOKEN_TRANSFER_TYPE, version: number) {
  if (version === 3) {
    switch (checkType) {
      case TOKEN_TRANSFER_TYPE.IN_3_OUT_3:
        return require('../contract-desc/tokenTransferCheck-v3_desc.json')
      case TOKEN_TRANSFER_TYPE.IN_6_OUT_6:
        return require('../contract-desc/tokenTransferCheck-v3_6To6_desc.json')
      case TOKEN_TRANSFER_TYPE.IN_10_OUT_10:
        return require('../contract-desc/tokenTransferCheck-v3_10To10_desc.json')
      case TOKEN_TRANSFER_TYPE.IN_3_OUT_100:
        return require('../contract-desc/tokenTransferCheck-v3_3To100_desc.json')
      case TOKEN_TRANSFER_TYPE.IN_20_OUT_3:
        return require('../contract-desc/tokenTransferCheck-v3_20To3_desc.json')
      default:
        throw 'invalid checkType'
    }
  }

  switch (checkType) {
    case TOKEN_TRANSFER_TYPE.IN_3_OUT_3:
      return require('../contract-desc/tokenTransferCheck_desc.json')
    case TOKEN_TRANSFER_TYPE.IN_6_OUT_6:
      return require('../contract-desc/tokenTransferCheck_6To6_desc.json')
    case TOKEN_TRANSFER_TYPE.IN_10_OUT_10:
      return require('../contract-desc/tokenTransferCheck_10To10_desc.json')
    case TOKEN_TRANSFER_TYPE.IN_3_OUT_100:
      return require('../contract-desc/tokenTransferCheck_3To100_desc.json')
    case TOKEN_TRANSFER_TYPE.IN_20_OUT_3:
      return require('../contract-desc/tokenTransferCheck_20To3_desc.json')
    default:
      throw 'invalid checkType'
  }
}

export class TokenTransferCheck extends ContractAdapter {
  constuctParams: {
    checkType: TOKEN_TRANSFER_TYPE
    version?: number
  }
  public readonly version: number
  private _formatedDataPart: proto.FormatedDataPart

  constructor(constuctParams: { checkType: TOKEN_TRANSFER_TYPE; version?: number }) {
    const version = constuctParams.version ?? 2
    let desc = loadTransferCheckDesc(constuctParams.checkType, version)

    let ClassObj = buildContractClass(desc)
    let contract = new ClassObj()
    super(contract)

    this.constuctParams = { checkType: constuctParams.checkType, version }
    this.version = version
    this._formatedDataPart = {}
  }

  clone() {
    let contract = new TokenTransferCheck(this.constuctParams)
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

    tokenOutputSatoshis,

    changeSatoshis,
    changeAddress,
    opReturnScript,
  }: {
    txPreimage: SigHashPreimage
    prevouts: Bytes
    tokenScript: Bytes

    tokenTxHeaderArray: Bytes
    tokenTxHashProofArray: Bytes
    tokenSatoshiBytesArray: Bytes

    inputTokenAddressArray: Bytes
    inputTokenAmountArray: Bytes
    tokenOutputSatoshis: number

    changeSatoshis: Int
    changeAddress: Ripemd160
    opReturnScript: Bytes
  }) {
    return this._contract.unlock(
      txPreimage,
      prevouts,
      tokenScript,

      // token
      tokenTxHeaderArray,
      tokenTxHashProofArray,
      tokenSatoshiBytesArray,

      inputTokenAddressArray,
      inputTokenAmountArray,

      tokenOutputSatoshis,

      // same
      changeSatoshis,
      changeAddress,
      opReturnScript
    ) as FunctionCall
  }
}

export class TokenTransferCheckFactory {
  public static tokenTransferTypeInfos: {
    type: TOKEN_TRANSFER_TYPE
    in: number
    out: number
    lockingScriptSize: number
    lockingScriptSizeV3: number
  }[] = _tokenTransferTypeInfos

  public static getLockingScriptSize(checkType: TOKEN_TRANSFER_TYPE, version: number = 2) {
    const info = this.tokenTransferTypeInfos.find((v) => v.type == checkType)
    return version === 3 ? info.lockingScriptSizeV3 : info.lockingScriptSize
  }

  public static getOptimumType(inCount: number, outCount: number) {
    let typeInfo = this.tokenTransferTypeInfos.find((v) => inCount <= v.in && outCount <= v.out)
    if (!typeInfo) {
      return TOKEN_TRANSFER_TYPE.UNSUPPORT
    }
    return typeInfo.type
  }

  public static createContract(tokenTransferType: TOKEN_TRANSFER_TYPE, version: number = 2) {
    return new TokenTransferCheck({ checkType: tokenTransferType, version })
  }

  public static getDummyInstance(checkType: TOKEN_TRANSFER_TYPE, version: number = 2) {
    let v = this.tokenTransferTypeInfos.find((v) => v.type == checkType)
    let tokenInputArray = new Array(v.in).fill(0)
    let tokenOutputArray = new Array(v.out).fill({
      address: dummyAddress,
      tokenAmount: BN.Zero,
    })
    let contract = this.createContract(v.type, version)
    contract.setFormatedDataPart({
      nSenders: tokenInputArray.length,
      receiverTokenAmountArray: tokenOutputArray.map((v) => v.tokenAmount),

      receiverArray: tokenOutputArray.map((v) => v.address),
      nReceivers: tokenOutputArray.length,
      tokenCodeHash: toHex(dummyCodehash),
      tokenID: toHex(dummyCodehash),
    })
    return contract
  }

  public static calLockingScriptSize(checkType: TOKEN_TRANSFER_TYPE, version: number = 2): number {
    let contract = this.getDummyInstance(checkType, version)
    return contract.lockingScript.toBuffer().length
  }

  /**
   * Size of the unlocking script of the transfer check input of a transfer transaction.
   * The script is built from placeholder data of the real lengths, so it only depends on the
   * contract type, the token inputs, the fee inputs and the opreturn output.
   */
  public static calUnlockingScriptSize(
    checkType: TOKEN_TRANSFER_TYPE,
    bsvInputLen: number,
    tokenInputs: number | TokenInputShape[],
    tokenOutputLen: number,
    opreturnData: any,
    version: number = 2
  ): number {
    const contract = this.getDummyInstance(checkType, version)
    const shapes = toTokenInputShapes(tokenInputs)
    const tokenInputLen = shapes.length
    const opReturnScript = opreturnData ? mvc.Script.buildSafeDataOut(opreturnData).toHex() : ''
    const unlock = contract.unlock({
      txPreimage: dummyPreimage(contract.lockingScript, dataPartScriptCode(contract.lockingScript)),
      prevouts: dummyPrevouts(tokenInputLen + bsvInputLen + 1),
      tokenScript: sizedBytes(TokenFactory.getOutputScriptSize(version)),

      tokenTxHeaderArray: sizedBytes(TX_HEADER_LEN * tokenInputLen),
      // one output hash proof per token input, each behind its own length prefix
      tokenTxHashProofArray: sizedBytes(
        shapes.reduce((sum, shape) => sum + 4 + TX_OUTPUT_PROOF_ENTRY_LEN * shape.txOutputCount, 0)
      ),
      tokenSatoshiBytesArray: sizedBytes(8 * tokenInputLen),

      inputTokenAddressArray: sizedBytes(20 * tokenInputLen),
      inputTokenAmountArray: sizedBytes(8 * tokenInputLen),

      tokenOutputSatoshis: 1,

      changeSatoshis: new Int(0x7fffffff),
      changeAddress: new Ripemd160('00'.repeat(20)),
      opReturnScript: new Bytes(opReturnScript),
    })
    return unlock.toScript().toBuffer().length
  }
}
