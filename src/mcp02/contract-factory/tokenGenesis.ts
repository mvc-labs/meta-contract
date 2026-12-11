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
  toHex,
} from '../../scryptlib'
import * as ftProto from '../contract-proto/token.proto'
const genesisTokenIDTxid = '0000000000000000000000000000000000000000000000000000000000000000'

function loadTokenGenesisDesc(version: number) {
  if (version === 3) {
    return require('../contract-desc/tokenGenesis-v3_desc.json')
  }
  return require('../contract-desc/tokenGenesis_desc.json')
}

export class TokenGenesis extends ContractAdapter {
  private constuctParams: { tokenCodeHash?: Bytes }
  public readonly version: number
  private _formatedDataPart: ftProto.FormatedDataPart

  constructor(constuctParams: { tokenCodeHash?: Bytes } = {}, version: number = 2) {
    let desc = loadTokenGenesisDesc(version)
    let ClassObj = buildContractClass(desc)
    let contract =
      version === 3
        ? new ClassObj(
            constuctParams.tokenCodeHash || new Bytes(TokenGenesisFactory.tokenCodeHashV3)
          )
        : new ClassObj()
    super(contract)

    this.constuctParams = constuctParams
    this.version = version
    this._formatedDataPart = {}
  }

  clone() {
    let contract = new TokenGenesis(this.constuctParams, this.version)
    contract.setFormatedDataPart(this.getFormatedDataPart())
    return contract
  }

  public setFormatedDataPart(dataPart: ftProto.FormatedDataPart): void {
    this._formatedDataPart = Object.assign({}, this._formatedDataPart, dataPart)
    this._formatedDataPart.genesisHash = ''
    this._formatedDataPart.protoVersion = ftProto.PROTO_VERSION
    this._formatedDataPart.protoType = PROTO_TYPE.FT
    super.setDataPart(toHex(ftProto.newDataPart(this._formatedDataPart)))
  }

  public getFormatedDataPart() {
    return this._formatedDataPart
  }

  public setFormatedDataPartFromLockingScript(script: mvc.Script) {
    let dataPart = ftProto.parseDataPart(script.toBuffer())
    this.setFormatedDataPart(dataPart)
  }

  public isFirstGenesis() {
    return this.getFormatedDataPart().sensibleID.txid == genesisTokenIDTxid
  }

  public unlock({
    txPreimage,
    pubKey,
    sig,
    tokenScript,

    // GenesisTx Input Proof
    genesisTxHeader,
    prevInputIndex,
    genesisTxInputProof,

    // Prev GenesisTx Output Proof
    prevGenesisTxHeader,
    prevTxOutputHashProof,
    prevTxOutputSatoshiBytes,

    genesisSatoshis,
    tokenSatoshis,
    changeAddress,
    changeSatoshis,
    opReturnScript,
  }: {
    txPreimage: SigHashPreimage
    pubKey: PubKey
    sig: Sig
    tokenScript: Bytes

    genesisTxHeader: Bytes
    prevInputIndex: number
    genesisTxInputProof: Bytes

    prevGenesisTxHeader: Bytes
    prevTxOutputHashProof: Bytes
    prevTxOutputSatoshiBytes: Bytes

    genesisSatoshis: number
    tokenSatoshis: number
    changeAddress: Ripemd160
    changeSatoshis: number
    opReturnScript: Bytes
  }) {
    return this._contract.unlock(
      txPreimage,
      pubKey,
      sig,
      tokenScript,

      genesisTxHeader,
      prevInputIndex,
      genesisTxInputProof,

      prevGenesisTxHeader,
      prevTxOutputHashProof,
      prevTxOutputSatoshiBytes,

      genesisSatoshis,
      tokenSatoshis,
      changeAddress,
      changeSatoshis,
      opReturnScript
    ) as FunctionCall
  }
}

export class TokenGenesisFactory {
  public static lockingScriptSize: number
  public static lockingScriptSizeV3: number
  public static tokenCodeHashV3: string = 'f3bf58064d4a814149df16fea71d3f69c30460ee'

  public static getLockingScriptSize(version: number = 2) {
    return version === 3 ? this.lockingScriptSizeV3 : this.lockingScriptSize
  }

  /**
   * create genesis contract
   * @param version MCP02 FT contract version (2 or 3)
   */
  public static createContract(version: number = 2) {
    return new TokenGenesis({}, version)
  }

  public static getDummyInstance(version: number = 2) {
    let contract = this.createContract(version)
    contract.setDataPart('')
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
