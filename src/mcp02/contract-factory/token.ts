import * as BN from '../../bn.js'
import * as mvc from '../../mvc'
import { ContractAdapter } from '../../common/ContractAdapter'
import {
  dummyAddress,
  dummyPadding,
  dummyPayload,
  dummyPk,
  dummyRabinPubKey,
  dummyRabinPubKeyHashArray,
  dummySigBE,
  dummyTx,
  dummyTxId,
} from '../../common/dummy'
import { PROTO_TYPE } from '../../common/protoheader'
import * as TokenUtil from '../../common/tokenUtil'
import { PLACE_HOLDER_SIG } from '../../common/utils'
import {
  buildContractClass,
  Bytes,
  FunctionCall,
  getPreimage,
  Int,
  PubKey,
  Sig,
  SigHashPreimage,
  toHex,
} from '../../scryptlib'
import * as ftProto from '../contract-proto/token.proto'
import { ContractUtil } from '../contractUtil'

function loadTokenDesc(version: number) {
  if (version === 3) {
    return require('../contract-desc/token-v3_desc.json')
  }
  if (version === 2) {
    return require('../contract-desc/token-v2_desc.json')
  }
  return require('../contract-desc/token_desc.json')
}

export class Token extends ContractAdapter {
  private constuctParams: {
    transferCheckCodeHashArray: Bytes[]
    unlockContractCodeHashArray: Bytes[]
  }
  public readonly version: number
  private _formatedDataPart: ftProto.FormatedDataPart

  constructor(
    constuctParams: { transferCheckCodeHashArray: Bytes[]; unlockContractCodeHashArray: Bytes[] },
    version: number = 2
  ) {
    let desc = loadTokenDesc(version)
    let ClassObj = buildContractClass(desc)
    let contract = new ClassObj(
      constuctParams.transferCheckCodeHashArray,
      constuctParams.unlockContractCodeHashArray
    )
    super(contract)

    this.constuctParams = constuctParams
    this.version = version
    this._formatedDataPart = {}
  }

  static fromASM(asm: string, version: number = 2) {
    let desc = loadTokenDesc(version)
    let ClassObj = buildContractClass(desc)
    let contract = ClassObj.fromASM(asm)
    return contract
  }

  clone() {
    let contract = new Token(this.constuctParams, this.version)
    contract.setFormatedDataPart(this.getFormatedDataPart())
    return contract
  }

  public setFormatedDataPart(dataPart: ftProto.FormatedDataPart): void {
    this._formatedDataPart = Object.assign({}, this._formatedDataPart, dataPart)
    this._formatedDataPart.protoVersion = ftProto.PROTO_VERSION
    this._formatedDataPart.protoType = PROTO_TYPE.FT
    super.setDataPart(toHex(ftProto.newDataPart(this._formatedDataPart)))
  }

  public getFormatedDataPart() {
    return this._formatedDataPart
  }

  public unlock({
    txPreimage,
    prevouts,

    // token
    tokenInputIndex,
    prevTokenInputIndex,
    prevTokenAddress,
    prevTokenAmount,
    tokenTxHeader,
    tokenTxInputProof,
    prevTokenTxOutputProof,

    // contract
    contractInputIndex,
    contractTxOutputProof,
    contractScript,

    // unlockCheck
    amountCheckHashIndex,
    amountCheckInputIndex,
    amountCheckTxOutputProofInfo,
    amountCheckScript,

    // sig
    senderPubKey,
    senderSig,

    operation,
  }: {
    txPreimage: SigHashPreimage
    prevouts: Bytes
    tokenInputIndex: number
    amountCheckHashIndex: number
    amountCheckInputIndex: number
    amountCheckTxOutputProofInfo: Bytes
    amountCheckScript: Bytes
    prevTokenInputIndex: number
    prevTokenAddress: Bytes
    prevTokenAmount: BigInt
    tokenTxHeader: Bytes
    tokenTxInputProof: Bytes
    prevTokenTxOutputProof: Bytes
    senderPubKey?: PubKey // only transfer need
    senderSig?: Sig // only transfer need
    contractInputIndex: number
    contractTxOutputProof: Bytes
    contractScript?: Bytes // required by FT v3 OP_UNLOCK_FROM_CONTRACT (empty Bytes('') for OP_TRANSFER / burn)
    operation: ftProto.FT_OP_TYPE
  }) {
    if (operation != ftProto.FT_OP_TYPE.TRANSFER) {
      senderPubKey = new PubKey('00')
      senderSig = new Sig('00')
    }

    if (this.version === 3) {
      const resolvedContractScript = contractScript ?? new Bytes('')
      return this._contract.unlock(
        txPreimage,
        prevouts,

        // amountCheck
        tokenInputIndex,
        amountCheckHashIndex,
        amountCheckInputIndex,
        amountCheckTxOutputProofInfo,
        amountCheckScript,

        // token
        prevTokenInputIndex,
        prevTokenAddress,
        prevTokenAmount,
        tokenTxHeader,
        tokenTxInputProof,
        prevTokenTxOutputProof,

        // sig data
        senderPubKey,
        senderSig,

        // contract
        contractInputIndex,
        contractTxOutputProof,
        resolvedContractScript,

        // op
        operation
      ) as FunctionCall
    }

    return this._contract.unlock(
      txPreimage,
      prevouts,

      // amountCheck
      tokenInputIndex,
      amountCheckHashIndex,
      amountCheckInputIndex,
      amountCheckTxOutputProofInfo,
      amountCheckScript,

      // token
      prevTokenInputIndex,
      prevTokenAddress,
      prevTokenAmount,
      tokenTxHeader,
      tokenTxInputProof,
      prevTokenTxOutputProof,

      // sig data
      senderPubKey,
      senderSig,

      // contract
      contractInputIndex,
      contractTxOutputProof,

      // op
      operation
    ) as FunctionCall
  }

