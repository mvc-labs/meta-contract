import * as mvc from '../../mvc'
import { ContractAdapter } from '../../common/ContractAdapter'
import { PROTO_TYPE } from '../../common/protoheader'
import {
  buildContractClass,
  Bytes,
  FunctionCall,
  Int,
  PubKey,
  Ripemd160,
  Sig,
  SigHashPreimage,
  toHex,
} from '../../scryptlib'
import * as nftProto from '../contract-proto/nft.proto'
import { NFT_OP_TYPE } from '../contract-proto/nft.proto'
import { ContractUtil } from '../contractUtil'

const ZERO_PUBKEY_HEX = '00'.repeat(33)
const NULL_ADDRESS_HEX = '00'.repeat(20)

function loadNftDesc(version: number) {
  if (version === 3) {
    return require('../contract-desc/nft-v3_desc.json')
  }
  if (version === 2) {
    return require('../contract-desc/nft-v2_desc.json')
  }
  return require('../contract-desc/nft_desc.json')
}

export class Nft extends ContractAdapter {
  constuctParams: {
    unlockContractCodeHashArray: Bytes[]
    nftGenesisCodeHash?: Bytes
  }
  public readonly version: number
  private _formatedDataPart: nftProto.FormatedDataPart

  constructor(
    constuctParams: { unlockContractCodeHashArray: Bytes[]; nftGenesisCodeHash?: Bytes },
    version: number = 2
  ) {
    let desc = loadNftDesc(version)
    let ClassObj = buildContractClass(desc)
    let contract =
      version === 3
        ? new ClassObj(
            constuctParams.unlockContractCodeHashArray,
            constuctParams.nftGenesisCodeHash || new Bytes(NftFactory.nftGenesisCodeHashV3)
          )
        : new ClassObj(constuctParams.unlockContractCodeHashArray)
    super(contract)

    this.constuctParams = constuctParams
    this.version = version
    this._formatedDataPart = {}
  }

  clone() {
    let contract = new Nft(this.constuctParams, this.version)
    contract.setFormatedDataPart(this.getFormatedDataPart())
    return contract
  }

  public setFormatedDataPart(dataPart: nftProto.FormatedDataPart): void {
    this._formatedDataPart = Object.assign({}, this._formatedDataPart, dataPart)
    this._formatedDataPart.protoVersion = nftProto.PROTO_VERSION
    this._formatedDataPart.protoType = PROTO_TYPE.NFT
    super.setDataPart(toHex(nftProto.newDataPart(this._formatedDataPart)))
  }

  public getFormatedDataPart() {
    return this._formatedDataPart
  }

