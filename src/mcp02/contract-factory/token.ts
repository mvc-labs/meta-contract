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
import { PLACE_HOLDER_PUBKEY, PLACE_HOLDER_SIG } from '../../common/utils'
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
import {
  TokenInputShape,
  TxOutputProof,
  dummyPreimage,
  dummyPrevouts,
  dummyTokenInputProof,
  dummyTxOutputProof,
  maxTokenInputShape,
  sizedBytes,
  toTokenInputShapes,
} from './unlockingScriptSize'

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

  /**
   * A token contract carrying a full data part, as its outputs are written to the chain.
   * getDummyInstance() leaves the data part empty.
   */
  private static getOutputContract(version: number = 2) {
    const contract = this.getDummyInstance(version)
    contract.setFormatedDataPart({
      tokenAddress: '00'.repeat(20),
      tokenAmount: BN.Zero,
      genesisHash: '00'.repeat(20),
      sensibleID: { txid: '00'.repeat(32), index: 0 },
    })
    return contract
  }

  /**
   * Size of a token output locking script carrying its full data part.
   * getLockingScriptSize() measures the contract with an empty data part.
   */
  public static getOutputScriptSize(version: number = 2) {
    return (this.getOutputContract(version).lockingScript as mvc.Script).toBuffer().length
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

  /**
   * Size of the unlocking script of a token input of a transfer or burn transaction, for the
   * amount check contract `routeCheckContact`. The script is built from placeholder data of the
   * real lengths, so it only depends on the contract versions, the fee inputs, the transactions
   * behind the token inputs and the size of the amount check contract.
   */
  public static calUnlockingScriptSize(
    routeCheckContact: { lockingScript: mvc.Script; version: number },
    bsvInputLen: number,
    tokenInputs: number | TokenInputShape[],
    tokenOutputLen: number,
    operation: number = ftProto.OP_TRANSFER
  ) {
    const tokenContract = this.getOutputContract(routeCheckContact.version)
    const lockingScript = tokenContract.lockingScript as mvc.Script
    const shapes = toTokenInputShapes(tokenInputs)
    const shape = maxTokenInputShape(shapes)
    const isUnlockFromContract = operation == ftProto.OP_UNLOCK_FROM_CONTRACT
    // the amount check (and, for a burn, the contract) proof covers the check transaction,
    // which has the check output and the change
    const checkTxOutputProof = dummyTxOutputProof(lockingScript, 2)

    const unlock = tokenContract.unlock({
      txPreimage: dummyPreimage(lockingScript, lockingScript),
      prevouts: dummyPrevouts(shapes.length + bsvInputLen + 1),

      // amountCheck
      tokenInputIndex: 252,
      amountCheckHashIndex: 252,
      amountCheckInputIndex: 252,
      amountCheckTxOutputProofInfo: checkTxOutputProof,
      amountCheckScript: new Bytes(routeCheckContact.lockingScript.toHex()),

      // token
      prevTokenInputIndex: 252,
      prevTokenAddress: sizedBytes(20),
      prevTokenAmount: BigInt('18446744073709551615'),
      tokenTxHeader: dummyTokenInputProof(lockingScript, shape).txHeader,
      tokenTxInputProof: dummyTokenInputProof(lockingScript, shape).txInputProof,
      prevTokenTxOutputProof: dummyTxOutputProof(lockingScript, shape.prevTxOutputCount),

      // sig data
      senderPubKey: new PubKey(PLACE_HOLDER_PUBKEY),
      senderSig: new Sig(PLACE_HOLDER_SIG),

      // contract
      contractInputIndex: 252,
      contractTxOutputProof: isUnlockFromContract
        ? checkTxOutputProof
        : new TxOutputProof(TokenUtil.getEmptyTxOutputProof()),
      contractScript: new Bytes(''),

      // op
      operation,
    })
    return unlock.toScript().toBuffer().length
  }
}