  public unlockOld({
    txPreimage,
    tokenInputIndex,
    prevouts,
    rabinMsg,
    rabinPaddingArray,
    rabinSigArray,
    rabinPubKeyIndexArray,
    rabinPubKeyVerifyArray,
    rabinPubKeyHashArray,
    checkInputIndex,
    checkScriptTx,
    nReceivers,
    prevTokenAddress,
    prevTokenAmount,
    senderPubKey,
    senderSig,
    lockContractInputIndex,
    lockContractTx,
    operation,
  }: {
    txPreimage: SigHashPreimage
    tokenInputIndex: number
    prevouts: Bytes
    rabinMsg: Bytes
    rabinPaddingArray: Bytes[]
    rabinSigArray: Int[]
    rabinPubKeyIndexArray: number[]
    rabinPubKeyVerifyArray: Int[]
    rabinPubKeyHashArray: Bytes
    checkInputIndex: number
    checkScriptTx: Bytes
    nReceivers: number
    prevTokenAddress: Bytes
    prevTokenAmount: Int
    senderPubKey?: PubKey // only transfer need
    senderSig?: Sig // only transfer need
    lockContractInputIndex?: number // only unlockFromContract need
    lockContractTx?: Bytes // only unlockFromContract need
    operation: ftProto.FT_OP_TYPE
  }) {
    if (operation != ftProto.FT_OP_TYPE.TRANSFER) {
      senderPubKey = new PubKey('')
      senderSig = new Sig('')
    }

    if (operation != ftProto.FT_OP_TYPE.UNLOCK_FROM_CONTRACT) {
      lockContractInputIndex = 0
      lockContractTx = new Bytes('')
    }

    return this._contract.unlock(
      txPreimage,
      tokenInputIndex,
      prevouts,
      rabinMsg,
      rabinPaddingArray,
      rabinSigArray,
      rabinPubKeyIndexArray,
      rabinPubKeyVerifyArray,
      rabinPubKeyHashArray,
      checkInputIndex,
      checkScriptTx,
      nReceivers,
      prevTokenAddress,
      prevTokenAmount,
      senderPubKey,
      senderSig,
      lockContractInputIndex,
      lockContractTx,
      operation
    ) as FunctionCall
  }
}

export class TokenFactory {
  public static lockingScriptSize: number
  public static lockingScriptSizeV3: number

  public static getLockingScriptSize(version: number = 2) {
    return version === 3 ? this.lockingScriptSizeV3 : this.lockingScriptSize
  }

  public static createContract(
    transferCheckCodeHashArray: Bytes[],
    unlockContractCodeHashArray: Bytes[],
    version: number = 2
  ): Token {
    return new Token(
      {
        transferCheckCodeHashArray,
        unlockContractCodeHashArray,
      },
      version
    )
  }

  public static getDummyInstance(version: number = 2) {
    let contract = this.createContract(
      ContractUtil.getTransferCheckCodeHashArray(version),
      ContractUtil.getUnlockContractCodeHashArray(version),
      version
    )
    contract.setDataPart('')

    return contract
  }

  public static calLockingScriptSize(version: number = 2) {
    let contract = this.getDummyInstance(version)
    return (contract.lockingScript as mvc.Script).toBuffer().length
  }

  public static calUnlockingScriptSize(
    routeCheckContact: any,
    bsvInputLen: number,
    tokenInputLen: number,
    tokenOutputLen: number
  ) {
    return 1000 // TODO:!!
  }
}