  public unlock({
    txPreimage,
    prevouts,

    // nft
    prevNftInputIndex,
    prevNftAddress,
    nftTxHeader,
    nftTxInputProof,
    prevNftTxProof,
    genesisScript,

    // contract
    contractInputIndex,
    contractTxProof,
    contractScript,

    // unlockCheck
    amountCheckHashIndex,
    amountCheckInputIndex,
    amountCheckTxProof,
    amountCheckScrypt,

    // sig
    senderPubKey,
    senderSig,

    // output
    receiverAddress,
    nftOutputSatoshis,
    opReturnScript,
    changeAddress,
    changeSatoshis,

    operation,
  }: {
    txPreimage: SigHashPreimage
    prevouts: Bytes

    // nft
    prevNftInputIndex: number
    prevNftAddress: Bytes
    nftTxHeader: Bytes
    nftTxInputProof: Bytes
    prevNftTxProof: Bytes
    genesisScript: Bytes

    // contract
    contractInputIndex: number
    contractTxProof: Bytes
    contractScript?: Bytes // required by NFT v3 OP_UNLOCK_FROM_CONTRACT (>65B script; empty for OP_TRANSFER)

    // unlockCheck
    amountCheckHashIndex: number
    amountCheckInputIndex: number
    amountCheckTxProof: Bytes
    amountCheckScrypt: Bytes

    senderPubKey?: PubKey // only transfer need
    senderSig?: Sig // only transfer need

    receiverAddress?: Bytes // only transfer need
    nftOutputSatoshis?: Int // only transfer need
    opReturnScript?: Bytes // only transfer need
    changeAddress?: Ripemd160 // only transfer need
    changeSatoshis?: Int // only transfer need

    operation: NFT_OP_TYPE
  }) {
    if (!genesisScript) {
      genesisScript = new Bytes('')
    }

    if (this.version === 3) {
      if (operation != NFT_OP_TYPE.TRANSFER) {
        senderPubKey = new PubKey(ZERO_PUBKEY_HEX)
        senderSig = new Sig('00')
        receiverAddress = new Bytes('')
        nftOutputSatoshis = new Int(0)
        opReturnScript = new Bytes('')
        changeAddress = new Ripemd160(NULL_ADDRESS_HEX)
        changeSatoshis = new Int(0)
      }
      const resolvedContractScript = contractScript ?? new Bytes('')

      return this._contract.unlock(
        txPreimage,
        prevouts,

        // nft
        prevNftInputIndex,
        prevNftAddress,
        nftTxHeader,
        nftTxInputProof,
        prevNftTxProof,
        genesisScript,

        // contract
        contractInputIndex,
        contractTxProof,
        resolvedContractScript,

        // unlockCheck
        amountCheckHashIndex,
        amountCheckInputIndex,
        amountCheckTxProof,
        amountCheckScrypt,

        // sig
        senderPubKey,
        senderSig,

        // output
        receiverAddress,
        nftOutputSatoshis,
        opReturnScript,
        changeAddress,
        changeSatoshis,

        operation
      ) as FunctionCall
    }

    if (operation != NFT_OP_TYPE.TRANSFER) {
      senderPubKey = new PubKey('00')
      senderSig = new Sig('00')
      receiverAddress = new Bytes('')
      nftOutputSatoshis = new Int(0)
      opReturnScript = new Bytes('')
      changeAddress = new Ripemd160('00')
      changeSatoshis = new Int(0)
    }

    return this._contract.unlock(
      txPreimage,
      prevouts,

      // nft
      prevNftInputIndex,
      prevNftAddress,
      nftTxHeader,
      nftTxInputProof,
      prevNftTxProof,
      genesisScript,

      // contract
      contractInputIndex,
      contractTxProof,

      // unlockCheck
      amountCheckHashIndex,
      amountCheckInputIndex,
      amountCheckTxProof,
      amountCheckScrypt,

      // sig
      senderPubKey,
      senderSig,

      // output
      receiverAddress,
      nftOutputSatoshis,
      opReturnScript,
      changeAddress,
      changeSatoshis,

      operation
    ) as FunctionCall
  }
}

export class NftFactory {
  public static lockingScriptSize: number
  public static lockingScriptSizeV3: number
  public static nftGenesisCodeHashV3: string = 'de32804f155213ef40a9fe82fedda43635b105a0'

  public static getLockingScriptSize(version: number = 2) {
    return version === 3 ? this.lockingScriptSizeV3 : this.lockingScriptSize
  }

  public static createContract(
    unlockContractCodeHashArray: Bytes[],
    version: number = 2,
    nftGenesisCodeHash?: Bytes
  ): Nft {
    return new Nft(
      {
        unlockContractCodeHashArray,
        nftGenesisCodeHash,
      },
      version
    )
  }

  public static getDummyInstance(version: number = 2) {
    let contract = this.createContract(
      ContractUtil.getUnlockContractCodeHashArray(version),
      version
    )
    contract.setFormatedDataPart({})
    return contract
  }

  public static calLockingScriptSize(version: number = 2) {
    let contract = this.getDummyInstance(version)
    return (contract.lockingScript as mvc.Script).toBuffer().length
  }

  public static calUnlockingScriptSize(
    bsvInputLen: number,
    genesisScript: Bytes,
    opreturnData: any,
    operation: NFT_OP_TYPE
  ): number {
    return 10000
  }
}
